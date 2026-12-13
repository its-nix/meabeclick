import {basename} from 'node:path';
import {handle, inTransaction} from '../db.ts';
import {templateById} from '../plans/templates.ts';
import {inspectQuizVersion, loadQuizVersion, quizContentFiles} from './content.ts';
import type {Assignment, Pool, Tree} from './types.ts';
import {QUIZ_FILE} from './validate.ts';

type Approval = {tree_id: string; version: number; content_hash: string; approved_by: number; approved_at: string; revoked_at: string | null};

function approval(id: string, version: number) {
  return handle().prepare('SELECT * FROM quiz_tree_approvals WHERE tree_id=? AND version=?').get(id, version) as Approval | undefined;
}

export function quizVersionForOwner(id: string, version: number) {
  const file = loadQuizVersion(id, version);
  if (!file) throw Error('quiz-version-unavailable');
  return {...file, approval: approval(id, version) ?? null};
}

function reviewVersion(id: string, version: number, current: Approval | null) {
  const {file, validationError} = inspectQuizVersion(id, version);
  return {
    id, version, content: file?.content ?? null, hash: file?.hash ?? null, approval: current,
    validationError: validationError ?? (current && file?.hash !== current.content_hash
      ? 'טביעת האצבע של הקובץ שונה מזו שנשמרה באישור.' : null),
    state: current?.revoked_at ? 'revoked' as const : current ? 'approved' as const : 'unapproved' as const,
  };
}

export function quizReviewForOwner(id: string, version: number) {
  const review = reviewVersion(id, version, approval(id, version) ?? null);
  const tree = review.content && 'nodes' in review.content ? review.content : null;
  const reviewedSkills = new Set(Object.values(tree?.nodes ?? {}).map(node => node.skillRef));
  const curriculum = tree ? tree.topicRefs.flatMap(ref => {
    const template = templateById(ref);
    if (!template) return [];
    const topics = template.topics.filter(topic => topic.branches.some(branch => branch.skills.some(skill => reviewedSkills.has(skill.key))));
    return [{id: ref, track: template.track, topics: topics.map(topic => topic.title),
      skills: Object.fromEntries(template.topics.flatMap(topic =>
        topic.branches.flatMap(branch => branch.skills.map(skill => [skill.key, skill.title])))) as Record<string, string>}];
  }) : [];
  return {...review, curriculum};
}

export function listQuizVersionsForOwner() {
  const rows = handle().prepare('SELECT * FROM quiz_tree_approvals').all() as Approval[];
  const key = (id: string, version: number) => `${id}.v${version}`;
  const approvals = new Map(rows.map(row => [key(row.tree_id, row.version), row]));
  const versions = new Map(rows.map(row => [key(row.tree_id, row.version), {id: row.tree_id, version: row.version}]));
  const invalidFiles: string[] = [];
  for (const path of quizContentFiles()) {
    const name = basename(path);
    const match = QUIZ_FILE.exec(name);
    if (!match || !Number.isSafeInteger(Number(match[2]))) {
      invalidFiles.push(name);
      continue;
    }
    const [, id, rawVersion] = match;
    const version = Number(rawVersion);
    versions.set(key(id, version), {id, version});
  }
  return {
    versions: Array.from(versions.values()).sort((a, b) => a.id.localeCompare(b.id) || b.version - a.version)
      .map(({id, version}) => {
        const {hash, validationError, state} = reviewVersion(id, version, approvals.get(key(id, version)) ?? null);
        return {id, version, hash, validationError, state};
      }),
    invalidFiles,
  };
}

export function countUnavailableCurrentQuizVersions() {
  const rows = handle().prepare(`SELECT a.* FROM quiz_tree_approvals a JOIN (
    SELECT tree_id, MAX(version) AS version FROM quiz_tree_approvals WHERE revoked_at IS NULL GROUP BY tree_id
  ) newest USING (tree_id, version)`).all() as Approval[];
  return rows.filter(row => loadQuizVersion(row.tree_id, row.version)?.hash !== row.content_hash).length;
}

export function approveQuiz(id: string, version: number, reviewedHash: unknown, ownerId: number) {
  return inTransaction(() => {
    const owner = handle().prepare("SELECT 1 FROM teachers WHERE id=? AND active=1 AND role='owner'").get(ownerId);
    if (!owner) throw Error('not-allowed');
    const {hash, approval: current} = quizVersionForOwner(id, version);
    if (hash !== reviewedHash || (current && current.content_hash !== hash)) throw Error('quiz-hash-mismatch');
    if (current?.revoked_at) throw Error('quiz-version-revoked');
    handle().prepare(`INSERT OR IGNORE INTO quiz_tree_approvals (tree_id,version,content_hash,approved_by,approved_at)
      VALUES(?,?,?,?,?)`).run(id, version, hash, ownerId, new Date().toISOString());
    return approval(id, version)!;
  }, 'immediate');
}

export function revokeQuiz(id: string, version: number, reviewedHash: unknown, ownerId: number) {
  return inTransaction(() => {
    const owner = handle().prepare("SELECT 1 FROM teachers WHERE id=? AND active=1 AND role='owner'").get(ownerId);
    if (!owner) throw Error('not-allowed');
    const current = approval(id, version);
    if (!current || current.content_hash !== reviewedHash) throw Error('quiz-hash-mismatch');
    handle().prepare('UPDATE quiz_tree_approvals SET revoked_at=? WHERE tree_id=? AND version=? AND revoked_at IS NULL')
      .run(new Date().toISOString(), id, version);
    return approval(id, version)!;
  }, 'immediate');
}

/** Match approval first, then verify the exact file. An older valid version can still be eligible. */
export function eligibleQuizContent() {
  const rows = handle().prepare('SELECT * FROM quiz_tree_approvals WHERE revoked_at IS NULL ORDER BY tree_id,version DESC').all() as Approval[];
  const trees = new Map<string, {tree: Tree; hash: string}>();
  let generic: {pool: Pool; hash: string} | null = null;
  for (const row of rows) {
    if (trees.has(row.tree_id) || (row.tree_id === 'generic' && generic)) continue;
    const file = loadQuizVersion(row.tree_id, row.version);
    if (!file || file.hash !== row.content_hash) continue;
    if ('questions' in file.content) generic = {pool: file.content, hash: file.hash};
    else trees.set(row.tree_id, {tree: file.content, hash: file.hash});
  }
  return {trees, generic};
}

export function resolveAssignment(assignment: Assignment) {
  const {id, version, hash} = assignedVersion(assignment);
  return resolveQuizVersion(id, version, hash);
}

export function resolveQuizVersion(id: string, version: number, hash: string) {
  const record = approval(id, version);
  const file = loadQuizVersion(id, version);
  return record?.content_hash === hash && file?.hash === hash ?
    {content: file.content, revoked: !!record.revoked_at} : null;
}

export function assignedVersion(assignment: Assignment) {
  if (assignment.source === 'quiz-tree') {
    const {treeId: id, treeVersion: version, contentHash: hash} = assignment.identity;
    return {id, version, hash};
  }
  const {poolVersion: version, contentHash: hash} = assignment.identity;
  return {id: 'generic', version, hash};
}
