import copy
import fcntl
from datetime import timedelta
import hashlib
import json
from pathlib import Path
import re
import tempfile
import unittest
from unittest.mock import Mock,patch
from urllib.parse import unquote

import engine
import autonomous
import content_pipeline
import feedback
import feedback_workflow as workflow
import machine
import ops
import planner
import review_queue
from test_creative_fixtures import tiny_video,attest


class NativeMemory:
    def __init__(self,queue,comments):
        self.rows=review_queue.release_rows(queue)
        for row in self.rows[1:]:row[13]=comments.get(row[2],'')
        self.tabs={'History':[review_queue.HEADERS.copy()],'Learnings':[['rule_id','scope','rule','origin','state']]};self.writes=0
    def _release_values(self,*_):return copy.deepcopy(self.rows)
    def _request(self,method,url,body=None):
        if method=='GET':
            title=unquote(url.split('/values/')[1].split('?')[0]).split('!')[0].strip("'")
            return {'values':copy.deepcopy(self.rows if title=='Releases' else self.tabs[title])}
        data=json.loads(body);self.writes+=1
        if 'requests' in data:return {}
        for update in data['data']:
            match=re.fullmatch(r"'([^']+)'!([A-Z]+)(\d+):[A-Z]+\d+",update['range']);title,column,start=match.groups();start=int(start)-1
            offset=0
            for char in column:offset=offset*26+ord(char)-64
            offset-=1
            current=self.rows if title=='Releases' else self.tabs[title];width=16 if title in ('Releases','History') else 5
            for i,values in enumerate(update['values']):
                while len(current)<=start+i:current.append(['']*width)
                current[start+i][offset:offset+len(values)]=list(values)
            while current and all(v=='' or v is False for v in current[-1]):current.pop()
        return {}
    def _write(self,state,intent,submit,verify):
        result=submit();verify(result);return result
    def mirror_document(self,path,*_):
        assert Path(path).read_text().startswith('# Learned');return {'status':'verified'}
    def verify_preview(self,*_,**__):return True
    def sync_releases(self,sid,sheet,q,state):
        feedback.scan(q,self.rows);expected={r[0]:r for r in review_queue.release_rows(q)[1:]}
        for row in self.rows[1:]:
            if row[0] not in expected:
                assert row[14]=='Archived';continue
            exact=expected[row[0]];row[:11]=exact[:11];row[14:16]=exact[14:16]
        review_queue.import_decisions(q,[self.rows[0]]+[r for r in self.rows[1:] if r[0] in expected])
        return copy.deepcopy(self.rows)


