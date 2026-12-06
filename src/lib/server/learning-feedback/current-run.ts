function currentFeedbackSource(requireMatchingFeedback: boolean) {
  return `EXISTS(
  SELECT 1 FROM learning_feedback_artifacts a
  WHERE a.file_id=learning_feedback_runs.file_id
    AND a.source_version=learning_feedback_runs.source_version
    ${requireMatchingFeedback ? 'AND a.feedback_hash=learning_feedback_runs.feedback_hash' : ''}
    AND a.state<>'cancelled'
    AND (a.booking_id IS NULL OR EXISTS(
      SELECT 1 FROM bookings_v2 b WHERE b.id=a.booking_id AND b.status='confirmed'
    ))
)`;
}

/** Reviews require the same source, feedback and booking. */
export const CURRENT_FEEDBACK_RUN_SQL = currentFeedbackSource(true);

/** Apply recovery can reconcile writes after feedback changes. */
export const APPLY_FEEDBACK_SOURCE_SQL = currentFeedbackSource(false);
