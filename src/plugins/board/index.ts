import type {Context} from '@deepseek-ai/cordis';
import type {} from '../../runtime/contracts.ts';
import {batches,orderKey} from '../../database/memory.ts';
import {FileError} from '../../filesystem/types.ts';
import {dayKey,dayStart,shiftDay} from '../../short-memory/dates.ts';
import type {Activity,Board,Card,Change,Group,BoardRead,Query} from './protocol.ts';

export const name='amadeus-board';
export const inject=['amadeusConfig','amadeusDatabase','amadeusCatalog','amadeusWriter'];
const tables={task:'task_summary',requirement:'requirement'};
type Entry={card?:Card;project?:string;turn?:string};
function preview(text:string){
  if(text.length<=320)return text;
  let count=0;
  let end=0;
  for(const point of text){
    if(++count>320)return text.slice(0,end)+'…';
    if(count<320)end+=point.length;
  }
  return text;
}

export function createBoard(ctx:Context){
  const {amadeusDatabase:db,amadeusWriter:writer,amadeusCatalog:catalog}=ctx;
  const zone=ctx.amadeusConfig.memoryTimeZone;

  function change({kind,id,status}:Change){
    return writer.serialize(async()=>{
      const rows=await db.rows('UPDATE type::record("'+tables[kind]+'",$uid) SET status=$state RETURN id;',{uid:id,state:status});
      if(!rows.length) throw new FileError(404,'工作记录不存在');
      return {ok:true};
    });
  }

  async function query(q:BoardRead):Promise<Board>{
    const version=writer.revision();
    const result=await collect(q);
    // Re-read once if a mutation completed between membership and card reads.
    return version===writer.revision()?result:collect(q);
  }

  async function collect(input:BoardRead):Promise<Board>{
    const pool='pool' in input;
    const q:Query=pool?{}:input;
    const activity=!pool&&(!!q.from||!q.status);
    const unscheduled='(status IS NONE OR status IS NULL)';
    const end=q.to??dayKey(Date.now(),zone);
    const origins=activity?await catalog.rangeOrigins(dayStart(q.from??shiftDay(end,-6),zone),dayStart(shiftDay(end,1),zone)):[];
    origins.sort((a,b)=>Date.parse(b.eventTime)-Date.parse(a.eventTime)||orderKey(b.turnId).localeCompare(orderKey(a.turnId)));
    const times=new Map(origins.map((o,i)=>[o.turnId,i]));
    const latest=new Map<string,string>(), attached=new Set<string>();
    if(activity){
      for(const t of await catalog.membershipsForTurns([...times.keys()])){
        let rank=Infinity;
        for(const id of t.turnIds){
          attached.add(id);
          rank=Math.min(rank,times.get(id)??Infinity);
        }
        if(rank!==Infinity) latest.set(t.taskId,origins[rank]!.turnId);
      }
    }
    const conditions:string[]=[];
    if(activity)conditions.push('taskId IN $active');
    if(pool)conditions.push(unscheduled);
    if(q.status)conditions.push('status IN $states');
    const vars={active:[...latest.keys()],states:q.status??[]};
    type Row={taskId:string;firstTurn?:string;title?:string;status?:Change['status']};
    const tasks=await db.rows('SELECT taskId,title,status,`new`[0] AS firstTurn FROM task_summary WHERE '+conditions.join(' AND ')+';',vars) as Row[];
    // Resolve requirement membership through existing tasks, even if their own status differs.
    const edges=await db.rows("SELECT sourceId,targetKind,targetId FROM notebook_link WHERE sourceKind='task'"+
      (activity?' AND sourceId IN $active':'')+';',vars) as {sourceId:string;targetKind:string;targetId:string}[];
    const projects=new Map<string,Set<string>>();
    function connect(id:string,p:string){
      if(!projects.has(id))projects.set(id,new Set());
      projects.get(id)!.add(p);
    }
    for(const e of edges)if(e.targetKind==='project')connect(e.sourceId,e.targetId);
    const rank=(id?:string)=>times.get(id??'')??Infinity;
    const requirementTurns=new Map<string,Map<string,string>>();
    for(const e of edges)if(e.targetKind==='requirement'){
      const turn=latest.get(e.sourceId);
      const byProject=requirementTurns.get(e.targetId)??new Map<string,string>();
      for(const project of projects.get(e.sourceId)??['']){
        if(project)connect(e.targetId,project);
        if(turn && rank(turn)<rank(byProject.get(project)))byProject.set(project,turn);
      }
      requirementTurns.set(e.targetId,byProject);
    }
    const cards:Card[]=tasks.map(t=>({kind:'task',id:t.taskId,title:t.title??null,status:t.status??null,currentSummary:null}));
    if(pool||q.status){
      const rows=await db.rows('SELECT requirementId,title,status FROM requirement WHERE '+(pool?unscheduled:'status IN $states')+
        (activity?' AND requirementId IN $linked':'')+';',{states:q.status??[],linked:[...requirementTurns.keys()]}) as {requirementId:string;title:string;status:Change['status']}[];
      for(const r of rows)cards.push({kind:'requirement',id:r.requirementId,status:r.status??null,title:r.title,currentSummary:null});
    }
    // Group all matching cards, including one appearance per linked project.
    const entries:Entry[]=[];
    for(const card of cards){
      for(const project of projects.get(card.id)??['']){
        if(q.projectId&&q.projectId!==project)continue;
        const turn=card.kind==='task'?latest.get(card.id):requirementTurns.get(card.id)?.get(project);
        entries.push({card,project,turn});
      }
    }
    if(!q.status&&!q.projectId)for(const turn of times.keys())if(!attached.has(turn))entries.push({turn});
    entries.sort((a,b)=>rank(a.turn)-rank(b.turn)||(a.card?.id??'').localeCompare(b.card?.id??'')||
      (a.project??'').localeCompare(b.project??''));
    // A first source identifies an untitled, uncompressed task. It is not date-scoped activity.
    const sources=new Map<string,string>();
    if(!activity)for(const t of tasks)if(!t.title&&t.firstTurn)sources.set(t.taskId,t.firstTurn);
    return aggregate(entries,sources);
  }

  async function aggregate(entries:Entry[],sources:Map<string,string>):Promise<Board>{
    const taskIds=new Set(entries.flatMap(e=>e.card?.kind==='task'?[e.card.id]:[]));
    const summaries=new Map<string,string>();
    for(const ids of batches([...taskIds],100)){
      const rows=await db.rows('SELECT taskId, summary FROM task_summary WHERE taskId IN $ids;',
        {ids}) as {taskId:string;summary:string|null}[];
      for(const row of rows)if(row.summary)summaries.set(row.taskId,preview(row.summary));
    }
    const ids=new Set(entries.flatMap(e=>e.project?[e.project]:[]));
    const groups=new Map<string,Group>();
    for(const batch of batches([...ids],100)){
      const rows=await db.rows('SELECT projectId,title,summary FROM project WHERE projectId IN $ids;',{ids:batch}) as {projectId:string;title:string;summary:string}[];
      for(const r of rows)groups.set(r.projectId,{id:r.projectId,title:r.title,summary:preview(r.summary),items:[]});
    }
    const turns=new Map<string,Activity>();
    const turnIds=new Set(entries.flatMap(e=>e.turn?[e.turn]:[]));
    for(const id of taskIds){
      const turn=sources.get(id);
      if(turn&&!summaries.has(id))turnIds.add(turn);
    }
    for(const batch of batches([...turnIds],100)){
      for(const {turnId,summary} of await catalog.turnsByIds(batch)){
        turns.set(turnId,{turnId,summary:preview(summary)});
      }
    }
    const result:Board={projects:[],independent:[],unassigned:[]};
    for(const {card,turn,project} of entries){
      const item=turn?turns.get(turn):undefined;
      if(!card){if(item)result.independent.push(item);continue}
      const visible={...card,...(item?{latest:item}:{})};
      if(card.kind==='task'){
        visible.currentSummary=summaries.get(card.id)??null;
        const source=sources.get(card.id);
        if(source&&!visible.currentSummary)visible.sourcePreview=turns.get(source)?.summary;
      }
      if(!project){result.unassigned.push(visible);continue}
      const group=groups.get(project);
      if(!group)continue;
      if(!group.items.length)result.projects.push(group);
      group.items.push(visible);
    }
    return result;
  }
  return {query,change};
}
export function apply(ctx:Context){ctx.provide('amadeusBoard',createBoard(ctx))}
