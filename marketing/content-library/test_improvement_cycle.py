"""Offline cycle through real ledgers and encoded media, with simulated owner, reviewers and provider."""
import json
import shutil
import subprocess
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

import audio_qa
import autonomous
import content_pipeline
import creative_verification
import engine
import feedback
import feedback_repair
import idea_generation
import machine
import preparation
import publisher
import review_queue
from test_creative_fixtures import attest, passing_reviewer


class AtSubmission(datetime):
    @classmethod
    def now(cls, tz=None):
        return datetime(2025, 1, 1, tzinfo=timezone.utc).astimezone(tz)


class ImprovementCycle(unittest.TestCase):
    def test_repaired_release_and_conversion_evidence_reach_future_generation(self):
        with tempfile.TemporaryDirectory() as raw:
            root = Path(raw).resolve()
            queue = machine.Queue(root/'queue.sqlite3', policy={'credentials_healthy': True})
            store = content_pipeline.Store(root/'content-pipeline.sqlite3')
            self.addCleanup(queue.close)
            self.addCleanup(store.close)
            run, _ = store.claim_stage('ideation', 'cycle', '2025-01-01T00:00:00Z')
            hypothesis = {'format': 'rectangle-v2', 'audience': 'Parents', 'hook_he': 'כמה מלבנים?',
                          'premise': 'Ask parents to try a rectangle-counting question with their child and observe how they explain their count.'}
            concept = store.save_concepts(run, [hypothesis])[0]
            caption = 'כמה מלבנים? מאה בקליק'
            job = {'post': {'id': 'P013', 'caption': caption}, 'factory': {'template': hypothesis['format']},
                   'generated': {'concept_id': concept}, 'constraints': {'audio': 'silent'}}
            project = root/'source'
            project.mkdir()
            (project/'index.html').write_text('<html><body>1 + 2 = 3</body></html>')
            media = root/'fixture.mp4'
            subprocess.run(['ffmpeg','-v','error','-f','lavfi','-i','color=c=white:s=1080x1920:r=30:d=1',
                            '-an','-c:v','libx264','-preset','ultrafast','-pix_fmt','yuv420p',str(media)], check=True)
            bundle = engine.freeze(job, project, media, root/'artifacts')
            store.save_content_item('concept-'+concept, concept, bundle.name, 'verified', hypothesis)
            package = {'bundle': str(bundle), 'caption': caption, 'cta': 'educational', 'network':'instagram',
                       'account':'brand', 'preview_url':'https://example.test/original', 'scheduled_at':'2025-01-02T12:00:00Z', 'qa':audio_qa.inspect(bundle),
                       'creative_verification':attest(bundle, caption, 'educational')}
            old = queue.enqueue(package)
            rows = review_queue.release_rows(queue)
            rows[1][13] = 'For this format, remove the brand signature at the end of the caption.'
            request, = feedback.scan(queue, rows)
            feedback.claim(queue, request['id'])
            with self.assertRaises(ValueError):
                queue.approve(old, 'fixture owner')
            learning = {'scope':'format','format_id':hypothesis['format'],'rule':feedback_repair.CAPTION_RULE}
            proposal = {'status':'repair','actions':{'center':False,'music':'preserve','caption_suffix':'remove'},
                        'learnings':[learning], 'summary':'Removed the format-specific caption ending.'}
            with patch.object(creative_verification, '_codex_review', side_effect=passing_reviewer) as critics:
                correction = feedback_repair.repair(package, request['comment'], [], root/'feedback-corrections',
                    feedback_id=request['id'], interpreter=lambda **_: proposal,
                    renderer=lambda project, output: shutil.copyfile(media, output))
            self.assertEqual(correction['status'], 'ready_for_human')
            self.assertEqual(critics.call_count, 2)
            item = {**correction['item'], 'preview_url':'https://example.test/correction'}
            self.assertEqual(item['caption'], 'כמה מלבנים?')
            self.assertEqual(engine.verify(item['bundle'])['payload']['parent_artifact'], bundle.name)
            key = queue.enqueue(item)
            feedback.complete(queue, request['id'], replacement_ids=[key], current_feedback=request['comment'],
                              summary=correction['summary'], learnings=correction['learnings'])
            self.assertIsNone(queue.get(key)['approval_sha'])
            queue.approve(key, 'fixture owner')
            with patch.object(machine, 'datetime', AtSubmission):
                queue.begin_submission(key)
                with self.assertRaises(ValueError):
                    queue.begin_submission(key)
            receipt = {'package_sha256':key, 'provider':'buffer', 'id':'fixture-post', 'account':'brand',
                       'network':'instagram', 'status':'scheduled', 'readback_verified':True}
            publisher.import_receipt(queue, key, receipt)
            publisher.import_receipt(queue, key, {**receipt, 'status':'published', 'sent_at':'2025-01-02T12:00:01Z'})
            queue.receipt(key,{**receipt,'status':'published','sent_at':'2025-01-02T12:00:01Z'},publication_readback=True)
            observed = {'provider':'buffer','provider_post_id':receipt['id'],'network':'instagram','account':'brand',
                        'artifact_id':item['artifact_id'], 'utm_content':item['artifact_id'],
                        'window_start':'2025-01-03T00:00:00Z', 'window_end':'2025-01-10T00:00:00Z',
                        'metrics':{'views':120,'qualified_inquiries':3,'converted_students':1}}
            machine.import_results(queue,[observed],analytics_reader=lambda identity:{**identity,'source':'synthetic-provider','source_record_id':'cycle-counts','retrieved_at':'2025-01-11T00:00:00Z','metrics':observed['metrics'],'attribution':{'artifact_id':item['artifact_id'],'event_ids':['cycle-1']}})
            rules = feedback.rules(queue, hypothesis['format'])
            deferred_context = autonomous._idea_context({'creative_preferences':rules}, {'ideas':[]}, 2, store, queue)
            deferred = json.loads(idea_generation._prompt(deferred_context, 1).split('BRIEF DATA:\n')[-1])
            self.assertNotIn('outcome_summary', deferred)
            self.assertTrue(deferred['active_rules'])
            context = autonomous._idea_context({'creative_preferences':rules,'performance_optimization_enabled':True}, {'ideas':[]}, 2, store, queue)
            brief = json.loads(idea_generation._prompt(context, 1).split('BRIEF DATA:\n')[-1])
            result, = brief['outcome_summary']
            self.assertEqual(result['concept_id'], concept)
            self.assertEqual(result['premise'], hypothesis['premise'])
            self.assertEqual(result['metrics']['qualified_inquiries'], 3)
            self.assertEqual(result['metrics']['converted_students'], 1)
            _, future, _ = preparation._policy_project(project, job, rules, root)
            self.assertEqual(future['post']['caption'], 'כמה מלבנים?')
            _, control, _ = preparation._policy_project(project, job, feedback.rules(queue,'other-format'), root)
            self.assertEqual(control['post']['caption'], caption)
            self.assertEqual(engine.verify(bundle)['payload']['job']['post']['caption'], caption)
            self.assertEqual(queue.get(key)['status'], 'published')
            report = machine.venture_status(root)
            self.assertEqual(report['observations'][0]['converted_students'], 1)
            self.assertEqual(report['rules'][0]['source_feedback'], [request['id']])
            self.assertEqual(len(report['review_runs']), 1)
            self.assertNotIn(request['comment'], json.dumps(report))


if __name__ == '__main__':
    unittest.main()
