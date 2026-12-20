import {mathText,mathFormula} from '../math-text.ts';
import {numericAnswer,type PresenterNotes} from './numeric.ts';

export const VISUAL_RULE_VERSION='mea-visual-v1';
/** A practice game has at least this many rounds; each round carries a difficulty 1..GAME_LEVELS inside the lesson's own objectives. */
export const GAME_MIN_ROUNDS=10,GAME_MAX_ROUNDS=12,GAME_LEVELS=3;
export const DECK_LAYOUTS=['cover','visual','split','compare','source','working','challenge','recap'] as const;
export interface NormalState {mean:number;sd:number;lowerZ:number|null;upperZ:number|null;pointZ:number|null;hideZ:number|null}
export interface NormalModel {mode:'population'|'curve'|'spread'|'bands'|'cumulative'|'axis'|'position';interactive:'none'|'spread'|'region'|'position';showProbability:boolean;states:NormalState[]}
export interface PartitionModel {mode:'partition';parts:number[];shaded:number}
export type DeckModel = NormalModel | PartitionModel;
export interface DeckBlock {type:'copy'|'equation'|'model'|'source'|'callout';text:string;model:DeckModel|null;sourceId:string|null;reveal:number}
export interface DeckTask {id:string;title:string;prompt:string;givens:string;objectiveId:string;support:'guided'|'independent';grading:'checked'|'tutor-review';model:DeckModel|null;check:{kind:'number'|'choice'|'region';answer:number|number[];options:string[]}|null;hints:string[];solution:string;success:string;retry:string;difficulty:number|null}
export interface DeckSlide {id:string;title:string;kicker:string;prompt:string;objectiveId:string;layout:typeof DECK_LAYOUTS[number];blocks:DeckBlock[];taskId:string|null;presenterNotes:PresenterNotes}
export interface VisualLesson {version:1;ruleVersion:string;title:string;subtitle:string;durationMin:number;homeworkMinutes:number;objectives:{id:string;title:string}[];agenda:{title:string;minutes:number;slideId:string}[];slides:DeckSlide[];tasks:DeckTask[];homework:DeckTask[];games:{id:string;title:string;intro:string;kind:'region'|'axis'|'quiz';rounds:DeckTask[]}[];sourceSolutions:{questionId:string;part:string;slideId:string;answer:string}[]}
/** Game rounds only: 10-12 rounds, an integer difficulty 1-3 on each, and at least two levels so difficulty can actually move. */
function gameRounds(need:Need,rounds:any[],path:string){
 if(rounds.length<GAME_MIN_ROUNDS){need(false,'משחק תרגול דורש לפחות עשר שאלות',path,'game_round_count');return;}
 const levels=new Set<unknown>();
 for(const [i,r] of rounds.entries()){
  if(!object(r))continue;
  const valid=Number.isInteger(r.difficulty)&&r.difficulty>=1&&r.difficulty<=GAME_LEVELS;
  need(valid,'לכל שאלה במשחק דרושה רמת קושי 1 עד 3',`${path}[${i}].difficulty`,'game_difficulty');
  if(valid)levels.add(r.difficulty);
 }
 for(let i=1;i<rounds.length;i++)if(object(rounds[i])&&object(rounds[i-1])&&Number.isInteger(rounds[i].difficulty)&&Number.isInteger(rounds[i-1].difficulty)&&rounds[i].difficulty<rounds[i-1].difficulty){need(false,'שאלות המשחק חייבות לעלות ברמת הקושי',`${path}[${i}].difficulty`,'game_difficulty_order');break;}
 need(levels.size>=2,'רמת הקושי במשחק חייבת להשתנות לפחות בין שתי רמות',path,'game_difficulty_range');
}
export interface DeckFinding {rule:string;path:string;reason:string}
export interface DeckValidation {durationMin?:number;sourceAnswers?:Record<string,Record<string,string>>;onFinding?:(finding:DeckFinding)=>void}
const object=(v:unknown):v is Record<string,any>=>!!v&&typeof v==='object'&&!Array.isArray(v);
function mathReason(error:unknown):string{
 // KaTeX exceptions can quote the formula and its surrounding text.
 if(error instanceof Error&&error.name==='ParseError'){
  if(error.message.startsWith("KaTeX parse error: LaTeX-incompatible input and strict mode is set to 'error': Unrecognized Unicode character"))return 'KaTeX ParseError: unsupported Unicode character';
  return 'KaTeX ParseError: invalid or unsupported TeX';
 }
 return 'KaTeX rendering failed';
}
function textProblem(v:unknown,max:number,empty:boolean):string|undefined{
 if(typeof v!=='string')return 'Expected text';
 if(!empty&&!v.trim())return 'Text is required';
 if(v.length>max)return `Text exceeds ${max} characters`;
 if(/(?<!\$)\$(?!\$)/.test(v))return 'Single dollar delimiters are unsupported';
 let reason:string|undefined;
 if(mathText(v,error=>{reason??=mathReason(error);}).includes('data-math-error'))return reason??'Math error marker in text';
}
const id=(v:unknown)=>typeof v==='string'&&/^[a-z0-9-]{1,80}$/.test(v);
const finite=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=10000;
const axisZ=(v:unknown)=>finite(v)&&Math.abs(Number(v))<=2.5&&Number.isInteger(Number(v)*2);
const regionZ=(v:unknown)=>v===-4||v===4||axisZ(v);
type Need=(v:unknown,msg:string,path:string,rule:string,reason?:string)=>void;
/** Options compare as students read them: TeX delimiters, spacing, case and minus/dash forms do not make two options
 *  different. NFC, not NFKC, so that x² and x2 stay distinct. */
