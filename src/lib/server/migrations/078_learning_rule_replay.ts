export const sql = `
ALTER TABLE learning_feedback_runs ADD COLUMN rule_replay TEXT CHECK (rule_replay IS NULL OR json_valid(rule_replay));
`;
