from pathlib import Path
import tempfile
import unittest
import feedback
import publisher
from test_machine import QueueTests

class PublisherTests(QueueTests):
    def test_export_requires_approval_and_prevents_second_submission(self):
        key=self.q.enqueue(self.package)
        with tempfile.TemporaryDirectory() as raw:
            with self.assertRaises(ValueError):publisher.export_submission(self.q,key,raw)
            self.q.approve(key,'owner')
            p=publisher.export_submission(self.q,key,raw)
            self.assertTrue((p/'asset.mp4').exists())
            self.assertEqual(self.q.get(key)['status'],'uncertain')
            with self.assertRaises(ValueError):publisher.export_submission(self.q,key,raw)
    def test_receipt_for_wrong_package_rejected(self):
        key=self.q.enqueue(self.package);self.q.approve(key,'owner');self.q.begin_submission(key)
        with self.assertRaises(ValueError):publisher.import_receipt(self.q,key,{'package_sha256':'wrong','provider':'test','id':'x','status':'scheduled'})

    def test_manual_handoff_and_non_buffer_receipt_both_surface_late_feedback(self):
        key=self.q.enqueue(self.package);self.q.approve(key,'owner')
        publisher.export_submission(self.q,key,self.root/'handoff')
        header=['']*14;header[0],header[8],header[13]='release_id','media_sha256','feedback'
        row=['']*14;row[0],row[8],row[13]=key,self.package['qa']['media_sha256'],'Change the title'
        feedback.scan(self.q,[header,row])
        (job,post_id),=feedback.scheduled_holds(self.q)
        message=feedback.scheduled_hold_message(self.q,job,post_id)
        self.assertIn('Check the publishing provider',message)
        self.assertNotIn('Buffer',message)
        publisher.import_receipt(self.q,key,{'package_sha256':key,'provider':'manual-provider','id':'remote-post',
                                            'status':'scheduled','network':'instagram','account':'brand'})
        (job,post_id),=feedback.scheduled_holds(self.q)
        self.assertIn('manual-provider post remote-post',feedback.scheduled_hold_message(self.q,job,post_id))

if __name__=='__main__':unittest.main()