const sameOption=(option:string)=>option.normalize('NFC').replace(/\\[()]/g,'').replace(/[\u2212\u2013\u2010-]/g,'-').replace(/\s+/g,'').toLowerCase();
/** Control characters other than whitespace are never lesson text, and the native renderer cannot draw them. */
const CONTROL=/[\u0000-\u0008\u000e-\u001f\u007f]/;
function controlCharacters(need:Need,value:unknown,parts:(string|number)[]=[],found={count:0}):void{
 if(parts.length>12||found.count>=8)return;
 if(typeof value==='string'){
  if(!CONTROL.test(value))return;
  found.count++;
  const path=parts.length&&parts.every(part=>typeof part==='number'||/^[a-zA-Z]+$/.test(part))
   ? parts.map((part,i)=>typeof part==='number'?'['+part+']':(i?'.':'')+part).join('')
   : '$';
  need(false,'תו בקרה בטקסט: '+['lesson',...parts].join('.'),path,'control_character','Remove control characters from text');
 }else if(Array.isArray(value))value.slice(0,200).forEach((v,i)=>controlCharacters(need,v,[...parts,i],found));
 else if(object(value))for(const [key,v]of Object.entries(value).slice(0,200))controlCharacters(need,v,[...parts,key],found);
}
function textCheck(need:Need,v:unknown,max:number,path:string,rule:string,message:string,empty=false){
 const reason=textProblem(v,max,empty);
 need(reason===undefined,message,path,rule,reason);
}
function taskCheckers(need:Need,list:(v:unknown,max:number,min:number,path:string)=>any[],goals:Set<string>,taskIds:Set<string>){
 const model=(m:unknown,path:string)=>{
  if(!object(m)){need(false,'מודל מתמטי לא תקין',path,'invalid_model','Expected a model object');return;}
  if(m.mode==='partition'){
   const weights=m.parts;
   need(Array.isArray(weights)&&weights.length>=2&&weights.length<=16&&weights.every((n:unknown)=>typeof n==='number'&&Number.isInteger(n)&&n>=1&&n<=16),'סרט שברים דורש 2–16 חלקים במשקלים שלמים וחיוביים',path+'.parts','partition_parts');
   need(Array.isArray(weights)&&Number.isInteger(m.shaded)&&m.shaded>=0&&m.shaded<=weights.length,'מספר החלקים הצבועים אינו תקין',path+'.shaded','partition_shaded');
   return;
  }
  need(['population','curve','spread','bands','cumulative','axis','position'].includes(m.mode)&&['none','spread','region','position'].includes(m.interactive)&&typeof m.showProbability==='boolean','מצב המחשה לא נתמך',path,'model_mode');
  need(m.interactive==='none'||Array.isArray(m.states)&&m.states.length===1,'חקירה חופשית דורשת מצב יחיד עם הסבר שמתעדכן',path+'.states','interactive_model_states');
  for(const [i,s] of list(m.states,5,1,path+'.states').entries()){
   const statePath=`${path}.states[${i}]`;
   if(!object(s)){need(false,'מצב המחשה לא תקין',statePath,'invalid_model_state');continue;}
   need(finite(s.mean)&&finite(s.sd)&&s.sd>=.1&&s.sd<=100,'פרמטרי התפלגות לא תקינים',statePath,'distribution_parameters');
   for(const k of ['lowerZ','upperZ','pointZ','hideZ'])need(s[k]===null||finite(s[k])&&Math.abs(s[k])<=4,'מיקום על ההתפלגות לא תקין',statePath+'.'+k,'distribution_position');
   need((s.lowerZ===null&&s.upperZ===null)||(finite(s.lowerZ)&&finite(s.upperZ)&&s.lowerZ<s.upperZ),'תחום צביעה לא תקין',statePath,'shading_range');
   if(m.interactive==='region')need(finite(s.lowerZ)&&finite(s.upperZ)&&(m.mode!=='cumulative'||s.lowerZ===-4),'גבולות חקירה אינם תואמים לבקרים',statePath,'region_controls_range');
   if(m.interactive==='position')need(finite(s.pointZ),'חקירת מיקום דורשת מיקום התחלתי',statePath+'.pointZ','position_control_start');
   if(m.mode==='axis'&&s.hideZ!==null)need(axisZ(s.hideZ),'מיקום תווית אינו סימון ציר נתמך',statePath+'.hideZ','axis_tick');
  }
 };
 const checkTask=(t:unknown,path:string)=>{
  if(!object(t)){need(false,'משימה לא תקינה',path,'invalid_task','Expected a task object');return;}
  need(id(t.id),'מזהה משימה לא תקין: אותיות לטיניות קטנות, ספרות ומקפים בלבד',path+'.id','task_id','Use lowercase Latin letters, digits and hyphens only');
  need(!id(t.id)||!taskIds.has(t.id),'מזהי משימות חייבים להיות ייחודיים',path+'.id','task_id','Every task ID must be unique');taskIds.add(t.id);
  const fields='נתוני משימה חסרים',feedback='משוב משימה לא תקין',hints='חסרים רמזים מדורגים';
  for(const [key,max] of Object.entries({title:140,prompt:900,givens:1000}))textCheck(need,t[key],max,path+'.'+key,'task_field',fields);
  need(goals.has(t.objectiveId),fields,path+'.objectiveId','task_field','Expected an existing objective ID');
  need(['guided','independent'].includes(t.support),fields,path+'.support','task_field','Expected guided or independent');
  need(['checked','tutor-review'].includes(t.grading),feedback,path+'.grading','task_feedback','Expected checked or tutor-review');
  for(const [key,max] of Object.entries({solution:1800,success:350,retry:350}))textCheck(need,t[key],max,path+'.'+key,'task_feedback',feedback);
  const hasHints=Array.isArray(t.hints)&&t.hints.length>=1&&t.hints.length<=3;
  need(hasHints,hints,path+'.hints','task_hints','Expected 1–3 hints');
  if(hasHints)for(const [i,hint] of t.hints.entries())textCheck(need,hint,450,`${path}.hints[${i}]`,'task_hints',hints);
  if(t.model!==null){model(t.model,path+'.model');if(t.model?.mode!=='partition')need(t.model?.showProbability===false&&t.model?.interactive==='none'&&t.model?.states?.length===1,'מודל שאלה אינו יכול לחשוף תשובה או לאפשר פתרון חופשי',path+'.model','task_model_reveals_answer');}
  const c=t.check;
  if(t.grading==='tutor-review'){need(c===null,'נימוק פתוח נבדק בידי מורה',path+'.check','tutor_review_check','Expected null');return;}
  if(!object(c)){need(false,'חסרה בדיקת משימה',path+'.check','missing_task_check','Expected a check object');return;}
  const choices='אפשרויות משימה לא תקינות';
  need(Array.isArray(c.options),choices,path+'.check.options','task_options','Expected an options array');
  if(Array.isArray(c.options))for(const [i,option] of c.options.entries())textCheck(need,option,220,`${path}.check.options[${i}]`,'task_options',choices);
  if(c.kind==='number')need(finite(c.answer),'מפתח מספרי לא תקין',path+'.check.answer','number_answer');
  else if(c.kind==='choice'){
   need(Number.isInteger(c.answer)&&c.options?.length>=2&&c.options.length<=4&&c.answer>=0&&c.answer<c.options.length,'מפתח בחירה לא תקין',path+'.check.answer','choice_answer');
   // Two options that read the same make a correct choice gradable as wrong.
   if(Array.isArray(c.options)){const seen=new Set<string>();for(const [i,option] of c.options.entries())if(typeof option==='string'){const key=sameOption(option);need(!seen.has(key),'אפשרות בחירה כפולה',`${path}.check.options[${i}]`,'duplicate_option','Every choice option must differ from the others');seen.add(key);}}
  }
  else if(c.kind==='region')need(t.model&&t.model.mode!=='partition'&&Array.isArray(c.answer)&&c.answer.length===2&&c.answer.every(regionZ)&&c.answer[0]<c.answer[1],'מפתח תחום אינו ניתן לבחירה בבקרים',path+'.check.answer','region_answer');
  else need(false,'סוג בדיקה לא נתמך',path+'.check.kind','task_check_kind');
  if(object(t.model)&&t.model.mode!=='partition'&&Array.isArray(t.model.states)&&object(t.model.states[0])&&object(c)){
   const s=t.model.states[0];
   if(c.kind==='number'){
    need(c.answer!==s.mean,'שאלת ממוצע לא ידוע דורשת מודל ריק כדי לא לחשוף את הממוצע',path+'.model','task_model_reveals_mean');
    const z=(c.answer-s.mean)/s.sd;
    if(Math.abs(z)<=2.5&&Math.abs(z*2-Math.round(z*2))<1e-7)need(s.hideZ===z,'תשובת משימה מספרית מופיעה בתוויות הציר',path+'.model.states[0].hideZ','task_axis_reveals_answer');
    if(t.model.mode==='axis')need(s.hideZ!==null&&s.hideZ!==0&&Math.abs(s.mean+s.sd*s.hideZ-c.answer)<1e-7,'תווית חסרה חייבת להתאים למפתח',path+'.model.states[0].hideZ','task_axis_answer');
    if(s.pointZ!==null)need(s.hideZ===s.pointZ,'מיקום פתרון מספרי חייב להיות מוסתר',path+'.model.states[0].hideZ','task_position_reveals_answer');
   }
   if(c.kind==='region')need(s.lowerZ===null&&s.upperZ===null,'משימת צביעה חייבת להתחיל בלי צביעה',path+'.model.states[0]','task_region_reveals_answer');
  }
 };
 return {model,checkTask};
}
function checkGames(games:unknown[],need:Need,list:(v:unknown,max:number,min:number,path:string)=>any[],checkTask:(value:unknown,path:string)=>void){
 const gameIds=new Set<string>(),message='משחק לא תקין';
 for(const [i,g] of games.entries()){
  const path='games['+i+']';
  if(!object(g)){need(false,message,path,'invalid_game','Expected a game object');continue;}
  need(id(g.id),message,path+'.id','game_id','Use lowercase Latin letters, digits and hyphens only');
  need(!id(g.id)||!gameIds.has(g.id),message,path+'.id','game_id','Every game ID must be unique');
  textCheck(need,g.title,120,path+'.title','game_text',message);
  textCheck(need,g.intro,300,path+'.intro','game_text',message);
  need(['region','axis','quiz'].includes(g.kind),message,path+'.kind','game_kind');
  gameIds.add(g.id);
  const rounds=list(g.rounds,GAME_MAX_ROUNDS,GAME_MIN_ROUNDS,path+'.rounds');
  gameRounds(need,rounds,path+'.rounds');
  for(const [j,t] of rounds.entries())checkTask(t,path+'.rounds['+j+']');
 }
}
export function visualLessonProblems(raw:unknown,options:DeckValidation={}):string[]{
 const errors:string[]=[],need:Need=(v,msg,path,rule,reason=msg)=>{
  if(v)return;
  errors.push(msg);
  options.onFinding?.({rule,path,reason});
 };
 if(!object(raw)){need(false,'חבילת המצגת אינה אובייקט','$','invalid_lesson','Expected a lesson object');return errors;}
 const p=raw;
 need(p.version===1&&p.ruleVersion===VISUAL_RULE_VERSION,'גרסת מצגת לא נתמכת','$','lesson_version');
 textCheck(need,p.title,140,'title','lesson_title','כותרת מצגת לא תקינה');
 textCheck(need,p.subtitle,240,'subtitle','lesson_title','כותרת מצגת לא תקינה');
 need([45,90,135].includes(p.durationMin)&&(!options.durationMin||p.durationMin===options.durationMin),'משך שיעור לא תקין','durationMin','lesson_duration');
 need(finite(p.homeworkMinutes)&&p.homeworkMinutes>=10&&p.homeworkMinutes<=15,'משך שיעורי הבית לא תקין','homeworkMinutes','homework_duration');
 const list=(value:unknown,max:number,min:number,field:string):any[]=>{
  if(Array.isArray(value)&&value.length>=min&&value.length<=max)return value;
  const size=Array.isArray(value)?value.length:'—';
  const reason=Array.isArray(value)?`Expected ${min}–${max} entries, found ${size}`:'Expected an array';
  need(false,`רשימת מצגת חסרה או ארוכה מדי (נדרשים ${min}–${max}, התקבלו ${size})`+(!field.includes('.')?`: lesson.${field}`:''),field,'lesson_list',reason);
  return [];
 };
 const objectives=list(p.objectives,4,1,'objectives'),slides=list(p.slides,p.durationMin===90?30:40,p.durationMin===90?20:8,'slides');
 const tasks=list(p.tasks,12,1,'tasks'),homework=list(p.homework,6,1,'homework'),games=list(p.games,2,2,'games'),agenda=list(p.agenda,12,1,'agenda');
 const goals=new Set<string>(),slideIds=new Set<string>(),taskIds=new Set<string>(),sourceIds=new Set<string>();
 for(const [i,o] of objectives.entries()){
  const path=`objectives[${i}]`;
  need(object(o)&&id(o.id)&&!goals.has(o.id),'יעד לא תקין',path+'.id','objective_id');
  if(object(o)){textCheck(need,o.title,180,path+'.title','objective_title','יעד לא תקין');goals.add(o.id);}
 }
 const {model,checkTask}=taskCheckers(need,list,goals,taskIds);
 for(const [i,s] of slides.entries()){
  const path=`slides[${i}]`;
  if(!object(s)){need(false,'שקף לא תקין',path,'invalid_slide','Expected a slide object');continue;}
  need(id(s.id),'מזהה שקף לא תקין: אותיות לטיניות קטנות, ספרות ומקפים בלבד',path+'.id','slide_id','Use lowercase Latin letters, digits and hyphens only');
  need(!id(s.id)||!slideIds.has(s.id),'מזהי שקפים חייבים להיות ייחודיים',path+'.id','slide_id','Every slide ID must be unique');slideIds.add(s.id);
  const layoutMessage='טקסט או פריסה לא תקינים';
  textCheck(need,s.title,130,path+'.title','slide_text',layoutMessage);
  textCheck(need,s.kicker,90,path+'.kicker','slide_text',layoutMessage);
  textCheck(need,s.prompt,300,path+'.prompt','slide_text',layoutMessage,true);
  need(goals.has(s.objectiveId),layoutMessage,path+'.objectiveId','slide_objective','Expected an existing objective ID');
  need(DECK_LAYOUTS.includes(s.layout),layoutMessage,path+'.layout','slide_layout','Unsupported slide layout');
  need(!s.taskId||Array.isArray(s.blocks)&&s.blocks.length===0,'בדיקה עצמאית מוצגת מנתוני המשימה בלבד',path+'.blocks','task_slide_blocks');
  for(const [j,b] of list(s.blocks,5,s.taskId?0:1,path+'.blocks').entries()){
   const blockPath=`${path}.blocks[${j}]`;
   if(!object(b)){need(false,'תוכן שקף לא תקין',blockPath,'invalid_slide_block','Expected a block object');continue;}
   const blockMessage='בלוק מצגת לא תקין';
   need(['copy','equation','model','source','callout'].includes(b.type),blockMessage,blockPath+'.type','slide_block_type','Unsupported block type');
   textCheck(need,b.text,600,blockPath+'.text','slide_block_text',blockMessage,true);
   need(Number.isInteger(b.reveal)&&b.reveal>=0&&b.reveal<=4,blockMessage,blockPath+'.reveal','slide_block_reveal','Expected an integer from 0 to 4');
   if(b.type==='model')model(b.model,blockPath+'.model');
   else if(b.model?.mode==='partition')need(false,'סרט שברים דורש בלוק המחשה',blockPath+'.model','partition_requires_model_block');
   if(b.type==='equation'){
    try{mathFormula(b.text);}
    catch(error){need(false,'נוסחת שקף לא תקינה',blockPath+'.text','slide_formula',mathReason(error));}
   }
   if(b.type==='source'){need(id(b.sourceId)&&Object.hasOwn(options.sourceAnswers??{},b.sourceId),'מקור שקף לא מאומת',blockPath+'.sourceId','unverified_slide_source');sourceIds.add(b.sourceId);}
  }
  const n=s.presenterNotes,notesPath=path+'.presenterNotes',notesMessage='חסרות הערות מורה מלאות';
  need(object(n),notesMessage,notesPath,'presenter_notes','Expected a notes object');
  if(object(n)){
   for(const k of ['explanation','ask','expectedAnswer','ifStuck','misconception','transition'])textCheck(need,n[k],900,notesPath+'.'+k,'presenter_notes',notesMessage);
   need(finite(n.minutes)&&n.minutes>0&&n.minutes<=20,notesMessage,notesPath+'.minutes','presenter_notes','Expected more than 0 and at most 20 minutes');
   need(Array.isArray(n.sources)&&n.sources.every(id),notesMessage,notesPath+'.sources','presenter_notes','Expected an array of source IDs');
  }
 }
 need(new Set(slides.filter(object).map(s=>s.layout)).size>=4,'המצגת דורשת פריסות מגוונות','slides','slide_layout_variety');
 // Authoring only (callers pass durationMin): stored and approved lessons keep rendering and delivering as before.
 if(options.durationMin!==undefined&&[45,90,135].includes(p.durationMin)&&slides.every(s=>object(s)&&object(s.presenterNotes)&&finite(s.presenterNotes.minutes))){
  const notesTotal=Math.round(slides.reduce((t,s)=>t+s.presenterNotes.minutes,0)*100)/100;
  need(notesTotal===p.durationMin,`זמני הערות המורה אינם שווים למשך השיעור (נדרשות ${p.durationMin} דקות, התקבלו ${notesTotal}): slides.presenterNotes.minutes`,'slides','notes_duration',`Expected presenter-note minutes to sum to ${p.durationMin}, found ${notesTotal}`);
 }
 let total=0;
 for(const [i,a] of agenda.entries()){
  const path=`agenda[${i}]`,message='סדר שיעור לא תקין';
  need(object(a),message,path,'agenda_entry','Expected an agenda entry');
  if(!object(a))continue;
  textCheck(need,a.title,140,path+'.title','agenda_entry',message);
  need(Number.isInteger(a.minutes)&&a.minutes>0,message,path+'.minutes','agenda_entry','Expected positive integer minutes');
  need(slideIds.has(a.slideId),message,path+'.slideId','agenda_entry','Expected an existing slide ID');
  if(finite(a.minutes))total+=a.minutes;
 }
 if(agenda.length&&[45,90,135].includes(p.durationMin))need(total===p.durationMin,`זמן סדר השיעור אינו שווה למשך השיעור (נדרשות ${p.durationMin} דקות, התקבלו ${total}): lesson.agenda`,'agenda','agenda_duration',`Expected ${p.durationMin} minutes, found ${total}`);
 for(const [i,t] of tasks.entries())checkTask(t,`tasks[${i}]`);
 for(const [i,t] of homework.entries())checkTask(t,`homework[${i}]`);
 checkGames(games,need,list,checkTask);
 for(const [i,s] of slides.entries())if(object(s))need(s.taskId===null||tasks.some(t=>object(t)&&t.id===s.taskId),'שקף מפנה למשימת כיתה חסרה',`slides[${i}].taskId`,'missing_slide_task');
 for(const [i,goal] of objectives.entries()){
  if(object(goal))need([...tasks,...homework].some(t=>object(t)&&t.objectiveId===goal.id&&t.support==='independent'),`יעד ללא בדיקה עצמאית חדשה: lesson.objectives.${i}.id`,`objectives[${i}].id`,'missing_independent_task','Expected a matching independent classroom or homework task');
 }
 const solutions=list(p.sourceSolutions,20,0,'sourceSolutions');
 for(const [i,s] of solutions.entries()){
  const path=`sourceSolutions[${i}]`,verified=object(s)&&options.sourceAnswers?.[s.questionId]?.[s.part];
  const valid=object(s)&&slideIds.has(s.slideId)&&typeof s.answer==='string'&&verified===s.answer;
  need(valid,'פתרון מקור לא מאומת'+(object(s)?`: ${String(s.questionId).slice(0,80)}/${String(s.part).slice(0,40)}; expected ${verified??'unknown part'}, received ${String(s.answer).slice(0,100)}`:''),path,'unverified_source_solution','Expected a verified source part and canonical answer linked to an existing slide');
 }
 for(const [qid,parts] of Object.entries(options.sourceAnswers??{})){
  need(sourceIds.has(qid),'השאלה הרשמית חסרה','slides','missing_official_source');
  for(const part of Object.keys(parts))need(solutions.some(s=>object(s)&&s.questionId===qid&&s.part===part),`סעיף מקור ללא פתרון: ${qid}/${part}=${parts[part]}`,'sourceSolutions','missing_source_solution','A required source part has no solution');
 }
 // Prose must not quietly display commands as ordinary text; equation blocks intentionally contain bare TeX.
 let formatIssues=0;
 // Use path segments so an arbitrary output key cannot masquerade as nested fields.
 const proseMath=(value:unknown,parts:(string|number)[]):void=>{
  if(parts.length>10||formatIssues>=32)return;
  if(typeof value==='string'){
   const plain=value.replace(/\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]|\$\$[\s\S]*?\$\$/g,'');
   const bareTeX=/\\[a-zA-Z]+/.test(plain)||/(?<!\$)\$(?!\$)/.test(plain);
   if(bareTeX||/[\^{}]|(?<![A-Za-z0-9])[A-Za-z]_[A-Za-z0-9{]/.test(plain)){
    formatIssues++;
    const legacyPath=['lesson',...parts].join('.');
    const path=parts.every(part=>typeof part==='number'||/^[a-zA-Z]+$/.test(part))
     ? parts.map((part,i)=>typeof part==='number'?'['+part+']':(i?'.':'')+part).join('')
     : '$';
    const reason='Wrap math in supported TeX delimiters';
    if(bareTeX)need(false,'TeX בפרוזה דורש delimiters \\( ... \\): '+legacyPath,path,'undelimited_tex',reason);
    else need(false,'סימני מקלדת (^ _ { }) בפרוזה: יש לכתוב נוסחה בין \\( ... \\): '+legacyPath,path,'keyboard_math',reason);
   }
  }else if(Array.isArray(value))value.slice(0,80).forEach((v,i)=>proseMath(v,[...parts,i]));
  // Identifiers have their own format check; scanning them as prose would misreport an underscore as math.
  else if(object(value))for(const [key,v]of Object.entries(value).slice(0,80))if(!(value.type==='equation'&&key==='text')&&key!=='id'&&!/Id$/.test(key))proseMath(v,[...parts,key]);
 };
 proseMath(p,[]);
 controlCharacters(need,p);
 return [...new Set(errors)];
}

