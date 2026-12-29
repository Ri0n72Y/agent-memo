import type { Context } from '@deepseek-ai/cordis';
import type { Save, Link, Target } from './protocol.ts';
import { createDeletion } from '../database/delete.ts';
import { readRecord } from '../database/references.ts';

/** Map the existing client protocol to domain operations. */
export function recordHandlers(ctx:Context) {
  const {amadeusCatalog:catalog,amadeusTasks:tasks,amadeusProjects:projects,
    amadeusRequirements:requirements,amadeusDatabase:db}=ctx;
  return {
    board:ctx.amadeusBoard,
    search:catalog.search,
    history:requirements.history,
    async read(target:Target) {
      const record=await readRecord(db,target);
      return {record,links:await catalog.links(target)};
    },
    save(input:Save) {
      switch(input.kind) {
        case 'task': return tasks.rename(input);
        case 'requirement': return requirements.save(input);
        case 'project': return projects.save(input);
      }
    },
    link:(input:Link)=>input.from.kind==='task'?tasks.link(input):requirements.link(input),
    remove:createDeletion(db,ctx.amadeusWriter.serialize),
  };
}
export type RecordHandlers=ReturnType<typeof recordHandlers>;
