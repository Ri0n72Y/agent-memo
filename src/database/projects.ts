import { randomUUID } from 'node:crypto';
import type { Database } from './surreal.ts';
import type { WriteState } from './write-state.ts';
import { FileError } from '../filesystem/types.ts';
import { readRecord } from './references.ts';
import type { Save } from '../records/protocol.ts';
export function createProjects(db:Database, { serialize }:Pick<WriteState,'serialize'>) {
  function save(input:Extract<Save,{kind:'project'}>) {
    return serialize(async () => {
      const {title} = input;
      const old = 'id' in input ? await readRecord(db,input) : null;
      const id = old?.id ?? randomUUID();
      if ('updatedAt' in input && old?.updatedAt !== input.updatedAt)
        throw new FileError(409,'笔记已变更，请核对最新内容。');
      const now = new Date(Math.max(Date.now(),old ? Date.parse(old.updatedAt)+1 : 0)).toISOString();
      const {content} = input;
      const data = { projectId:id, title, content, createdAt:old?.createdAt ?? now, updatedAt:now,
        summary:input.summary };
      if (old && old.title===title && old.content===content && old.summary===input.summary) return {id};
      const sql = (old?'UPDATE':'CREATE')+' type::record("project",$uid) CONTENT $data RETURN NONE;';
      await db.query(sql,{uid:id,data});
      return {id};
    });
  }
  return {save};
}
