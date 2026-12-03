export const sql = `
ALTER TABLE learning_feedback_policies ADD COLUMN level INTEGER NOT NULL DEFAULT 4 CHECK (level IN (2,3,4,5));
ALTER TABLE learning_feedback_policies ADD COLUMN scope_key TEXT DEFAULT 'math'
 CHECK ((level = 5 AND scope_key IS NULL) OR (level < 5 AND scope_key IS NOT NULL AND length(scope_key) > 0));
ALTER TABLE learning_feedback_policies ADD COLUMN target TEXT NOT NULL DEFAULT 'generator' CHECK (target IN ('generator','reviewer','both'));
ALTER TABLE learning_feedback_policies ADD COLUMN artifact_type TEXT NOT NULL DEFAULT 'any' CHECK (artifact_type IN ('slides','homework','game','chat','any'));
ALTER TABLE learning_feedback_policies ADD COLUMN promoted_from INTEGER;
`;
