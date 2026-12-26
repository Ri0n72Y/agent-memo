import { randomUUID } from 'node:crypto';
import type { Database } from './surreal.ts';
import type { WriteState } from './write-state.ts';
import { FileError } from '../filesystem/types.ts';
import { readRecord, writeReference } from './references.ts';
import type { Save, Link, Revision, Kind } from '../records/protocol.ts';
const pageSize = 10;
type Edge = { sourceKind:Kind; sourceId:string; targetKind:Kind; targetId:string };
const fields = 'sourceKind, sourceId, targetKind, targetId';
/** Follow only existing sub-requirement edges. A shared descendant is legal. */
export function closesCycle(edges:Edge[], parent:string, child:string) {
  const children = new Map<string,string[]>();
  for (const edge of edges) {
    const group = children.get(edge.sourceId) ?? [];
    group.push(edge.targetId);
    children.set(edge.sourceId,group);
  }
  const pending = new Set([child]);
  for (const id of pending) {
    if (id === parent) return true;
    for (const next of children.get(id) ?? []) pending.add(next);
  }
  return false;
}
export function createRequirements(db:Database, { serialize }:Pick<WriteState,'serialize'>) {
  function save(input:Extract<Save,{kind:'requirement'}>) {
    return serialize(async () => {
      const {title} = input;
      const old = 'id' in input ? await readRecord(db,input) : null;
      const id = old?.id ?? randomUUID();
      if ('updatedAt' in input && old?.updatedAt !== input.updatedAt)
        throw new FileError(409,'笔记已变更，请核对最新内容。');
      const now = new Date(Math.max(Date.now(),old ? Date.parse(old.updatedAt)+1 : 0)).toISOString();
      const {content} = input;
      const data = { requirementId:id, title, content, createdAt:old?.createdAt ?? now, updatedAt:now };
      if (old && old.title===title && old.content===content) return {id};
      const sql = (old?'UPDATE':'CREATE')+' type::record("requirement",$uid) CONTENT $data RETURN NONE;';
      if (old && 'reason' in input) {
        const snapshot = { requirementId:id, title:old.title, content:old.content, reason:input.reason, revisedAt:now };
        await db.query('BEGIN TRANSACTION; CREATE requirement_revision CONTENT $snapshot RETURN NONE; '+sql+' COMMIT TRANSACTION;', {snapshot,uid:id,data});
      } else await db.query(sql,{uid:id,data});
      return {id};
    });
  }
  async function history({id,offset}:{id:string;offset:number}) {
    const rows = await db.rows('SELECT title, content, reason, revisedAt FROM requirement_revision WHERE requirementId=$uid ORDER BY revisedAt DESC LIMIT 11 START $skip;', {uid:id,skip:offset});
    return {items:rows.slice(0,pageSize) as Revision[],more:rows.length>pageSize};
  }

  function link({from,to,attach}:Link) {
    return serialize(async () => {
      if(from.kind!=='requirement'||to.kind!=='requirement') throw new FileError(400,'无效的子需求。');
      if(attach) {
        const edges = await db.rows('SELECT '+fields+' FROM notebook_link WHERE sourceKind="requirement";') as Edge[];
        if (closesCycle(edges,from.id,to.id)) throw new FileError(409,'子需求不能形成循环引用。');
      }
      return writeReference(db,{from,to,attach});
    });
  }
  return {save,history,link};
}
