-- Umami 3.5 PostgreSQL schema. Run only against the dedicated analytics DB.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '2min';

DELETE FROM session_replay_saved AS s
WHERE NOT EXISTS (
  SELECT FROM session_replay AS r
  WHERE r.website_id = s.website_id AND r.visit_id = s.visit_id
    AND r.created_at >= now() - interval '14 days'
);
DELETE FROM session_replay WHERE created_at < now() - interval '14 days';
DELETE FROM heatmap_event
WHERE created_at < now() - interval '14 days' OR created_at > now() + interval '1 day';

DELETE FROM error_event WHERE created_at < now() - interval '90 days';
DELETE FROM error_issue AS i WHERE created_at < now() - interval '90 days'
  AND NOT EXISTS (SELECT FROM error_event AS e WHERE e.website_id = i.website_id AND e.issue_id = i.issue_id);
DELETE FROM event_data AS d WHERE d.created_at < now() - interval '90 days'
  OR EXISTS (SELECT FROM website_event AS e WHERE e.event_id = d.website_event_id AND e.created_at < now() - interval '90 days');
DELETE FROM revenue WHERE created_at < now() - interval '90 days';
DELETE FROM website_event WHERE created_at < now() - interval '90 days';
DELETE FROM session_data WHERE created_at < now() - interval '90 days';
DELETE FROM session_link WHERE created_at < now() - interval '90 days';
DELETE FROM session AS s WHERE created_at < now() - interval '90 days'
  AND NOT EXISTS (SELECT FROM website_event AS e WHERE e.session_id = s.session_id)
  AND NOT EXISTS (SELECT FROM error_event AS e WHERE e.session_id = s.session_id)
  AND NOT EXISTS (SELECT FROM session_data AS d WHERE d.session_id = s.session_id)
  AND NOT EXISTS (SELECT FROM revenue AS r WHERE r.session_id = s.session_id);
COMMIT;
