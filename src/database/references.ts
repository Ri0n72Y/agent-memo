import type { Database } from './surreal.ts';
import { FileError } from '../filesystem/types.ts';
import type { Link, Target, Detail } from '../records/protocol.ts';
const tables = { project:'project', requirement:'requirement', task:'task_summary' };

export async function readRecord(db:Database,{kind,id}:Target):Promise<Detail> {
  const columns = kind === 'task' ? 'title, summary' :
    'title, content, createdAt, updatedAt'+(kind === 'project' ? ', summary' : '');
  const [row] = await db.rows('SELECT '+columns+' FROM type::record("'+tables[kind]+'", $uid);',{uid:id});
  if (!row) throw new FileError(404,'笔记不存在。');
  const data = row as Partial<Detail>;
  return { kind, id, title:data.title ?? null, summary:data.summary ?? null, content:data.content ?? '',
    createdAt:data.createdAt ?? '', updatedAt:data.updatedAt ?? '' };
}

export async function writeReference(db:Database,{from,to,attach}:Link) {
  const uid = [from.kind,from.id,to.kind,to.id].join('_');
  if (!attach) {
    await db.query('DELETE type::record("notebook_link",$uid) RETURN NONE;', {uid});
    return {ok:true};
  }
  for (const {kind,id} of [from,to]) {
    const rows = await db.rows('SELECT id FROM type::record("'+tables[kind]+'",$uid);',{uid:id});
    if (!rows.length) throw new FileError(404,'关联对象不存在。');
  }
  const data = { sourceKind:from.kind,sourceId:from.id,targetKind:to.kind,targetId:to.id };
  await db.query('UPSERT type::record("notebook_link",$uid) CONTENT $data RETURN NONE;', {uid,data});
  return {ok:true};
}