export function gradeDeckTask(task:DeckTask,input:unknown):boolean{
 const c=task.check;if(!c||task.grading!=='checked')return false;
 if(c.kind==='region')return Array.isArray(input)&&input.length===2&&Array.isArray(c.answer)&&c.answer.every((v,i)=>typeof input[i]==='number'&&Number.isFinite(input[i])&&Math.abs(input[i]-v)<1e-7);
 const n=numericAnswer(input);return n!==null&&typeof c.answer==='number'&&(c.kind==='choice'?Number.isInteger(n)&&n===c.answer:Math.abs(n-c.answer)<1e-7);
}

/** Public data is rebuilt, including nested models; arbitrary generated properties never cross this boundary. */
export function publicVisualLesson(p:VisualLesson){
 const model=(m:DeckModel|null):DeckModel|null=>{
  if(!m)return null;
  if(m.mode==='partition')return {mode:'partition',parts:[...m.parts],shaded:m.shaded};
  return {mode:m.mode,interactive:m.interactive,showProbability:m.showProbability,states:m.states.map(s=>({mean:s.mean,sd:s.sd,lowerZ:s.lowerZ,upperZ:s.upperZ,pointZ:s.pointZ,hideZ:s.hideZ}))};
 };
 const task=(t:DeckTask)=>({id:t.id,title:t.title,prompt:t.prompt,givens:t.givens,objectiveId:t.objectiveId,support:t.support,grading:t.grading,model:model(t.model),check:t.check?{kind:t.check.kind,options:[...t.check.options]}:null,difficulty:t.difficulty??null});
 return {version:p.version,ruleVersion:p.ruleVersion,title:p.title,subtitle:p.subtitle,durationMin:p.durationMin,homeworkMinutes:p.homeworkMinutes,objectives:p.objectives.map(o=>({id:o.id,title:o.title})),agenda:p.agenda.map(a=>({title:a.title,minutes:a.minutes,slideId:a.slideId})),slides:p.slides.map(s=>({id:s.id,title:s.title,kicker:s.kicker,prompt:s.prompt,objectiveId:s.objectiveId,layout:s.layout,taskId:s.taskId,blocks:s.blocks.map(b=>({type:b.type,text:b.text,model:model(b.model),sourceId:b.sourceId,reveal:b.reveal}))})),tasks:p.tasks.map(task),homework:p.homework.map(task),games:p.games.map(g=>({id:g.id,title:g.title,intro:g.intro,kind:g.kind,rounds:g.rounds.map(task)}))};
}

