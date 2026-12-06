/** A claim is current only while its source version, feedback and booking still match. */
export const CURRENT_FEEDBACK_RUN_SQL = `EXISTS(
  SELECT 1 FROM learning_feedback_artifacts a
  WHERE a.file_id=learning_feedback_runs.file_id
    AND a.source_version=learning_feedback_runs.source_version
    AND a.feedback_hash=learning_feedback_runs.feedback_hash
    AND a.state<>'cancelled'
    AND (a.booking_id IS NULL OR EXISTS(
      SELECT 1 FROM bookings_v2 b WHERE b.id=a.booking_id AND b.status='confirmed'
    ))
)`;
