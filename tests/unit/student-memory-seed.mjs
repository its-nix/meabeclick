/**
 * Raw-SQL fixture for memory items, for tests only. The store deliberately
 * exports no generic trusted writer, so a test that needs an item with a given
 * tier, section and source inserts it the way a writer's row would look — or,
 * to prove the compiler ignores labels, the way a wrong writer's row would.
 */
export function seedMemory(handle,M,input){
 const at=input.at??new Date().toISOString();
 const text=M.boundMemoryText(input.text);
 const state=input.state??(input.tier==='inferred'?'proposed':'confirmed');
 const id=handle().prepare(`INSERT INTO student_memory_items(student_id,tier,section,text,text_key,source_kind,source_ref,subject_key,state,created_at,updated_at)
  VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(input.studentId,input.tier??'confirmed',input.section??'tutor-private',text,M.memoryTextKey(text),
  input.sourceKind??'tutor',input.sourceRef??'seed',input.subjectKey??null,state,at,at).lastInsertRowid;
 return M.getMemoryItem(Number(id));
}