/** Game files are validated with the same task rules as a whole lesson; objectives come from the approved lesson. */
export function visualGamesProblems(games:unknown,objectives:{id:string}[]):string[]{
 const errors:string[]=[],need:Need=(v,msg)=>{if(!v)errors.push(msg);};
 const list=(v:unknown,max:number,min=1):any[]=>{if(!Array.isArray(v)||v.length<min||v.length>max){errors.push('רשימת מצגת חסרה או ארוכה מדי');return [];}return v;};
 const goals=new Set(objectives.map(o=>o.id)),taskIds=new Set<string>(),{checkTask}=taskCheckers(need,list,goals,taskIds);
 checkGames(list(games,4,1),need,list,checkTask);
 const prose=(v:unknown,d=0):void=>{if(d>10)return;if(typeof v==='string'){const plain=v.replace(/\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]|\$\$[\s\S]*?\$\$/g,'');if(/\\[a-zA-Z]+/.test(plain)||/(?<!\$)\$(?!\$)/.test(plain)||/[\^{}]|(?<![A-Za-z0-9])[A-Za-z]_[A-Za-z0-9{]/.test(plain))errors.push('נוסחה בפרוזה חייבת להיות בין \\( ... \\)');}else if(Array.isArray(v))v.slice(0,80).forEach(x=>prose(x,d+1));else if(object(v))for(const x of Object.values(v).slice(0,80))prose(x,d+1);};
 prose(games);
 controlCharacters(need,games);
 return [...new Set(errors)];
}
