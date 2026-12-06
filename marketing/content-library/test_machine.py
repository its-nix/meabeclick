import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from types import SimpleNamespace
import engine
import machine
from test_creative_fixtures import tiny_video, attest

class QueueTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(); self.root=Path(self.temp.name).resolve()
        src=self.root/'src';src.mkdir();(src/'index.html').write_text('<html>test</html>')
        media=self.root/'a.mp4';tiny_video(media)
        self.bundle=engine.freeze({'post':{'id':'P002'}},src,media,self.root/'artifacts')
        self.q=machine.Queue(self.root/'queue.sqlite3',policy={'credentials_healthy':True})
        self.package={'bundle':str(self.bundle),'caption':'כמה מלבנים?','cta':'educational','network':'instagram','account':'brand','scheduled_at':'2035-11-15T19:30:00+02:00','qa':{'technical_pass':True,'artifact_id':self.bundle.name,'media_sha256':engine.sha(self.bundle/'asset.mp4'),'listening_required':False}}
        self.package['creative_verification']=attest(self.bundle,self.package['caption'],self.package['cta'])
    def tearDown(self):self.temp.cleanup()
    def test_exact_package_and_restart(self):
        key=self.q.enqueue(self.package)
        self.assertEqual(key,self.q.enqueue(self.package))
        self.q.approve(key,'owner',listened=False)
        q=machine.Queue(self.root/'queue.sqlite3',policy={'credentials_healthy':True})
        self.assertEqual(q.get(key)['status'],'approved')
        self.assertEqual(q.get(key)['approval_sha'],key)
        changed=dict(self.package,caption='new copy')
        with self.assertRaises(ValueError):q.enqueue(changed)
    def test_uncertain_intent_never_retries(self):
        self.assertEqual(self.q.db.execute('SELECT COUNT(*) FROM feedback_jobs').fetchone()[0],0)
        key=self.q.enqueue(self.package);self.q.approve(key,'owner')
        self.q.begin_submission(key)
        with self.assertRaisesRegex(ValueError,'Active owner feedback'):
            self.q.withdraw(key,'2099-01-05T19:30:00+02:00','no-post-found')
        q=machine.Queue(self.root/'queue.sqlite3',policy={'credentials_healthy':True})
        with self.assertRaises(ValueError):q.begin_submission(key)
        q.receipt(key,{'package_sha256':key,'provider':'test','id':'remote1','status':'scheduled','network':'instagram','account':'brand'})
        self.assertEqual(q.get(key)['status'],'scheduled')
        with self.assertRaises(ValueError):q.begin_submission(key)

    def test_daily_tick_recovers_saved_submission_only_after_buffer_cooldown(self):
        key = self.q.enqueue(self.package)
        self.q.approve(key, 'owner')
        self.q.begin_submission(key)
        self.q.event(key, 'buffer_response', '{}')
        config = self.root / 'daily.json'
        config.write_text(json.dumps({
            'state_dir': str(self.root), 'daily_calendar_enabled': True,
            'publisher': {'network': 'instagram', 'channel_id': 'brand'},
            'destinations': [{'network': 'instagram', 'account': 'brand'}],
        }))
        pause = self.root / 'buffer-read-cooldown.json'
        pause.write_text('{"retry_at":"2099-01-01T00:00:00+00:00"}')
        receipt = {'package_sha256': key, 'provider': 'buffer', 'id': 'confirmed',
                   'status': 'scheduled', 'network': 'instagram', 'account': 'brand',
                   'readback_verified': True}
        reads = []

        def reconcile(queue, release, cfg):
            reads.append((release, cfg['channel_id']))
            queue.receipt(release, receipt)
            return receipt

        adapter = SimpleNamespace(verify_connection=lambda cfg: {'id': 'brand', 'name': 'Brand'},
                                  reconcile_saved_post=reconcile)
        with patch.dict('sys.modules', {'buffer_scheduler': adapter}), patch('preparation.prepare', return_value={'prepared': []}):
            cooling = machine.tick(config)
            self.assertIn('buffer_rate_limited', cooling['blocker_codes'])
            self.assertIn('Reconcile the uncertain submission',cooling['problems'][cooling['blocker_codes'].index('buffer_rate_limited')])
            self.assertEqual(reads, [])
            pause.write_text('{"retry_at":"2020-01-01T00:00:00+00:00"}')
            recovered = machine.tick(config)
            self.assertEqual(recovered['reconciliations'], [receipt])
            self.assertEqual(recovered['submissions'], [])
            self.assertEqual(machine.tick(config)['reconciliations'], [])
        self.assertEqual(self.q.get(key)['status'], 'scheduled')
        self.assertEqual(reads, [(key, 'brand')])

    def test_missing_qa_cannot_approve(self):
        self.package.pop('qa');key=self.q.enqueue(self.package)
        with self.assertRaises(ValueError):self.q.approve(key,'owner')

    def test_missing_creative_report_cannot_approve_or_submit_legacy_job(self):
        package=dict(self.package);package.pop('creative_verification');key=self.q.enqueue(package)
        with self.assertRaisesRegex(ValueError,'Creative verification'):self.q.approve(key,'owner')
        self.q.db.execute("UPDATE jobs SET status='approved',approval_sha=? WHERE id=?",(key,key))
        with self.assertRaisesRegex(ValueError,'Creative verification'):self.q.begin_submission(key)
        self.assertEqual(self.q.get(key)['status'],'approved')

    def test_changed_review_report_blocks_previously_approved_submission(self):
        key=self.q.enqueue(self.package);self.q.approve(key,'owner')
        path=Path(self.package['creative_verification']['path']);path.write_text(path.read_text()+'\n')
        with self.assertRaisesRegex(ValueError,'checksum mismatch'):self.q.begin_submission(key)
        self.assertEqual(self.q.db.execute("SELECT count(*) FROM events WHERE action='submission_intent'").fetchone()[0],0)

    def test_paused_blocks_submission(self):
        key=self.q.enqueue(self.package);self.q.approve(key,'owner');self.q.policy['paused']=True
        with self.assertRaises(ValueError):self.q.begin_submission(key)

    def test_receipt_destination_binding(self):
        key=self.q.enqueue(self.package);self.q.approve(key,'owner');self.q.begin_submission(key)
        with self.assertRaises(ValueError):self.q.receipt(key,{'package_sha256':key,'provider':'test','id':'x','status':'scheduled','network':'facebook','account':'other'})

    def test_late_feedback_between_channel_writes_holds_other_copy_in_same_tick(self):
        first=dict(self.package,preview_url='https://example.test/preview',drive_receipt={'revision_id':'fixture'})
        keys=[self.q.enqueue(first),self.q.enqueue(dict(first,network='facebook',account='second'))]
        for key in keys:self.q.approve(key,'owner')
        cfg=self.root/'config.json'
        destinations=[{'network':'instagram','account':'brand'},{'network':'facebook','account':'second'}]
        cfg.write_text(json.dumps({'state_dir':str(self.root),'feedback_enabled':True,'google_credentials':'fixture',
                                   'spreadsheet_id':'sheet','releases_sheet_id':1,'destinations':destinations,
                                   'publishers':[{'network':i['network'],'channel_id':i['account']} for i in destinations]}))
        header=['']*14;header[0],header[8],header[13]='release_id','media_sha256','feedback'
        writes=[]

        def schedule(queue,key,publisher):
            queue.begin_submission(key,provider='buffer')
            receipt={'package_sha256':key,'provider':'buffer','id':'new-post','status':'scheduled',
                     'network':publisher['network'],'account':publisher['channel_id']}
            queue.receipt(key,receipt)
            writes.append(key)
            return receipt

        def owner_rows(*_):
            if not writes:return [header]
            row=['']*14
            row[0],row[8],row[13]=writes[0],self.package['qa']['media_sha256'],'Change title'
            return [header,row]

        adapter=SimpleNamespace(verify_connection=lambda cfg:{'id':cfg['channel_id']},schedule=schedule)
        with patch.dict('sys.modules',{'buffer_scheduler':adapter}),patch('google_sync.load_credentials'), \
                patch('google_sync.GoogleSync') as google,patch('preparation.prepare',return_value={'prepared':[]}), \
                patch('feedback_workflow.run',return_value={}):
            google.return_value.snapshot.return_value={}
            google.return_value._release_values.side_effect=owner_rows
            health=machine.tick(cfg)
        self.assertEqual(len(writes),1,health['problems'])
        other=next(key for key in keys if key!=writes[0])
        self.assertEqual(self.q.get(other)['status'],'review')
        with self.assertRaisesRegex(ValueError,'Unresolved owner feedback'):
            self.q.approve(other,'owner')

    def test_health_never_trusts_configured_but_unverified_provider(self):
        config=self.root/'config.json';config.write_text(json.dumps({'state_dir':str(self.root/'state'),'google_credentials':'/missing','publisher':{'name':'metricool'}}))
        report=machine.tick(config)
        self.assertFalse(report['ready'])
        self.assertIn('publisher_unverified',report['blocker_codes'])

    def test_verified_buffer_does_not_submit_unapproved_posts(self):
        self.q.enqueue(self.package)
        config=self.root/'config.json';config.write_text(json.dumps({'state_dir':str(self.root),'publisher':{'provider':'buffer-mcp','channel_id':'brand'},'destinations':[{'network':'instagram','account':'brand'}]}))
        adapter=SimpleNamespace(verify_connection=lambda cfg:{'id':'brand','name':'brand'})
        with patch.dict('sys.modules',{'buffer_scheduler':adapter}):
            report=machine.tick(config)
        self.assertTrue(report['publisher_verified'])
        self.assertIn('approval_missing',report['blocker_codes'])
        self.assertNotIn('publisher_unverified',report['blocker_codes'])
        self.assertEqual(self.q.rows()[0]['status'],'review')

    def test_autonomous_mode_uses_deterministic_controller_branch(self):
        config=self.root/'autonomous.json'
        config.write_text(json.dumps({'state_dir':str(self.root/'auto-state'),'google_credentials':'fixture','spreadsheet_id':'sheet',
          'autonomous_content_enabled':True,'prepare_enabled':True,'publishers':[{'network':'instagram','channel_id':'brand'}],
          'destinations':[{'network':'instagram','account':'brand'}]}))
        adapter=SimpleNamespace(verify_connection=lambda cfg:{'id':'brand','name':'Brand'})
        native=SimpleNamespace(snapshot=lambda *args:{'ideas':[]})
        report_value={'prepared':[],'problems':[],'generation':{'status':'idle'},'review_log':{'status':'synced'}}
        with patch.dict('sys.modules',{'buffer_scheduler':adapter}),patch('google_sync.load_credentials',return_value={}),patch('google_sync.GoogleSync',return_value=native),patch('autonomous.run',return_value=report_value) as controller:
            report=machine.tick(config)
        controller.assert_called_once()
        self.assertEqual(report['autonomous_content'],report_value)
        self.assertIn('owner_review_unavailable',report['blocker_codes'])

    def test_google_failure_blocks_submission_even_with_buffer_and_approval(self):
        key=self.q.enqueue(self.package);self.q.approve(key,'owner')
        config=self.root/'config.json';config.write_text(json.dumps({'state_dir':str(self.root),'publisher':{'provider':'buffer-mcp','channel_id':'brand'},'google_credentials':'/missing','destinations':[{'network':'instagram','account':'brand'}]}))
        adapter=SimpleNamespace(verify_connection=lambda cfg:{'id':'brand','name':'brand'})
        with patch.dict('sys.modules',{'buffer_scheduler':adapter}):
            report=machine.tick(config)
        self.assertIn('google_auth_or_sync',report['blocker_codes'])
        self.assertTrue(report['publisher_verified'])
        self.assertEqual(self.q.get(key)['status'],'approved')

    def test_missing_native_release_tab_blocks_automatic_submission(self):
        key=self.q.enqueue(self.package);self.q.approve(key,'owner')
        config=self.root/'config.json';config.write_text(json.dumps({'state_dir':str(self.root),'publisher':{'provider':'buffer-mcp','channel_id':'brand'},'google_credentials':'fixture','spreadsheet_id':'sheet','destinations':[{'network':'instagram','account':'brand'}]}))
        adapter=SimpleNamespace(verify_connection=lambda cfg:{'id':'brand','name':'brand'})
        with patch.dict('sys.modules',{'buffer_scheduler':adapter}), patch('google_sync.load_credentials',return_value={}), patch('google_sync.GoogleSync') as google:
            google.return_value.snapshot.return_value={'queue':[]}
            report=machine.tick(config)
        self.assertIn('owner_review_unavailable',report['blocker_codes'])
        self.assertEqual(self.q.get(key)['status'],'approved')

    def test_expired_approval_does_not_starve_a_future_approved_post(self):
        old=self.q.enqueue(dict(self.package,scheduled_at='2020-01-01T19:30:00+02:00',preview_url='https://example.test/video.mp4',drive_receipt={'revision_id':'r'}));self.q.approve(old,'owner')
        future=self.q.enqueue(dict(self.package,account='future-account',preview_url='https://example.test/video.mp4',drive_receipt={'revision_id':'r'}));self.q.approve(future,'owner')
        config=self.root/'expiry.json';config.write_text(json.dumps({'state_dir':str(self.root),'google_credentials':'fixture','spreadsheet_id':'sheet','releases_sheet_id':1,
          'publishers':[{'network':'instagram','channel_id':a} for a in ('brand','future-account')],
          'destinations':[{'network':'instagram','account':a} for a in ('brand','future-account')]}))
        calls=[]
        adapter=SimpleNamespace(verify_connection=lambda cfg:{'id':cfg['channel_id'],'name':cfg['channel_id']},schedule=lambda q,key,cfg:calls.append(key) or {'id':'confirmed'})
        native=SimpleNamespace(snapshot=lambda *a:{},verify_preview=lambda *a,**k:True,sync_releases=lambda *a:None)
        with patch.dict('sys.modules',{'buffer_scheduler':adapter}),patch('google_sync.load_credentials',return_value={}),patch('google_sync.GoogleSync',return_value=native),patch('preparation.prepare',return_value={'prepared':[]}):
            report=machine.tick(config)
        self.assertEqual(calls,[future]);self.assertIn('schedule_expired',report['blocker_codes'])

    def test_older_pending_preview_is_checked_even_when_preparation_disabled(self):
        self.package['preview_url']='https://drive.google.com/file/d/fixture/view'
        import hashlib
        self.package['drive_receipt']={'file_id':'fixture','revision_id':'r1','needs_verification':False,'sha256':engine.sha(self.bundle/'asset.mp4'),'md5Checksum':hashlib.md5((self.bundle/'asset.mp4').read_bytes()).hexdigest()}
        key=self.q.enqueue(self.package)
        config=self.root/'config.json';config.write_text(json.dumps({'state_dir':str(self.root),'prepare_enabled':False,'publisher':{'provider':'buffer-mcp','channel_id':'brand'},'google_credentials':'fixture','spreadsheet_id':'sheet','releases_sheet_id':7,'destinations':[{'network':'instagram','account':'brand'}]}))
        adapter=SimpleNamespace(verify_connection=lambda cfg:{'id':'brand','name':'brand'})
        with patch.dict('sys.modules',{'buffer_scheduler':adapter}), patch('google_sync.load_credentials',return_value={}), patch('google_sync.GoogleSync') as google:
            google.return_value.snapshot.return_value={'queue':[]}
            google.return_value.verify_preview.side_effect=ValueError('Changed preview')
            report=machine.tick(config)
            google.return_value.verify_preview.assert_called_once_with(self.bundle/'asset.mp4',self.package['preview_url'],expected_revision_id='r1')
            google.return_value.sync_releases.assert_not_called()
        self.assertIn('preview_mismatch',report['blocker_codes'])
        self.assertEqual(self.q.get(key)['status'],'review')

    def test_canonical_drive_preview_requires_exact_revision_receipt(self):
        self.package['preview_url']='https://drive.google.com/file/d/fixture/view'
        key=self.q.enqueue(self.package)
        with self.assertRaisesRegex(ValueError,'revision receipt'):self.q.approve(key,'owner')
        self.q.db.execute("UPDATE jobs SET status='approved',approval_sha=? WHERE id=?",(key,key))
        with self.assertRaisesRegex(ValueError,'revision receipt'):self.q.submission_package(key)

    def test_preparation_has_no_destinations_until_stable_receipt_exists(self):
        config=self.root/'config.json'
        cfg={'state_dir':str(self.root),'google_credentials':'fixture','spreadsheet_id':'sheet','drive_posts_folder_id':'posts','destinations':[{'network':'instagram','account':'brand'}]}
        config.write_text(json.dumps(cfg));calls=[]
        item={'artifact_id':self.bundle.name,'verification_status':'ready_for_human'}
        receipt={'id':'file','revision_id':'rev','webViewLink':'https://drive.google.com/file/d/file/view'}
        def prepare(current,root):
            calls.append(current)
            if current['destinations']:
                self.assertEqual(current['drive_receipts'][self.bundle.name],receipt)
                self.assertEqual(current['preview_urls'][self.bundle.name],receipt['webViewLink'])
            return {'enabled':True,'prepared':[item],'problems':[]}
        with patch('google_sync.load_credentials',return_value={}),patch('google_sync.GoogleSync') as google,patch('preparation.prepare',side_effect=prepare),patch('drive_assets.store',return_value=receipt) as store:
            google.return_value.snapshot.return_value={}
            machine.tick(config);machine.tick(config)
        self.assertEqual([bool(c['destinations']) for c in calls],[False,True,False,True])
        self.assertEqual(store.call_count,2)

    def test_sfx_manifest_cannot_suppress_listening(self):
        src=self.root/'src';media=self.root/'a.mp4'
        bundle=engine.freeze({'post':{'id':'P004'},'constraints':{'audio':'sfx-only'}},src,media,self.root/'artifacts')
        package=dict(self.package,bundle=str(bundle));package['qa']=dict(package['qa'],artifact_id=bundle.name,listening_required=False)
        key=self.q.enqueue(package)
        with self.assertRaises(ValueError):self.q.approve(key,'owner',False)

    def test_weekly_run_requires_fresh_native_catalog(self):
        config=self.root/'config.json';config.write_text(json.dumps({'state_dir':str(self.root/'weekly'),'auto_plan':True,'launch_through':'2026-11-01','prepare_enabled':True}))
        report=machine.tick(config)
        self.assertIn('fresh_catalog_required',report['blocker_codes'])
        self.assertFalse(report['preparation_ready'])

    def test_past_schedule_blocks_submission(self):
        self.package['scheduled_at']='2020-01-01T19:30:00+02:00';key=self.q.enqueue(self.package);self.q.approve(key,'owner')
        with self.assertRaises(ValueError):self.q.begin_submission(key)

    def test_cancel_unsubmitted_allows_new_reviewed_schedule(self):
        key=self.q.enqueue(self.package);self.q.approve(key,'owner');self.q.cancel(key,'reschedule')
        changed=dict(self.package,scheduled_at='2026-11-18T19:30:00+02:00');new=self.q.enqueue(changed)
        self.assertNotEqual(new,key);self.assertEqual(self.q.get(new)['status'],'review')
        self.assertEqual(self.q.db.execute("SELECT count(*) FROM events WHERE action='cancelled'").fetchone()[0],1)

    def test_conflicting_observation_window_does_not_poison_planner(self):
        key=self.q.enqueue(self.package);self.q.approve(key,'owner');self.q.begin_submission(key)
        self.q.receipt(key,{'package_sha256':key,'network':'instagram','account':'brand','provider':'buffer','id':'remote','status':'published','readback_verified':True,'sent_at':'2026-10-31T00:00:00Z'},publication_readback=True)
        row={'provider':'buffer','network':'instagram','account':'brand','provider_post_id':'remote','artifact_id':self.bundle.name,'window_start':'2026-11-01T00:00:00Z','window_end':'2026-11-08T00:00:00Z','metrics':{'views':10}}
        reader=lambda identity:{**identity,'source':'synthetic-provider','source_record_id':'aggregate','retrieved_at':'2026-11-09T00:00:00Z','metrics':row['metrics']}
        machine.import_results(self.q,[row],analytics_reader=reader);machine.import_results(self.q,[row],analytics_reader=reader)
        machine.import_results(self.q,[dict(row,metrics={'views':999})],analytics_reader=reader)
        row['metrics']={'views':20}  # Conflict must come from independently fetched metrics, not caller declarations.
        with self.assertRaises(ValueError):machine.import_results(self.q,[row],analytics_reader=reader)
        self.assertEqual(self.q.db.execute('SELECT count(*) FROM observations').fetchone()[0],1)

    def test_scheduled_only_fabricated_results_cannot_enter_future_ideation(self):
        key=self.q.enqueue(self.package);self.q.approve(key,'owner');self.q.begin_submission(key)
        self.q.receipt(key,{'package_sha256':key,'network':'instagram','account':'brand','provider':'buffer','id':'scheduled-only','status':'scheduled','readback_verified':True})
        row={'provider':'buffer','network':'instagram','account':'brand','provider_post_id':'scheduled-only','artifact_id':self.bundle.name,'window_start':'2026-01-01T00:00:00Z','window_end':'2026-01-08T00:00:00Z','metrics':{'views':999,'conversions':99},'utm_content':self.bundle.name}
        with self.assertRaises(ValueError):machine.import_results(self.q,[row])
        self.assertEqual(self.q.db.execute('SELECT count(*) FROM observations').fetchone()[0],0)

    def test_mutated_media_blocks_submission(self):
        key=self.q.enqueue(self.package);self.q.approve(key,'owner')
        (self.bundle/'asset.mp4').write_bytes(b'changed')
        with self.assertRaises(ValueError):self.q.begin_submission(key)

    def test_http_429_without_retry_after_still_persists_cooldown(self):
        from buffer_mcp import BufferError
        pause = self.root / 'buffer-read-cooldown.json'
        until = machine._buffer_cooldown(pause, BufferError('rate limit', status=429))
        self.assertEqual(json.loads(pause.read_text())['retry_at'], until.isoformat())
        self.assertGreater(until, machine.datetime.now(machine.timezone.utc))

    def test_non_calendar_tick_honors_existing_buffer_cooldown(self):
        config = self.root / 'config.json'
        config.write_text(json.dumps({'state_dir': str(self.root)}))
        (self.root / 'buffer-read-cooldown.json').write_text('{"retry_at":"2099-01-01T00:00:00+00:00"}')
        with patch('buffer_scheduler.verify_connection') as verify:
            health = machine.tick(config)
        verify.assert_not_called()
        message = health['problems'][health['blocker_codes'].index('buffer_rate_limited')]
        self.assertIn('Buffer checks resume after 2099-01-01T00:00:00+00:00', message)
        self.assertNotIn('Reconcile',message)

    def test_health_gives_owner_actions_for_uncertain_feedback_and_calendar_gaps(self):
        from google_sync import UncertainWrite
        config = self.root / 'config.json'
        config.write_text(json.dumps({'state_dir': str(self.root), 'autonomous_content_enabled': True,
                                      'daily_calendar_enabled': True, 'feedback_enabled': True,
                                      'google_credentials': 'fixture', 'spreadsheet_id': 'sheet'}))
        report = {'prepared': [], 'problems': [], 'calendar': []}
        wrapped = ValueError('Wrapped write failure')
        wrapped.__cause__ = UncertainWrite('fixture')
        with patch('google_sync.load_credentials'), patch('google_sync.GoogleSync') as google, \
                patch('feedback_workflow.run', side_effect=[UncertainWrite('fixture'), wrapped]), \
                patch('autonomous.run', return_value=report), \
                patch('planner.publishing_gaps', return_value=['2026-12-06']):
            google.return_value.snapshot.return_value = {}
            for _ in range(2):
                health = machine.tick(config)
                problems = dict(zip(health['blocker_codes'], health['problems']))
                self.assertIn('check whether the last feedback or status change appears', problems['feedback_sync_failed'])
                self.assertIn('reconcile the retained intent', problems['feedback_sync_failed'])
                self.assertIn('2026-12-06', problems['daily_calendar_gaps'])
                self.assertIn('Approve any waiting videos', problems['daily_calendar_gaps'])

    def test_interrupted_feedback_replacement_keeps_reconciliation_steps_on_later_ticks(self):
        config = self.root / 'config.json'
        config.write_text(json.dumps({'state_dir': str(self.root), 'daily_calendar_enabled': True,
                                      'feedback_enabled': True, 'google_credentials': 'fixture', 'spreadsheet_id': 'sheet'}))
        journal = self.root / 'feedback-replacements' / 'fixture.json'
        journal.parent.mkdir()
        journal.write_text('{"status":"started"}')
        with patch('google_sync.load_credentials'), patch('google_sync.GoogleSync') as google:
            google.return_value.snapshot.return_value = {}
            for _ in range(2):
                health = machine.tick(config)
                message = health['problems'][health['blocker_codes'].index('feedback_sync_failed')]
                for step in ('open Review', 'check the exact file revision', 'reconcile the retained intent', 'feedback-replacements journal'):
                    self.assertIn(step, message)
        self.assertEqual(json.loads(journal.read_text())['status'], 'started')

    def test_negative_attributed_outcomes_never_enter_verified_evidence(self):
        key = self.q.enqueue(self.package)
        self.q.approve(key, 'owner')
        self.q.begin_submission(key)
        self.q.receipt(key, {'package_sha256': key, 'network': 'instagram', 'account': 'brand',
                             'provider': 'buffer', 'id': 'remote', 'status': 'published',
                             'sent_at': '2026-10-31T18:00:00Z','readback_verified':True},publication_readback=True)
        row = {'provider': 'buffer', 'network': 'instagram', 'account': 'brand',
               'provider_post_id': 'remote', 'artifact_id': self.bundle.name, 'utm_content': self.bundle.name,
               'window_start': '2026-11-01T00:00:00Z', 'window_end': '2026-11-08T00:00:00Z'}
        for metric in ('qualified_inquiries', 'converted_students'):
            with self.subTest(metric=metric), self.assertRaisesRegex(ValueError, 'Business outcome counts must be nonnegative'):
                machine.import_results(self.q, [{**row, 'metrics': {metric: -1}}])
        self.assertEqual(self.q.db.execute('SELECT count(*) FROM observations').fetchone()[0], 0)
        counts = {'qualified_inquiries': 0, 'converted_students': 0}
        machine.import_results(self.q, [{**row, 'metrics': counts}],analytics_reader=lambda identity:{**identity,'source':'synthetic-provider','source_record_id':'counts','retrieved_at':'2026-11-09T00:00:00Z','metrics':counts,'attribution':{'artifact_id':self.bundle.name,'event_ids':['qualified-1']}})
        observed, = machine.venture_status(self.root)['observations']
        self.assertEqual({metric: observed[metric] for metric in counts}, counts)

    def test_results_require_publication_and_post_publication_window(self):
        key = self.q.enqueue(self.package)
        self.q.approve(key,'owner')
        self.q.begin_submission(key)
        receipt = {'package_sha256':key,'network':'instagram','account':'brand','provider':'buffer','id':'remote','status':'scheduled','readback_verified':True}
        self.q.receipt(key,receipt)
        row = {'provider':'buffer','network':'instagram','account':'brand','provider_post_id':'remote','artifact_id':self.bundle.name,
               'utm_content':self.bundle.name,'window_start':'2026-11-01T00:00:00Z','window_end':'2026-11-08T00:00:00Z','metrics':{'qualified_inquiries':2}}
        with self.assertRaisesRegex(ValueError, 'published'):
            machine.import_results(self.q,[row])
        self.q.db.execute('INSERT INTO observations VALUES(?,?)', ('historical',json.dumps(row)))
        self.q.receipt(key,{**receipt,'status':'published'},publication_readback=True)
        with self.assertRaisesRegex(ValueError, 'publication time'):
            machine.import_results(self.q,[row])
        self.assertEqual(machine.venture_status(self.root)['unverified_observations'], 1)
        # Simulate independent readback of an actual, but later, sent timestamp.
        self.q.db.execute("UPDATE jobs SET status='scheduled' WHERE id=?", (key,))
        self.q.receipt(key,{**receipt,'status':'published','sent_at':'2026-11-02T00:00:00Z'},publication_readback=True)
        with self.assertRaisesRegex(ValueError, 'publication'):
            machine.import_results(self.q,[row])
        report = machine.venture_status(self.root)
        self.assertEqual(report['unverified_observations'], 1)
        self.assertEqual(report['observations'], [])

if __name__=='__main__':unittest.main()
