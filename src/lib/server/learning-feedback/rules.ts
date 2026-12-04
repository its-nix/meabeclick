import { createHash } from 'node:crypto';
import { handle } from '../db.ts';
import { parseFoundationRef, templateById } from '../plans/templates.ts';

export const policyLevels = [2, 3, 4, 5] as const;
export const policyTargets = ['generator', 'reviewer', 'both'] as const;
export const policyArtifacts = ['slides', 'homework', 'game', 'chat', 'any'] as const;

export interface PolicyScope {
  level: typeof policyLevels[number];
  scopeKey: string | null;
  target: typeof policyTargets[number];
  artifactType: typeof policyArtifacts[number];
}

export function checkedPolicyScope(input: Partial<Record<keyof PolicyScope, unknown>>, { historical = false } = {}): PolicyScope | null {
  const { level = 4, scopeKey = level === 5 ? null : level === 4 ? 'math' : undefined,
    target = 'generator', artifactType = 'any' } = input;
  if (!policyLevels.includes(level as PolicyScope['level']) ||
      !policyTargets.includes(target as PolicyScope['target']) ||
      !policyArtifacts.includes(artifactType as PolicyScope['artifactType']) ||
      (artifactType === 'chat' && (level !== 5 || target === 'reviewer'))) return null;
  if (level === 5) {
    if (scopeKey !== null) return null;
  } else {
    if (typeof scopeKey !== 'string' || !scopeKey || scopeKey.length > 200) return null;
    if (level === 4 && scopeKey !== 'math') return null;
    if (level === 3 && !historical && !templateById(scopeKey)) return null;
    if (level === 2 && !historical) {
      const ref = parseFoundationRef(scopeKey);
      const template = ref && templateById(ref.templateId);
      if (!template || !template.topics.some(topic => topic.key === ref.skillKey ||
          topic.branches.some(branch => branch.key === ref.skillKey || branch.skills.some(skill => skill.key === ref.skillKey)))) return null;
    }
  }
  return { level, scopeKey, target, artifactType } as PolicyScope;
}

export interface FeedbackRule extends PolicyScope {
  id: number;
  runId: number;
  guidance: string;
  revokedAt: string | null;
}

export interface RuleContext {
  templateId: string | null;
  skillKeys: readonly string[];
  subject: string;
  artifactType: Exclude<PolicyScope['artifactType'], 'any'>;
  role: 'generator' | 'reviewer' | 'chat';
}

export function feedbackRules(activeOnly = false): FeedbackRule[] {
  return handle().prepare(`
    SELECT id, run_id AS runId, guidance, revoked_at AS revokedAt, level,
           scope_key AS scopeKey, target, artifact_type AS artifactType
    FROM learning_feedback_policies
    ${activeOnly ? 'WHERE revoked_at IS NULL' : ''}
    ORDER BY id
  `).all() as unknown as FeedbackRule[];
}

export function selectRules(context: RuleContext, rules: readonly FeedbackRule[] = feedbackRules(true)): FeedbackRule[] {
  const skills = context.skillKeys.map(key => key.includes(':') ? key : `${context.templateId}:${key}`);
  const role = context.role === 'chat' ? 'generator' : context.role;
  return rules.filter(rule => {
    if (rule.revokedAt !== null || (rule.target !== 'both' && rule.target !== role)) return false;
    if ((context.role === 'chat' || context.artifactType === 'chat') && rule.level !== 5) return false;
    if (rule.artifactType !== 'any' && rule.artifactType !== context.artifactType) return false;
    if (rule.level === 5) return true;
    if (rule.level === 4) return rule.scopeKey === context.subject;
    if (rule.level === 3) return rule.scopeKey === context.templateId;
    return rule.scopeKey !== null && skills.some(key => key === rule.scopeKey || key.startsWith(rule.scopeKey + '.'));
  }).sort((a, b) => b.level - a.level || a.id - b.id);
}

/** A booking bundle covers several surfaces. Include each selected policy once. */
export interface RunRuleContext extends Omit<RuleContext, 'artifactType'> {
  artifactTypes: readonly RuleContext['artifactType'][];
}

export function selectRunRules({ artifactTypes, ...context }: RunRuleContext, rules: readonly FeedbackRule[] = feedbackRules(true)) {
  const selected = new Map<number, FeedbackRule>();
  for (const artifactType of artifactTypes) {
    for (const rule of selectRules({ ...context, artifactType }, rules)) selected.set(rule.id, rule);
  }
  return [...selected.values()].sort((a, b) => b.level - a.level || a.id - b.id);
}

// Preserve the digest of legacy math guidance so historical authoring receipts still match.
export function feedbackPolicyHash(rules: readonly FeedbackRule[]): string {
  const rows = [...rules].sort((a, b) => a.id - b.id).map(rule => {
    const { id, runId, guidance, level, scopeKey, target, artifactType } = rule;
    const legacy = { id, run_id: runId, guidance };
    return level === 4 && scopeKey === 'math' && target === 'generator' && artifactType === 'any'
      ? legacy : { ...legacy, level, scopeKey, target, artifactType };
  });
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex');
}
