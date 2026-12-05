"""M1 regressions: synthetic ledger/readers, never live publication or analytics proof."""
import copy
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import autonomous
import content_pipeline
import machine


class ResultsTrustTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();root=Path(self.temp.name)
        self.q=machine.Queue(root/'queue.sqlite3');self.store=content_pipeline.Store(root/'content.db')
        self.receipt={'provider':'buffer','id':'remote','status':'published','readback_verified':True,
                      'package_sha256':'job','network':'instagram','account':'brand','sent_at':'2026-10-01T12:00:00Z'}
        package=json.dumps({'scheduled_at':self.receipt['sent_at']})
        self.q.db.execute('INSERT INTO jobs(id,artifact,network,account,package,status,approval_sha,receipt,updated) VALUES(?,?,?,?,?,?,?,?,?)',
                         ('job','artifact','instagram','brand',package,'published','job',json.dumps(self.receipt),'2026-10-09'))
        self.q.event('job','verified_publication',machine.digest(self.receipt))
        self.row={'provider':'buffer','network':'instagram','account':'brand','provider_post_id':'remote',
                  'artifact_id':'artifact','window_start':'2026-10-02T00:00:00Z','window_end':'2026-10-09T00:00:00Z',
                  'metrics':{'views':99999,'conversions':999},'utm_content':'artifact'}
        self.readback={**{k:v for k,v in self.row.items() if k not in ('metrics','utm_content')},
                       'source':'fixture-provider-analytics','source_record_id':'aggregate-1','retrieved_at':'2026-10-10T00:00:00Z',
                       'metrics':{'views':120,'conversions':2},
                       'attribution':{'artifact_id':'artifact','event_ids':['aggregate-event-1','aggregate-event-2']}}
    def tearDown(self):
        self.q.close();self.store.close();self.temp.cleanup()
    def reader(self,identity):
        self.assertNotIn('metrics',identity)
        return copy.deepcopy(self.readback)
    def context(self,optimize=True):
        return autonomous._idea_context({'performance_optimization_enabled':optimize}, {'ideas':[]},2,self.store,self.q)
    def test_deferred_optimization_keeps_outcomes_stored_but_out_of_ideation(self):
        machine.import_results(self.q,[self.row],analytics_reader=self.reader)
        self.assertEqual(len(machine.accepted_observations(self.q)),1)
        self.assertNotIn('outcome_summary',autonomous._idea_context({}, {'ideas':[]},2,self.store,self.q))
        self.assertNotIn('outcome_summary',self.context(optimize=False))
    def test_weekly_planning_only_receives_verified_outcomes_when_enabled(self):
        machine.import_results(self.q,[self.row],analytics_reader=self.reader)
        root=Path(self.temp.name)
        config=root/'config.json'
        settings={'state_dir':str(root),'auto_plan':True,'paused':True,'daily_calendar_enabled':True,
                  'google_credentials':'fixture','spreadsheet_id':'fixture'}
        with patch('google_sync.load_credentials'), patch('google_sync.GoogleSync') as google, \
                patch('planner.weekly_plan', return_value={'batch':'fixture','requests':[],'slots':[]}) as plan:
            google.return_value.snapshot.return_value={}
            config.write_text(json.dumps(settings))
            machine.tick(config)
            self.assertIsNone(plan.call_args.args[2])
            config.write_text(json.dumps({**settings,'performance_optimization_enabled':True}))
            machine.tick(config)
            self.assertEqual(plan.call_args.args[2],machine.accepted_observations(self.q))
            self.assertTrue(plan.call_args.kwargs['verified'])
    def test_caller_flags_cannot_replace_analytics_readback(self):
        row={**self.row,'evidence_kind':'verified-analytics','analytics_provenance':{'source':'claimed'},'conversion_attribution':'verified_artifact_events'}
        with self.assertRaises(ValueError):machine.import_results(self.q,[row])
        self.assertEqual(self.context()['outcome_summary'],[])
    def test_legacy_exploit_is_quarantined_from_later_ideation(self):
        self.q.db.execute('INSERT INTO observations VALUES(?,?)',('legacy',json.dumps(self.row)))
        self.assertEqual(self.context()['outcome_summary'],[])
        self.assertEqual(self.q.db.execute('SELECT count(*) FROM observations').fetchone()[0],1,'preserve historical evidence for reconciliation')
    def test_trusted_evidence_changes_later_context_without_using_declared_metrics(self):
        self.assertEqual(self.context()['outcome_summary'],[])
        result=machine.import_results(self.q,[self.row],analytics_reader=self.reader)
        machine.import_results(self.q,[self.row],analytics_reader=self.reader)
        observed=self.context()['outcome_summary'][0]
        self.assertEqual(observed['metrics'],{'views':120,'conversions':2})
        self.assertEqual(observed['conversion_attribution'],'verified_artifact_events')
        self.assertEqual(observed['analytics_provenance']['source'],'fixture-provider-analytics')
        stored=json.loads(self.q.db.execute('SELECT payload FROM observations').fetchone()[0])
        self.assertEqual(stored['declared_metrics'],self.row['metrics'])
        self.assertEqual(result['posts'][0]['evidence_kind'],'verified-analytics')
        self.assertEqual(self.q.db.execute('SELECT count(*) FROM observations').fetchone()[0],1)
        self.readback['metrics']['views']=121
        with self.assertRaises(ValueError):machine.import_results(self.q,[self.row],analytics_reader=self.reader)
    def test_trusted_retry_ignores_retrieval_and_caller_metadata_but_preserves_attempts(self):
        machine.import_results(self.q,[self.row],analytics_reader=self.reader)
        first=json.loads(self.q.db.execute('SELECT payload FROM observations').fetchone()[0])
        self.readback['retrieved_at']='2026-10-10T00:01:00Z'
        caller={**self.row,'metrics':{'views':777},'utm_content':'changed-declaration'}
        result=machine.import_results(self.q,[caller],analytics_reader=self.reader)
        self.assertEqual(self.q.db.execute('SELECT count(*) FROM observations').fetchone()[0],1)
        self.assertEqual(json.loads(self.q.db.execute('SELECT payload FROM observations').fetchone()[0]),first)
        self.assertEqual(result['posts'][0]['metrics'],first['metrics'])
        self.assertEqual(self.q.db.execute("SELECT count(*) FROM events WHERE action='analytics_readback'").fetchone()[0],2)
        self.readback['attribution']['event_ids']=['different-event']
        with self.assertRaises(ValueError):machine.import_results(self.q,[caller],analytics_reader=self.reader)
    def test_verified_publication_retry_keeps_observation_binding(self):
        machine.import_results(self.q,[self.row],analytics_reader=self.reader)
        self.q.receipt('job',dict(self.receipt),publication_readback=True)
        with self.assertRaisesRegex(ValueError,'Verified publication receipt changed'):
            self.q.receipt('job',{**self.receipt,'sent_at':'2026-10-01T12:01:00Z'},publication_readback=True)
        self.assertEqual(len(machine.accepted_observations(self.q)),1)
        self.assertEqual(self.q.db.execute("SELECT count(*) FROM events WHERE action='verified_publication'").fetchone()[0],1)

    def test_verified_planner_summary_preserves_trusted_metrics_and_provenance(self):
        import planner
        machine.import_results(self.q,[self.row],analytics_reader=self.reader)
        trusted=machine.accepted_observations(self.q)
        summaries=[];original=planner.ops.summarize_results
        def capture(rows,*args,**kwargs):
            result=original(rows,*args,**kwargs);summaries.append(result);return result
        with patch.object(planner.ops,'summarize_results',side_effect=capture):
            planner.weekly_plan({'references':[]},'2026-11-30',trusted,verified=True)
        self.assertEqual(summaries[0]['posts'][0]['metrics']['conversions'],2)
        self.assertEqual(summaries[0]['posts'][0]['analytics_provenance']['source'],self.readback['source'])
    def test_matching_utm_without_verified_events_keeps_conversions_unknown(self):
        self.readback.pop('attribution')
        machine.import_results(self.q,[self.row],analytics_reader=self.reader)
        self.assertIsNone(self.context()['outcome_summary'][0]['metrics']['conversions'])
    def test_rejects_unpublished_or_unproven_receipts_even_with_analytics(self):
        for patch in ({'status':'scheduled'},{'readback_verified':False},{'sent_at':None},{'package_sha256':'other'}):
            with self.subTest(patch=patch):
                self.q.db.execute('UPDATE jobs SET receipt=?',(json.dumps({**self.receipt,**patch}),))
                with self.assertRaises(ValueError):machine.import_results(self.q,[self.row],analytics_reader=self.reader)
        self.q.db.execute('UPDATE jobs SET receipt=?',(json.dumps(self.receipt),))
        self.q.db.execute("DELETE FROM events WHERE action='verified_publication'")
        with self.assertRaises(ValueError):machine.import_results(self.q,[self.row],analytics_reader=self.reader)
    def test_rejects_incompatible_windows_and_analytics_lineage_atomically(self):
        for patch in ({'account':'other'},{'artifact_id':'other'},{'provider_post_id':'other'},
                      {'window_start':'2026-10-01T00:00:00Z'},{'window_end':'2099-10-09T00:00:00Z'},
                      {'source':''},{'source_record_id':''},{'retrieved_at':'2026-10-08T00:00:00Z'},
                      {'metric_windows':{'views':{'start':self.row['window_start'],'end':'2026-10-10T00:00:00Z'}}}):
            with self.subTest(patch=patch):
                self.readback.update(patch)
                with self.assertRaises(ValueError):machine.import_results(self.q,[self.row],analytics_reader=self.reader)
                self.setUp_readback()
        early={**self.row,'window_start':'2026-10-01T00:00:00Z'}
        with self.assertRaises(ValueError):machine.import_results(self.q,[self.row,early],analytics_reader=self.reader)
        self.assertEqual(self.q.db.execute('SELECT count(*) FROM observations').fetchone()[0],0)
    def setUp_readback(self):
        self.readback={**{k:v for k,v in self.row.items() if k not in ('metrics','utm_content')},
                       'source':'fixture-provider-analytics','source_record_id':'aggregate-1','retrieved_at':'2026-10-10T00:00:00Z',
                       'metrics':{'views':120,'conversions':2}}

if __name__=='__main__':unittest.main()
