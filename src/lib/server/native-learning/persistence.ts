import {handle,inTransaction} from '../db.ts';
import {traceNative} from './diagnostics.ts';

/** Return only after COMMIT, including RETURNING writes on Node 22. */
export function commitNativePreparation<T>(write:()=>T):T{
 const db=handle();
 // A nested transaction can return before its owner commits or rolls back.
 if(db.isTransaction)throw Error('native_persistence_transaction');
 const previousTimeout=Number(db.prepare('PRAGMA busy_timeout').get()?.timeout??0);
 db.exec('PRAGMA busy_timeout=2000');
 try{return inTransaction(write,'immediate');}
 finally{
  try{db.exec(`PRAGMA busy_timeout=${Number.isSafeInteger(previousTimeout)&&previousTimeout>=0?previousTimeout:0}`);}
  catch(error){traceNative('persistence-timeout','failed',{secondaryError:error});}
 }
}
