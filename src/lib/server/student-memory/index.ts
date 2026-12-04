/**
 * The student-memory read and propose API (package 8 wires these into
 * generation, review, report drafts and /api/ask).
 *
 *   compileStudentMemory(id, 'tutor')   — generator and independent reviewer
 *   compileStudentMemory(id, 'student') — the student question box only
 *   proposeStudentMemory({...})         — the only way a model adds anything
 *
 * Record the returned `hash` on each run so the run is reproducible.
 */
export {compileStudentMemory,proposeStudentMemory,studentAudienceItem,MEMORY_TEXT_LIMIT,type CompiledMemory,type MemoryAudience,type ModelSource} from './store.ts';
