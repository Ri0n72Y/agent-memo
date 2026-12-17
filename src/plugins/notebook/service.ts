import { createDeletion } from './delete.ts';
import { randomUUID } from 'node:crypto';
import type { Database } from '../../database/surreal.ts';
import type { WriteState } from '../../database/write-state.ts';
import { FileError } from '../../filesystem/types.ts';
import type { Detail, Item, Kind, Link, Revision, Save, Search, Target } from './protocol.ts';

const tables = { project:'project', requirement:'requirement', task:'task_summary' };
const keys = { project:'projectId', requirement:'requirementId', task:'taskId' };
const pageSize = 10;
type Edge = { sourceKind:Kind; sourceId:string; targetKind:Kind; targetId:string };
const fields = 'sourceKind, sourceId, targetKind, targetId';

function projection(kind:Kind) {
  const preview = kind === 'requirement' ? 'content' : 'summary';
  return keys[kind]+' AS uid, title, string::slice(('+preview+' ?? ""), 0, 180) AS preview';
}
function item(kind:Kind, row:unknown):Item {
  const r = row as { uid:string; title?:string; preview:string };
  return { kind, id:r.uid, title:r.title ?? null, summary:r.preview };
}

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

/** Dashboard notes share the process writer with TSP attachment and Task compression. */
export function createNotebook(db:Database, { serialize }:Pick<WriteState,'serialize'>) {
  async function get({kind,id}:Target):Promise<Detail> {
    const columns = kind === 'task' ? 'title, summary' :
      'title, content, createdAt, updatedAt'+(kind === 'project' ? ', summary' : '');
    const [row] = await db.rows('SELECT '+columns+' FROM type::record("'+tables[kind]+'", $uid);',{uid:id});
    if (!row) throw new FileError(404,'笔记不存在。');
    const data = row as Partial<Detail>;
    return { kind, id, title:data.title ?? null, summary:data.summary ?? null, content:data.content ?? '',
      createdAt:data.createdAt ?? '', updatedAt:data.updatedAt ?? '' };
  }

  async function search({kind,query,offset}:Search) {
    const columns = kind === 'task' ? ['title','summary'] : kind === 'project' ? ['title','summary','content'] : ['title','content'];
    const filter = columns.map(c=>'string::lowercase(('+c+' ?? "")) CONTAINS string::lowercase($term)').join(' OR ');
    const order = kind === 'task' ? 'uid ASC' : 'updatedAt DESC, uid ASC';
    const rows = await db.rows('SELECT '+projection(kind)+(kind === 'task' ? '' : ', updatedAt')+
      ' FROM '+tables[kind]+(query ? ' WHERE '+filter : '')+' ORDER BY '+order+' LIMIT 11 START $skip;',
      { term:query, skip:offset });
    return { items:rows.slice(0,pageSize).map(row=>item(kind,row)), more:rows.length>pageSize };
  }

  async function read(target:Target) {
    const record = await get(target);
    const edges = await db.rows('SELECT '+fields+' FROM notebook_link WHERE (sourceKind=$kind AND sourceId=$uid) OR (targetKind=$kind AND targetId=$uid);',
      {kind:target.kind,uid:target.id}) as Edge[];
    const links: { incoming:boolean; note:Item }[] = [];
    for (const kind of ['project','requirement','task'] as const) {
      const incoming = new Set(edges.filter(e=>e.sourceKind===kind && e.targetId===target.id && e.targetKind===target.kind).map(e=>e.sourceId));
      const ids = [...incoming,...edges.filter(e=>e.targetKind===kind && e.sourceId===target.id && e.sourceKind===target.kind).map(e=>e.targetId)];
      if (!ids.length) continue;
      const rows = await db.rows('SELECT '+projection(kind)+' FROM '+tables[kind]+' WHERE '+keys[kind]+' IN $ids;', {ids});
      for (const row of rows) {
        const note = item(kind,row);
        links.push({incoming:incoming.has(note.id),note});
      }
    }
    return {record,links};
  }

  function save(input:Save) {
    return serialize(async () => {
      const {kind,title} = input;
      const old = 'id' in input ? await get(input) : null;
      const id = old?.id ?? randomUUID();
      if (kind === 'task') {
        if (old?.title !== input.previous) throw new FileError(409,'标题已变更，请重新读取。');
        await db.query('UPDATE type::record("task_summary",$uid) SET title=$caption RETURN NONE;', {uid:id,caption:title});
        return {id};
      }
      if ('updatedAt' in input && old?.updatedAt !== input.updatedAt)
        throw new FileError(409,'笔记已变更，请核对最新内容。');
      const now = new Date(Math.max(Date.now(),old ? Date.parse(old.updatedAt)+1 : 0)).toISOString();
      const {content} = input;
      const data = { [keys[kind]]:id, title, content, createdAt:old?.createdAt ?? now, updatedAt:now,
        ...(kind==='project' ? {summary:input.summary} : {}) };
      if (old && old.title===title && old.content===content && (kind!=='project'||old.summary===input.summary)) return {id};
      const sql = (old?'UPDATE':'CREATE')+' type::record("'+tables[kind]+'",$uid) CONTENT $data RETURN NONE;';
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
      const uid = [from.kind,from.id,to.kind,to.id].join('_');
      if (!attach) {
        await db.query('DELETE type::record("notebook_link",$uid) RETURN NONE;', {uid});
        return {ok:true};
      }
      await get(from);
      await get(to);
      if (from.kind==='requirement') {
        const edges = await db.rows('SELECT '+fields+' FROM notebook_link WHERE sourceKind="requirement";') as Edge[];
        if (closesCycle(edges,from.id,to.id)) throw new FileError(409,'子需求不能形成循环引用。');
      }
      const data = { sourceKind:from.kind,sourceId:from.id,targetKind:to.kind,targetId:to.id };
      await db.query('UPSERT type::record("notebook_link",$uid) CONTENT $data RETURN NONE;', {uid,data});
      return {ok:true};
    });
  }
  /** Resolve only the project badges needed for one page of tasks. */
  async function projectsForTasks(ids:string[]) {
    if(!ids.length) return [];
    const edges=await db.rows("SELECT sourceId, targetId FROM notebook_link WHERE sourceKind='task' AND targetKind='project' AND sourceId IN $ids;",{ids}) as {sourceId:string;targetId:string}[];
    if(!edges.length) return [];
    const projects=await db.rows('SELECT projectId, title FROM project WHERE projectId IN $ids;', {ids:[...new Set(edges.map(e=>e.targetId))]}) as {projectId:string;title:string}[];
    return edges.flatMap(e=>projects.filter(p=>p.projectId===e.targetId).map(p=>({...p,taskId:e.sourceId})));
  }
  return {read,search,save,history,link,projectsForTasks,remove:createDeletion(db,serialize)};
}
export type Notebook = ReturnType<typeof createNotebook>;
