import { createHmac, randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { Database } from './surreal.ts';
import type { WriteState } from './write-state.ts';
import { planTurnDeletion } from './tsp.ts';
import { turnIdSchema } from '../tsp/protocol.ts';
import { FileError } from '../filesystem/types.ts';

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
    const links=kind==='tsp'||kind==='diary'?[]:await db.rows(
      'SELECT sourceKind,sourceId,targetKind,targetId FROM notebook_link WHERE '+edgeWhere+';',vars);
    if(links.length) changes.push('DELETE notebook_link WHERE '+edgeWhere+' RETURN NONE;');
    const revisions=kind==='requirement'?await db.rows(
      'SELECT revisedAt FROM requirement_revision WHERE requirementId=$uid;',vars):[];
    if(revisions.length) changes.push('DELETE requirement_revision WHERE requirementId=$uid RETURN NONE;');
    const {refs,affected}=kind==='tsp'
      ? await planTurnDeletion(db,uid,record,vars,changes)
      : {refs:[],affected:[]};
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
