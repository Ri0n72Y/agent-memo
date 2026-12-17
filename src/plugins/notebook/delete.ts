import { createHmac, randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { Database } from '../../database/surreal.ts';
import type { WriteState } from '../../database/write-state.ts';
import { taskFields } from '../../database/memory.ts';
import { taskSummarySchema } from '../../task-summary/protocol.ts';
import { turnIdSchema } from '../../tsp/protocol.ts';
import { FileError } from '../../filesystem/types.ts';

const tables={tsp:'tsp',task:'task_summary',project:'project',requirement:'requirement',diary:'diary'};
export const deleteSchema=z.strictObject({
  kind:z.enum(['tsp','task','project','requirement','diary']),
  id:z.string().min(1).max(64),
  confirmation:z.string().regex(/^\d{13}\.[a-f0-9]{64}$/).optional(),
}).refine(({kind,id})=>(kind==='tsp'?turnIdSchema:kind==='diary'?z.iso.date():z.uuidv4()).safeParse(id).success);
export type DeleteRequest=z.infer<typeof deleteSchema>;
const key=randomBytes(32);
const edgeWhere='(sourceKind=$kind AND sourceId=$uid) OR (targetKind=$kind AND targetId=$uid)';

/** Prepare and recheck under the same single-writer queue as note and TSP edits.
 * Bind approval to target, content, references and expiry, without caching records. */
export function createDeletion(db:Database,serialize:WriteState['serialize']) {
  return (input:DeleteRequest)=>serialize(async()=>{
    const {kind,id,confirmation}=deleteSchema.parse(input);
    const uid=kind==='diary'||kind==='tsp'?id:id.toLowerCase();
    const vars:Record<string,unknown>={kind,uid};
    const target='type::record("'+tables[kind]+'",$uid)';
    const [record]=await db.rows('SELECT * FROM '+target+';',vars) as Record<string,unknown>[];
    if(!record) throw new FileError(404,'记录不存在或已删除。');
    const changes:string[]=[];
    const affected:{taskId:string;title:string|null;covered:boolean;blocked:boolean}[]=[];
    const links=kind==='tsp'||kind==='diary'?[]:await db.rows(
      'SELECT sourceKind,sourceId,targetKind,targetId FROM notebook_link WHERE '+edgeWhere+';',vars);
    if(links.length) changes.push('DELETE notebook_link WHERE '+edgeWhere+' RETURN NONE;');
    const revisions=kind==='requirement'?await db.rows(
      'SELECT revisedAt FROM requirement_revision WHERE requirementId=$uid;',vars):[];
    if(revisions.length) changes.push('DELETE requirement_revision WHERE requirementId=$uid RETURN NONE;');
    let refs:unknown[]=[];
    if(kind==='tsp'){
      refs=await db.rows('SELECT '+taskFields+', title FROM task_summary WHERE $uid IN summarized OR $uid IN `new` ORDER BY taskId;',vars);
      for(const [i,row] of refs.entries()){
        const {title,...fields}=row as {title?:string};
        const task=taskSummarySchema.parse(fields);
        const next={...task,summarized:task.summarized.filter(x=>x!==uid),new:task.new.filter(x=>x!==uid)};
        affected.push({taskId:task.taskId,title:title??null,covered:task.summarized.includes(uid),blocked:!taskSummarySchema.safeParse(next).success});
        vars['task'+i]=task.taskId;
        vars['refs'+i]={summarized:next.summarized,new:next.new};
        changes.push('UPDATE type::record("task_summary",$task'+i+') MERGE $refs'+i+' RETURN NONE;');
      }
      // Keep the allocation floor even when the highest turn is deleted before restart.
      if(typeof record.orderKey!=='string') throw new FileError(409,'Missing turn order key.');
      vars.floor=record.orderKey;
      changes.push('UPSERT memo_sequence:turn SET high=IF high=NONE OR high < $floor { $floor } ELSE { high } RETURN NONE;');
    }
    const label=String(record.title||record.summary||record.content||uid).slice(0,100);
    const impact={kind,id:uid,label,affected,links,revisions:revisions.length};
    const blocked=affected.some(t=>t.blocked);
    const expires=confirmation?Number(confirmation.split('.')[0]):Date.now()+300000;
    const signature=createHmac('sha256',key).update(JSON.stringify([expires,impact,record,refs,revisions])).digest('hex');
    const token=expires+'.'+signature;
    if(!confirmation) return {...impact,deleted:false,confirmation:blocked?null:token};
    if(blocked||confirmation!==token||expires<=Date.now()) throw new FileError(409,'记录或关联已变更，或确认已过期，请重新预览。');
    await db.query('BEGIN TRANSACTION; '+changes.join(' ')+' DELETE '+target+' RETURN NONE; COMMIT TRANSACTION;',vars);
    return {...impact,deleted:true,confirmation:null};
  });
}