class WorkflowTests(unittest.TestCase):
    def setUp(self):
        learning=patch('feedback_learning.review',return_value={'status':'completed','agent_called':False,'rules':[]});learning.start();self.addCleanup(learning.stop)
        self.temp=tempfile.TemporaryDirectory();self.root=Path(self.temp.name).resolve();source=self.root/'source';source.mkdir();(source/'index.html').write_text('<html>source</html>');video=self.root/'video.mp4';tiny_video(video)
        self.old=engine.freeze({'post':{'id':'P003'},'factory':{'template':'add18-v2'}},source,video,self.root/'artifacts')
        self.new=engine.freeze({'post':{'id':'P003'},'factory':{'template':'add18-v2'},'feedback':'fixture','rule_snapshot':[{'scope':'global','rule':'Center the content'}]},source,video,self.root/'artifacts',parent=self.old.name)
        self.q=machine.Queue(self.root/'queue.sqlite3');self.cfg={'feedback_enabled':True,'spreadsheet_id':'sheet','releases_sheet_id':7,'learnings_sheet_id':8,'learning_guide_file_id':'guide','drive_posts_folder_id':'posts','destinations':[{'network':'instagram','account':'ig'},{'network':'facebook','account':'fb'}]}
        self.package={**self.package_for(self.old),'review_batch_id':'review-2035-W46'};self.ids=[self.q.enqueue(dict(self.package,network=n,account=a)) for n,a in [('instagram','ig'),('facebook','fb')]]
    def tearDown(self):self.q.close();self.temp.cleanup()
    def package_for(self,bundle):
        return {'bundle':str(bundle),'caption':'Caption','cta':'educational','scheduled_at':'2035-11-16T19:30:00+02:00','qa':{'artifact_id':bundle.name,'media_sha256':engine.sha(bundle/'asset.mp4'),'technical_pass':True,'listening_required':False},'creative_verification':attest(bundle,'Caption','educational'),'preview_url':'https://example.test/preview'}
    def candidate(self):
        p=self.package_for(self.new);return {**p,'artifact_id':self.new.name,'media_sha256':engine.sha(self.new/'asset.mp4'),'verification_status':'ready_for_human'}
    def producer(self):
        return Mock(return_value={'status':'ready_for_human','item':self.candidate(),'learnings':[],'summary':'Centered.'})
    def withdraw_args(self,key,config,slot,post_id):
        return ['machine.py','withdraw','--db',str(self.root/'queue.sqlite3'),'--id',key,'--config',str(config),
                '--new-slot',slot,'--post-id',post_id]
    def receipt(self):
        return {'file_id':'canonical','id':'canonical','revision_id':'r2','md5Checksum':hashlib.md5((self.new/'asset.mp4').read_bytes()).hexdigest(),'sha256':engine.sha(self.new/'asset.mp4'),'needs_verification':False,'webViewLink':'https://drive.google.com/file/d/canonical/view'}
    def test_unchanged_empty_feedback_never_invokes_agent(self):
        native=NativeMemory(self.q,{});producer=Mock(side_effect=AssertionError('No model on unchanged poll'))
        workflow.run(native,self.cfg,self.q,self.root,processor=producer);workflow.run(native,self.cfg,self.q,self.root,processor=producer)
        producer.assert_not_called();self.assertEqual(feedback.pending(self.q),[])
    def test_two_destination_feedback_is_combined_once_and_owner_words_survive(self):
        native=NativeMemory(self.q,{'instagram':'Center the layout','facebook':'Use light music'});producer=Mock(return_value={'status':'ready_for_human','item':self.candidate(),'learnings':[{'scope':'global','rule':'Center the content'}],'summary':'Centered layout and added music.'})
        with patch('drive_assets.store',return_value=self.receipt()) as store:
            result=workflow.run(native,self.cfg,self.q,self.root,processor=producer)
            workflow.run(native,self.cfg,self.q,self.root,processor=producer)
        self.assertEqual(result['processed'],1);self.assertEqual(producer.call_count,1);self.assertEqual(store.call_count,1)
        self.assertIn('Center the layout',producer.call_args.args[1]);self.assertIn('Use light music',producer.call_args.args[1])
        by_network={r[2]:r for r in native.rows[1:]};self.assertEqual(by_network['instagram'][13],'Center the layout');self.assertEqual(by_network['facebook'][13],'Use light music')
        self.assertTrue(all(r[11] is False and r[14]=='Fixed' for r in native.rows[1:] if r[14]!='Archived'));self.assertEqual(len(native.tabs['History']),3)
        self.assertEqual(len(feedback.rules(self.q)),1);self.assertTrue((self.root/'knowledge/rules.md').exists())
    def test_one_comment_can_replace_both_channels_without_false_sibling_block(self):
        native=NativeMemory(self.q,{'instagram':'Center the layout'});producer=Mock(return_value={'status':'ready_for_human','item':self.candidate(),'learnings':[{'scope':'global','rule':'Center the content'}],'summary':'Centered.'})
        with patch('drive_assets.store',return_value=self.receipt()):result=workflow.run(native,self.cfg,self.q,self.root,processor=producer)
        self.assertEqual(result['processed'],1);self.assertEqual(result['held'],[])
        self.assertEqual({j['network'] for j in self.q.rows()},{'instagram','facebook'})
        self.assertEqual({j['package'].get('review_batch_id') for j in self.q.rows()},{'review-2035-W46'})

    def exercise_withdrawal(self, confirmed):
        key=self.ids[0]
        self.q.policy.update(credentials_healthy=True,daily_limit=1,content_review_sheet_id=2)
        self.q.approve(key,'owner')
        self.q.begin_submission(key,provider='buffer' if confirmed else '')
        receipt={'provider':'buffer','id':'remote-post','package_sha256':key,'network':'instagram',
                 'account':'ig','status':'scheduled','readback_verified':True}
        if confirmed:self.q.receipt(key,receipt)
        old_slot=ops.instant(self.package['scheduled_at'])
        day=old_slot.astimezone(planner.CALENDAR_ZONE).date()
        destinations=self.cfg['destinations'][:1]
        if confirmed:
            self.assertEqual(planner.publishing_gaps([day],self.q.rows(),destinations),[])
            self.assertEqual([j['id'] for j in machine._due_buffer_jobs(self.q,old_slot+timedelta(hours=2))],[key])
        native=NativeMemory(self.q,{'instagram':'Center the layout'})
        workflow.ingest(native,self.cfg,self.q)
        fresh_slot=(old_slot+timedelta(days=1)).isoformat()
        with self.assertRaisesRegex(ValueError,'Confirm the provider post ID'):
            self.q.withdraw(key,fresh_slot,'<verified-post-id-or-no-post-found>')
        with self.assertRaisesRegex(ValueError,'Provider confirmation'):
            self.q.withdraw(key,fresh_slot,'no-post-found' if confirmed else 'typo')
        post_id=receipt['id'] if confirmed else 'manual/post-42'
        if confirmed:
            with self.assertRaisesRegex(ValueError,'Provider must match'):
                self.q.withdraw(key,fresh_slot,post_id,provider='manual-provider')
        config=self.root/'machine.json'
        policy={'daily_limit':1,'content_review_sheet_id':2} if confirmed else {'auto_discover_publishers':True}
        with patch('sys.argv',self.withdraw_args(key,config,fresh_slot,post_id)) as argv, patch('builtins.print'):
            if not confirmed:
                argv.extend(['--provider','manual-provider'])
            config.write_text('{')
            with self.assertRaisesRegex(SystemExit,'Cannot load withdrawal queue or config'):
                machine.main()
            config.write_text(json.dumps({'state_dir':str(self.root/'other')}))
            with self.assertRaisesRegex(SystemExit,'does not match'):
                machine.main()
            config.write_text(json.dumps({'state_dir':str(self.root),**policy}))
            with (self.root/'runner.lock').open('a') as lock:
                fcntl.flock(lock,fcntl.LOCK_EX)
                with self.assertRaisesRegex(SystemExit,'worker is busy'):
                    machine.main()
            with patch('machine.datetime') as clock:
                clock.now.return_value=old_slot+timedelta(hours=1)
                with self.assertRaisesRegex(SystemExit,'--confirm-elapsed'):
                    machine.main()
                argv.append('--confirm-elapsed')
                machine.main()
            machine.main()
        self.assertEqual(self.q.get(key)['status'],'withdrawn')
        with self.assertRaisesRegex(ValueError,'No submission intent to reconcile'):
            self.q.receipt(key,receipt)
        self.assertEqual(self.q.get(key)['receipt'],receipt if confirmed else None)
        self.assertEqual(planner.publishing_gaps([day],self.q.rows(),destinations),[day.isoformat()])
        self.assertEqual(machine._due_buffer_jobs(self.q,old_slot+timedelta(hours=2)),[])
        self.assertEqual(self.q.db.execute("SELECT COUNT(*) FROM events WHERE job=? AND action='submission_withdrawn'",(key,)).fetchone()[0],1)
        unrelated=engine.freeze({'post':{'id':'P004'}},self.root/'source',self.root/'video.mp4',self.root/'artifacts')
        unrelated_key=self.q.enqueue(dict(self.package_for(unrelated),network='instagram',account='ig'))
        self.q.approve(unrelated_key,'owner')
        self.q.submission_package(unrelated_key)
        native.rows.extend(row for row in review_queue.release_rows(self.q)[1:] if row[0]==unrelated_key)
        producer=self.producer()
        sync_learnings=workflow.sync_learnings
        def check_pending_approval(*args):
            if feedback.resolved(self.q):
                for job in self.q.rows():
                    if job['artifact']==self.new.name:
                        with self.assertRaisesRegex(ValueError,'Unresolved owner feedback'):
                            self.q.approve(job['id'],'owner')
            return sync_learnings(*args)
        discovered=[*self.cfg['destinations'],{'network':'instagram','account':'newly discovered'}]
        cfg={**self.cfg,'destinations':discovered,'auto_discover_publishers':not confirmed}
        with patch('drive_assets.store',return_value=self.receipt()),patch('feedback_workflow.sync_learnings',side_effect=check_pending_approval):
            result=workflow.run(native,cfg,self.q,self.root,processor=producer)
        self.assertEqual(result['processed'],1)
        replacement=[j for j in self.q.rows() if j['artifact']==self.new.name]
        self.assertEqual({(j['network'],j['account']) for j in replacement},{('instagram','ig'),('facebook','fb')})
        self.assertTrue(all(j['status']=='review' and j['approval_sha'] is None for j in replacement))
        self.assertEqual({j['package']['scheduled_at'] for j in replacement},{fresh_slot})
        self.q.withdraw(key,fresh_slot.replace('+00:00','Z'),post_id+' ')
        with self.assertRaisesRegex(ValueError,'verified correction'):
            self.q.enqueue(dict(self.package,network='instagram',account='ig'))

    def test_confirmed_withdrawal_frees_slot_and_restarts_verified_repair(self):
        self.exercise_withdrawal(confirmed=True)

    def test_uncertain_withdrawal_unblocks_writes_and_restarts_verified_repair(self):
        self.exercise_withdrawal(confirmed=False)

    def mixed_feedback(self,first_status):
        instagram,facebook=self.ids
        self.q.policy.update(credentials_healthy=True,content_review_sheet_id=2,daily_limit=1)
        for key,network,account,status in ((instagram,'instagram','ig',first_status),(facebook,'facebook','fb','scheduled')):
            self.q.approve(key,'owner')
            self.q.begin_submission(key,provider='buffer')
            self.q.receipt(key,{'provider':'buffer','id':account,'package_sha256':key,'status':status,
                                'network':network,'account':account})
        native=NativeMemory(self.q,{'instagram':'Center the layout'})
        for row in native.rows[1:]:row[11]=True
        workflow.ingest(native,self.cfg,self.q)
        slot=(ops.instant(self.package['scheduled_at'])+timedelta(days=1)).isoformat()
        return instagram,facebook,native,slot

    def test_mixed_copy_correction_recovers_without_reposting_published_channel(self):
        instagram,facebook,native,slot=self.mixed_feedback('published')
        self.q.withdraw(facebook,slot,'fb')
        producer=self.producer()
        with patch('drive_assets.store',return_value=self.receipt()),patch('feedback.complete',side_effect=ValueError('Interrupted ledger commit')):
            with self.assertRaises(workflow.InterruptedReplacement):
                workflow.run(native,self.cfg,self.q,self.root,processor=producer)
        workflow.run(native,self.cfg,self.q,self.root,processor=producer)
        self.assertEqual(self.q.get(instagram)['status'],'published')
        corrected=[(j['network'],j['status']) for j in self.q.rows() if j['artifact']==self.new.name]
        self.assertEqual(corrected,[('facebook','review')])
        self.assertFalse(feedback.blocked(self.q,instagram))
        with self.assertRaisesRegex(ValueError,'retired for correction'):
            self.q.withdraw(facebook,(ops.instant(slot)+timedelta(days=1)).isoformat(),'fb')

    def test_published_incident_stays_open_after_sibling_correction(self):
        instagram,facebook,native,slot=self.mixed_feedback('scheduled')
        retired=next(row for row in native.rows[1:] if row[0]==facebook)
        retired[13]='Use a larger heading'
        workflow.ingest(native,self.cfg,self.q)
        self.q.withdraw(facebook,slot,'fb')
        receipt=self.q.get(instagram)['receipt']
        self.q.receipt(instagram,{**receipt,'status':'published'},publication_readback=True)
        cfg=self.root/'machine.json'
        cfg.write_text(json.dumps({'state_dir':str(self.root),'paused':True}))
        self.assertIn('published_despite_feedback',machine.tick(cfg)['blocker_codes'])

        with patch('drive_assets.store',return_value=self.receipt()):
            result=workflow.run(native,self.cfg,self.q,self.root,processor=self.producer())
        self.assertEqual(result['processed'],1)
        [replacement]=[job for job in self.q.rows() if job['artifact']==self.new.name]
        self.assertEqual((replacement['network'],replacement['status']),('facebook','review'))
        original=next(row for row in native.rows[1:] if row[0]==instagram)
        self.assertEqual(original[13],'Center the layout')
        retired=next(row for row in native.rows[1:] if row[0]==facebook)
        self.assertEqual((retired[13],retired[14]),('Use a larger heading','Archived'))
        self.assertIn('published_despite_feedback',machine.tick(cfg)['blocker_codes'])
        self.assertIsNone(self.q.db.execute("SELECT 1 FROM events WHERE job=? AND action='published_feedback_acknowledged'",(instagram,)).fetchone())

        incident=self.q.db.execute("SELECT id,detail FROM events WHERE job=? AND action='published_despite_feedback'",(instagram,)).fetchone()
        self.q.db.execute("UPDATE events SET detail='{' WHERE id=?",(incident['id'],))
        workflow.ingest(native,self.cfg,self.q)
        report=machine.tick(cfg)
        message=report['problems'][report['blocker_codes'].index('published_despite_feedback')]
        self.assertIn('Incident evidence is missing or unreadable',message)
        self.q.db.execute('UPDATE events SET detail=? WHERE id=?',(incident['detail'],incident['id']))

        self.q.db.execute('DELETE FROM feedback_sources WHERE release_id=?',(instagram,))
        feedback.acknowledge_resolved_incidents(self.q)
        report=machine.tick(cfg)
        message=report['problems'][report['blocker_codes'].index('published_despite_feedback')]
        self.assertIn('Incident evidence is missing or unreadable',message)
        original[13]=''
        workflow.ingest(native,self.cfg,self.q)
        self.assertIn('published_despite_feedback',machine.tick(cfg)['blocker_codes'])
        retired[13]=''
        workflow.ingest(native,self.cfg,self.q)
        self.assertNotIn('published_despite_feedback',machine.tick(cfg)['blocker_codes'])
        self.assertIsNotNone(self.q.db.execute("SELECT 1 FROM events WHERE job=? AND action='published_feedback_acknowledged'",(instagram,)).fetchone())

    def test_sibling_withdrawals_share_retimed_slot(self):
        instagram,facebook,_,slot=self.mixed_feedback('scheduled')
        cfg=self.root/'machine.json'
        cfg.write_text(json.dumps({'state_dir':str(self.root),'paused':True}))
        self.assertEqual(machine.tick(cfg)['blocker_codes'].count('feedback_after_scheduling'),2)
        self.assertEqual(self.q.withdraw(facebook,slot,'fb')[0]['status'],'held')
        with self.assertRaisesRegex(ValueError,'shared correction slot'):
            self.q.withdraw(instagram,(ops.instant(slot)+timedelta(days=1)).isoformat(),'ig')
        [pending]=self.q.withdraw(instagram,slot,'ig')
        self.assertEqual(pending['status'],'pending')
        later=(ops.instant(slot)+timedelta(days=1)).isoformat()
        self.q.withdraw(facebook,later,'fb')
        with self.assertRaisesRegex(ValueError,'shared correction slot'):
            self.q.withdraw(instagram,slot,'ig')
        self.q.withdraw(instagram,later,'ig')
        self.assertEqual(len(feedback.withdrawals(self.q,self.old.name)),3)
        feedback.claim(self.q,feedback.pending(self.q)[0]['id'])
        with self.assertRaisesRegex(ValueError,'before replacement'):
            self.q.withdraw(facebook,slot,'fb')

    def uncertain_with_feedback(self,provider='buffer'):
        self.q.policy['credentials_healthy']=True
        key=self.ids[0]
        self.q.approve(key,'owner')
        self.q.begin_submission(key,provider=provider)
        native=NativeMemory(self.q,{'instagram':'Center the layout'})
        workflow.ingest(native,self.cfg,self.q)
        return key,native,ops.instant(self.package['scheduled_at'])

    def test_withdrawal_validates_and_reserves_replacement_capacity(self):
        self.q.policy.update(content_review_sheet_id=2,daily_limit=1)
        key,native,old_slot=self.uncertain_with_feedback('Manual-Provider')
        occupied=(old_slot+timedelta(days=1)).isoformat()
        art=engine.freeze({'post':{'id':'P004'}},self.root/'source',self.root/'video.mp4',self.root/'artifacts')
        self.q.enqueue(dict(self.package_for(art),network='instagram',account='ig',scheduled_at=occupied))
        with self.assertRaisesRegex(ValueError,'no delivery capacity'):
            self.q.withdraw(key,occupied,'no-post-found')
        self.assertEqual(self.q.get(key)['status'],'uncertain')
        available=old_slot+timedelta(days=2)
        self.q.withdraw(key,available.isoformat(),'manual/post-42',provider='manual-provider')
        with self.assertRaisesRegex(ValueError,'recorded withdrawal: .*manual/post-42'):
            self.q.withdraw(key,available.isoformat(),'wrong-id')
        slots=feedback.reserved_replacements(self.q)
        self.assertEqual(slots,{self.old.name:available.isoformat()})
        store=content_pipeline.Store(self.root/'calendar.sqlite3')
        try:
            calendar=autonomous.daily_calendar(store,old_slot,self.q.rows(),reserved_slots=slots.values())
            date=available.astimezone(planner.CALENDAR_ZONE).date().isoformat()
            row=next(row for row in calendar if row['date']==date)
            self.assertEqual(row['state'],'reserved for correction')
        finally:
            store.close()
        self.q.enqueue(dict(self.package_for(art),network='facebook',account='fb',scheduled_at=available.isoformat()))
        producer=Mock(side_effect=AssertionError('Correction must wait for capacity'))
        workflow.run(native,self.cfg,self.q,self.root,processor=producer)
        producer.assert_not_called()
        [held]=feedback.withdrawn_feedback(self.q)
        self.assertEqual((held['status'],held['summary'],held['attempts']),('held',feedback.FULL_REPLACEMENT_SLOT,0))
        cfg=self.root/'machine.json'
        cfg.write_text(json.dumps({'state_dir':str(self.root),'paused':True}))
        report=machine.tick(cfg)
        message=report['problems'][report['blocker_codes'].index('feedback_correction_held')]
        self.assertIn('--post-id manual/post-42',message)
        self.q.db.execute("UPDATE events SET detail=NULL WHERE job=? AND action='submission_withdrawn'",(key,))
        cfg.write_text(json.dumps({**self.cfg,'state_dir':str(self.root),'google_credentials':'fixture',
                                    'autonomous_content_enabled':True,'daily_calendar_enabled':True}))
        with patch('google_sync.load_credentials'),patch('google_sync.GoogleSync') as google, \
                patch('feedback_workflow.run') as repair,patch('autonomous.run') as prepare, \
                patch('buffer_scheduler.schedule') as submit:
            google.return_value.snapshot.return_value={}
            google.return_value._release_values.return_value=native.rows
            report=machine.tick(cfg)
        repair.assert_not_called()
        prepare.assert_not_called()
        submit.assert_not_called()
        self.assertIn('feedback_correction_held',report['blocker_codes'])
        self.assertIn('Withdrawal audit record is unreadable. Restore the retained record before resuming scheduling.',report['problems'])
        self.assertIn(f'Withdrawal record missing or unreadable for {key}. Inspect private worker state before choosing a new slot.',report['problems'])
        self.q.db.execute("DELETE FROM events WHERE job=? AND action='submission_withdrawn'",(key,))
        cfg.write_text(json.dumps({'state_dir':str(self.root),'paused':True}))
        report=machine.tick(cfg)
        message=report['problems'][report['blocker_codes'].index('feedback_correction_held')]
        self.assertIn('Withdrawal record missing',message)
        self.assertIn('paused',report['blocker_codes'])

    def test_failed_correction_is_visible_and_retime_reports_held_status(self):
        key,native,original=self.uncertain_with_feedback()
        self.q.withdraw(key,(original+timedelta(days=1)).isoformat(),'no-post-found')
        workflow.run(native,self.cfg,self.q,self.root,processor=lambda *_,**__: {'status':'held','summary':'Critics rejected'})
        [held]=feedback.withdrawn_feedback(self.q)
        self.q.db.execute('UPDATE feedback_jobs SET attempts=? WHERE release_id=?',(feedback.MAX_ATTEMPTS,held['release_id']))
        cfg=self.root/'machine.json'
        cfg.write_text(json.dumps({'state_dir':str(self.root),'paused':True,'daily_calendar_enabled':True}))
        report=machine.tick(cfg)
        message=report['problems'][report['blocker_codes'].index('feedback_correction_held')]
        self.assertIn('clear it to abandon',message)
        [returned]=self.q.withdraw(key,(original+timedelta(days=2)).isoformat(),'no-post-found')
        self.assertEqual((returned['status'],returned['summary']),('held','Critics rejected'))
        self.assertEqual(feedback.reserved_replacements(self.q),{})
        row=next(r for r in native.rows[1:] if r[2]=='instagram')
        row[13]='Use a smaller title'
        workflow.ingest(native,self.cfg,self.q)
        self.assertEqual(feedback.pending(self.q)[0]['comment'],row[13])
        row[13]=''
        workflow.ingest(native,self.cfg,self.q)
        self.assertEqual(feedback.withdrawn_feedback(self.q),[])

    def test_started_journal_blocks_before_any_model_or_native_write(self):
        native=NativeMemory(self.q,{});directory=self.root/'feedback-replacements';directory.mkdir();(directory/'interrupted.json').write_text(json.dumps({'status':'started'}))
        producer=Mock(side_effect=AssertionError('Must not run'))
        with self.assertRaisesRegex(ValueError,'Interrupted media replacement'):workflow.run(native,self.cfg,self.q,self.root,processor=producer)
        producer.assert_not_called();self.assertEqual(native.writes,0)

    def test_sparse_retirement_preserves_concurrent_unrelated_owner_edit(self):
        native=NativeMemory(self.q,{});before=copy.deepcopy(native.rows);desired=copy.deepcopy(before);desired[1][9]='Blocked';desired[1][14:16]=['Archived','Replaced']
        original=native._request
        def concurrent(method,url,body=None):
            if method=='POST' and 'values:batchUpdate' in url:native.rows[2][13]='Concurrent owner feedback';native.rows[2][11]=True
            return original(method,url,body)
        native._request=concurrent
        workflow._commit_rows(native,self.cfg,before,desired,self.root,'fixture')
        self.assertEqual(native.rows[2][13],'Concurrent owner feedback');self.assertIs(native.rows[2][11],True)

    def test_comment_on_an_elapsed_video_is_held_without_a_model_call(self):
        for network,account in (('instagram','ig'),('facebook','fb')):
            self.q.enqueue({**self.package_for(self.new),'scheduled_at':'2035-11-17T19:30:00+02:00','network':network,'account':account})
        native=NativeMemory(self.q,{'instagram':'Center the layout','facebook':'Slow down'})
        self.q.db.execute("UPDATE jobs SET status='failed'")
        producer=Mock(side_effect=AssertionError('No model for an elapsed video'))
        result=workflow.run(native,self.cfg,self.q,self.root,processor=producer)
        producer.assert_not_called();self.assertEqual((result['processed'],result['held']),(0,[]))
        rows=self.q.db.execute('SELECT status,summary,attempts FROM feedback_jobs').fetchall()
        self.assertEqual([tuple(r) for r in rows],[('held',feedback.ELAPSED_RELEASE,0)]*4)
        self.assertEqual({r[13] for r in native.rows[1:]},{'Center the layout','Slow down'})

    def test_only_a_fully_unposted_video_counts_as_elapsed(self):
        artifact=self.q.get(self.ids[0])['artifact']
        self.assertFalse(feedback.release_elapsed(self.q,artifact))
        self.q.db.execute("UPDATE jobs SET status='failed' WHERE id=?",(self.ids[0],))
        for sibling in ('review','approved','scheduled','uncertain','published','withdrawn'):
            self.q.db.execute('UPDATE jobs SET status=? WHERE id=?',(sibling,self.ids[1]))
            self.assertFalse(feedback.release_elapsed(self.q,artifact),sibling)
        self.q.db.execute("UPDATE jobs SET status='failed'")
        self.assertTrue(feedback.release_elapsed(self.q,artifact))
        self.q.event(self.ids[0],'submission_intent')
        self.assertFalse(feedback.release_elapsed(self.q,artifact))
        native=NativeMemory(self.q,{'instagram':'Center the layout'})
        workflow.run(native,self.cfg,self.q,self.root,processor=Mock(side_effect=AssertionError('Submitted')))
        self.assertEqual([r[0] for r in self.q.db.execute('SELECT summary FROM feedback_jobs')],[feedback.SUBMISSION_HOLD])

    def test_edit_during_repair_is_not_marked_fixed_or_uploaded(self):
        native=NativeMemory(self.q,{'instagram':'Center the layout'})
        def produce(*_,**__):
            next(r for r in native.rows[1:] if r[2]=='instagram')[13]='Actually keep layout; change only caption'
            return {'status':'ready_for_human','item':self.candidate(),'learnings':[],'summary':'Old repair'}
        with patch('drive_assets.store') as store:workflow.run(native,self.cfg,self.q,self.root,processor=produce)
        store.assert_not_called();self.assertEqual(len(feedback.pending(self.q)),1);self.assertTrue(all(j['artifact']==self.old.name for j in self.q.rows()))
    def test_failed_verification_is_held_without_changing_video(self):
        native=NativeMemory(self.q,{'instagram':'Center the layout'})
        result=workflow.run(native,self.cfg,self.q,self.root,processor=lambda *_,**__: {'status':'held','summary':'Critics rejected'})
        self.assertEqual(len(result['held']),1);self.assertEqual(len(self.q.rows()),2)
        key=next(r[0] for r in native.rows[1:] if r[2]=='instagram')
        self.assertTrue(feedback.blocked(self.q,key));self.assertEqual(next(r for r in native.rows[1:] if r[0]==key)[14],'Held')

if __name__=='__main__':unittest.main()
