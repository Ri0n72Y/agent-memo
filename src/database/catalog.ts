import type { Item, Kind, Search, Target } from '../records/protocol.ts';
import { FileError } from '../filesystem/types.ts';
import type { Database } from './surreal.ts';
import { decodeTurn, orderKey, turnFields, taskFields, batches, timeCondition, effectiveTime } from './memory.ts';
import { taskSummarySchema, projectedTaskSchema, taskRefs } from '../task-summary/protocol.ts';
import { storedRecordSchema } from '../tsp/protocol.ts';
import type { StoredTurn } from '../tsp/protocol.ts';
import { eventTime } from '../tsp/time.ts';
import { taskTimeRange } from '../task-summary/time.ts';
import type { TaskSummary } from '../task-summary/protocol.ts';
import { listTasksSchema, listTurnsSchema } from '../short-memory/protocol.ts';
import { createDayKey, dayStart, shiftDay } from '../short-memory/dates.ts';
import type { DailyPage, ListTasks, ListTurns, SortOrder } from '../short-memory/protocol.ts';
import { diarySchema } from '../short-memory/protocol.ts';

// SurrealDB 4 JSON RPC may otherwise encode a calendar date as UTC midnight.
const diaryDate = '<string> (<date> date) AS date';
const listedTask = taskSummarySchema.safeExtend({ title:storedRecordSchema.shape.summary.nullish() });
const maxBytes = 4 * 1024 * 1024;
function bounded<T>(rows: T[], limit: number) {
  const records: T[] = [];
  let bytes = 0;
  for (const row of rows.slice(0, limit)) {
    const size = Buffer.byteLength(JSON.stringify(row));
    if (records.length && bytes + size > maxBytes) break;
    records.push(row); bytes += size;
  }
  return { records, more: records.length < rows.length };
}
const originSchema = storedRecordSchema.pick({ turnId: true, timestamp: true, createdAt: true });
const taskIndexFields = 'taskId, summarized, `new`';
const taskIndexSchema = projectedTaskSchema.pick({taskId:true,summarized:true,new:true}).required();
type TaskIndex = Pick<TaskSummary,'taskId'|'summarized'|'new'>;

export function createCatalog(db: Database, revision?:()=>number) {
  /** @summary Read distinct metadata labels across all TSPs, without fetching prose. */
  async function turnFilters() {
    const rows=await db.rows('SELECT source FROM tsp WHERE source != NONE AND source != NULL GROUP BY source;');
    const source=rows.map(row=>storedRecordSchema.shape.source.parse((row as Record<string,unknown>).source))
      .filter((value):value is string=>value!==null).sort((a,b)=>a.localeCompare(b));
    return {source};
  }
  async function listTurns(input: ListTurns) {
    const parsed = listTurnsSchema.safeParse(input);
    if (!parsed.success) throw new FileError(400, 'Invalid TSP list arguments.');
    const q = parsed.data;
    const conditions: string[] = [];
    const vars: Record<string, unknown> = { count: q.limit + 1 };
    if (q.sessionId !== undefined) { conditions.push('sessionId = $sessionId'); vars.sessionId=q.sessionId; }
    if(q.source?.length) { conditions.push('source IN $source'); vars.source=q.source; }
    if (q.from || q.to) conditions.push(timeCondition(q.from,q.to));
    if (q.from) vars.from = q.from;
    if (q.to) vars.to = q.to;
    const direction=q.order==='asc'?'ASC':'DESC', op=q.order==='asc'?'>':'<';
    if (q.beforeTurnId) {
      // The cursor identifies the last record on the previous page. The same
      // time + ID tie-breaker works in either direction and across backfills.
      const cursor=(await db.rows('SELECT turnId, timestamp, createdAt FROM tsp WHERE orderKey = $key;', {key:orderKey(q.beforeTurnId)})).map(row=>originSchema.parse(row))[0];
      if (!cursor) throw new FileError(400,'TSP cursor no longer exists; reset pagination.');
      vars.cursorTime=Date.parse(eventTime(cursor)); vars.cursorKey=orderKey(cursor.turnId);
      conditions.push('(' + effectiveTime + ' ' + op + ' $cursorTime OR (' + effectiveTime + ' = $cursorTime AND orderKey ' + op + ' $cursorKey))');
    }
    const rows = await db.rows('SELECT ' + turnFields + ', ' + effectiveTime + ' AS eventTime FROM tsp' +
      (conditions.length ? ' WHERE ' + conditions.join(' AND ') : '') + ' ORDER BY eventTime ' + direction + ', orderKey ' + direction + ' LIMIT $count;', vars);
    const { records, more } = bounded(rows.map(row=>{
      const {eventTime:time,...record}=row as {eventTime:number};
      const decoded=decodeTurn(record);
      if(!Number.isSafeInteger(time) || time!==Date.parse(eventTime(decoded))) throw new Error('Invalid effective time.');
      return decoded;
    }), q.limit);
    return { records, nextBeforeTurnId: more ? records.at(-1)!.turnId : null };
  }
  async function listTasks(input: ListTasks) {
    const parsed = listTasksSchema.safeParse(input);
    if (!parsed.success) throw new FileError(400, 'Invalid Task list arguments.');
    const q = parsed.data;
    if(q.order) return tasksByTime(q.order,q.limit,q.afterTaskId);
    const rows = await db.rows('SELECT ' + taskFields + ', title FROM task_summary' +
      (q.afterTaskId ? ' WHERE taskId > $cursorAfter' : '') + ' ORDER BY taskId ASC LIMIT $count;',
      { ...(q.afterTaskId ? { cursorAfter: q.afterTaskId } : {}), count: q.limit + 1 });
    const { records, more } = bounded(rows.map(row => listedTask.parse(row)), q.limit);
    return { records: await withTimeRanges(records), nextAfterTaskId: more ? records.at(-1)!.taskId : null };
  }
  /** @summary Sort the derived Task time index before loading the selected page of summaries. */
  // Cache only the derived order, never Task prose. A writer completion
  // invalidates the snapshot, including writes whose outcome was uncertain.
  let cached: {version:number; index:Awaited<ReturnType<typeof buildTimeIndex>>} | undefined;
  async function buildTimeIndex() {
    const index: {taskId:string;timeRange:ReturnType<typeof taskTimeRange>}[]=[];
    let cursor:string|undefined;
    while(true) {
      const rows=await db.rows('SELECT ' + taskIndexFields + ' FROM task_summary' +
        (cursor?' WHERE taskId > $cursorAfter':'')+' ORDER BY taskId ASC LIMIT 20;',
        cursor?{cursorAfter:cursor}:{});
      const refs=rows.map(row=>taskIndexSchema.parse(row));
      for(const {taskId,timeRange} of await withTimeRanges(refs)) index.push({taskId,timeRange});
      if(rows.length<20) break;
      cursor=refs.at(-1)!.taskId;
    }
    return index.sort((a,b)=>(a.timeRange.end??'').localeCompare(b.timeRange.end??'') || a.taskId.localeCompare(b.taskId));
  }
  async function tasksByTime(order:SortOrder,limit:number,after?:string) {
    const version=revision?.();
    const sorted=version!==undefined && cached?.version===version ? cached.index : await buildTimeIndex();
    if(version!==undefined && revision?.()===version) cached={version,index:sorted};
    const index=order==='asc'?sorted:sorted.toReversed();
    const offset=after?index.findIndex(task=>task.taskId===after)+1:0;
    if(after && !offset) throw new FileError(400,'Task cursor no longer exists; reset pagination.');
    const page=index.slice(offset,offset+limit+1);
    if(!page.length) return {records:[],nextAfterTaskId:null};
    const rows=await db.rows('SELECT '+taskFields + ', title FROM task_summary WHERE taskId IN $ids;', {ids:page.map(t=>t.taskId)});
    const byId=new Map(rows.map(row=>{const task=listedTask.parse(row);return [task.taskId,task] as const;}));
    const {records,more}=bounded(page.map(({taskId,timeRange})=>{
      const task=byId.get(taskId);
      if(!task) throw new FileError(409,'Task list changed; reload the page.');
      return {...task,timeRange};
    }),limit);
    return {records,nextAfterTaskId:more?records.at(-1)!.taskId:null};
  }
  /** @summary Resolve source times in batches without loading any TSP prose. */
  async function withTimeRanges<T extends TaskIndex>(tasks: T[]) {
    const times = new Map<string, string>();
    for (const ids of batches([...new Set(tasks.flatMap(taskRefs))], 100)) {
      const rows = await db.rows('SELECT turnId, timestamp, createdAt FROM tsp WHERE orderKey IN $keys;', { keys: ids.map(orderKey) });
      for (const row of rows) {
        const source = originSchema.parse(row);
        times.set(source.turnId, eventTime(source));
      }
    }
    return tasks.map(task => ({ ...task, timeRange: taskTimeRange(taskRefs(task).map(id => {
      if (!times.has(id)) throw new FileError(422, 'Referenced Task source does not exist.');
      return times.get(id)!;
    })) }));
  }

  /** @summary Load date-range source metadata, without fetching compressed-day TSP prose. */
  async function rangeOrigins(from: string, to: string) {
    const origins: {turnId:string;eventTime:string}[] = [];
    let bytes = 0, cursor: string | undefined;
    while (true) {
      const rows = await db.rows('SELECT turnId, timestamp, createdAt, orderKey FROM tsp WHERE ' + timeCondition(from,to) +
        (cursor ? ' AND orderKey > $cursorAfter' : '') + ' ORDER BY orderKey ASC LIMIT 1000;',
        { from, to, ...(cursor ? { cursorAfter: cursor } : {}) });
      for (const row of rows) {
        const {orderKey: key,...fields}=row as {orderKey:string;turnId:string;timestamp:string|null;createdAt:string};
        const origin = originSchema.parse(fields);
        if(key!==orderKey(origin.turnId)) throw new Error('Invalid persisted Turn ordering.');
        bytes += Buffer.byteLength(JSON.stringify(origin));
        if (bytes > maxBytes) throw new FileError(413, 'Date-range source index exceeds 4 MiB; read fewer days.');
        origins.push({turnId:origin.turnId,eventTime:eventTime(origin)});
      }
      if (rows.length < 1000) break;
      cursor = orderKey(origins.at(-1)!.turnId);
    }
    return origins;
  }

  /** @summary Fetch original prose only for sources selected by the daily read. */
  async function turnsByIds(turnIds: string[]) {
    const records: StoredTurn[] = [];
    let bytes = 0;
    for (const ids of batches(turnIds, 20)) {
      const rows = await db.rows('SELECT ' + turnFields + ' FROM tsp WHERE orderKey IN $keys;', {keys:ids.map(orderKey)});
      for (const row of rows) {
        const turn = decodeTurn(row);
        bytes += Buffer.byteLength(JSON.stringify(turn));
        if (bytes > maxBytes) throw new FileError(413, 'Raw TSP data exceeds 4 MiB; read fewer days or use the Console TSP list.');
        records.push(turn);
      }
    }
    return records.sort((a,b)=>eventTime(a).localeCompare(eventTime(b)) || orderKey(a.turnId).localeCompare(orderKey(b.turnId)));
  }

  /** @summary Fetch the selected existing diaries in bounded batches. */
  async function diariesForDates(dates: string[]) {
    const diaries = [];
    let bytes = 0;
    for (const group of batches(dates, 20)) {
      const rows = await db.rows('SELECT ' + diaryDate + ', summary FROM diary WHERE date IN $dates;', {dates:group});
      for (const row of rows) {
        const diary = diarySchema.parse(row);
        bytes += Buffer.byteLength(JSON.stringify(diary));
        if (bytes > maxBytes) throw new FileError(413, 'Diary data exceeds 4 MiB; read fewer days.');
        diaries.push(diary);
      }
    }
    return diaries;
  }

  /** @summary Resolve matching Tasks once for the selected range, retaining their source IDs for day mapping. */
  async function matchingTasks(turnIds: string[]) {
    const tasks = new Map<string, TaskIndex>();
    for (const ids of batches(turnIds, 100)) {
      const rows = await db.rows('SELECT ' + taskIndexFields + ' FROM task_summary WHERE summarized CONTAINSANY $ids OR `new` CONTAINSANY $ids;', { ids });
      for (const row of rows) {
        const task = taskIndexSchema.parse(row);
        tasks.set(task.taskId, task);
      }
    }
    return [...tasks.values()];
  }
  async function membershipsForTurns(ids:string[]){
    return (await matchingTasks(ids)).map(task=>({taskId:task.taskId,turnIds:taskRefs(task)}));
  }
  async function tasksForTurns(ids:string[]){
    return (await withTimeRanges(await matchingTasks(ids))).map(task => ({
      taskId:task.taskId,timeRange:task.timeRange,turnIds:taskRefs(task),
    })).sort((a,b)=>a.taskId.localeCompare(b.taskId));
  }
  /** Select dates before fetching prose. Gaps never consume a page slot. */
  async function populatedDays({from,to,after,order,raw}:DailyPage, zone:string) {
    const dateOf=createDayKey(zone);
    const pageSize=5;
    const descending=order==='desc';
    const start=after && !descending && (!from || after>=from) ? shiftDay(after,1) : from;
    const end=after && descending && (!to || after<=to) ? shiftDay(after,-1) : to;
    let lower=start && dayStart(start,zone);
    let upper=end && dayStart(shiftDay(end,1),zone);
    const dates=new Set<string>();
    // Bound timestamp transfer even for long histories. A full batch can
    // skip the rest of its final day because only distinct dates matter.
    while(dates.size<=pageSize){
      const where=timeCondition(lower,upper);
      const times=await db.rows('SELECT '+effectiveTime+' AS instant FROM tsp'+(where?' WHERE '+where:'')+
        ' ORDER BY instant '+(descending?'DESC':'ASC')+' LIMIT 128;',
        {...(lower && {from:lower}),...(upper && {to:upper})}) as {instant:number}[];
      for(const t of times) dates.add(dateOf(t.instant));
      if(times.length<128) break;
      const last=dateOf(times.at(-1)!.instant);
      if(descending) upper=dayStart(last,zone);
      else lower=dayStart(shiftDay(last,1),zone);
    }
    if(!raw){
      const diaries=await db.rows('SELECT '+diaryDate+' FROM diary WHERE date >= $start AND date <= $end ORDER BY date '+
        (descending?'DESC':'ASC')+' LIMIT '+(pageSize+1)+';', {start:start??'0001-01-01',end:end??'9999-12-30'}) as {date:string}[];
      for(const d of diaries) dates.add(d.date);
    }
    const keys=[...dates].sort();
    if(descending) keys.reverse();
    const page=keys.slice(0,pageSize);
    return { page, next: keys.length>pageSize ? page.at(-1) : undefined };
  }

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
    return links;
  }
  /** Resolve only the project badges needed for one page of tasks. */
  async function projectsForTasks(ids:string[]) {
    if(!ids.length) return [];
    const edges=await db.rows("SELECT sourceId, targetId FROM notebook_link WHERE sourceKind='task' AND targetKind='project' AND sourceId IN $ids;",{ids}) as {sourceId:string;targetId:string}[];
    if(!edges.length) return [];
    const projects=await db.rows('SELECT projectId, title FROM project WHERE projectId IN $ids;', {ids:[...new Set(edges.map(e=>e.targetId))]}) as {projectId:string;title:string}[];
    return edges.flatMap(e=>projects.filter(p=>p.projectId===e.targetId).map(p=>({...p,taskId:e.sourceId})));
  }
  return { search, links:read, projectsForTasks, populatedDays, turnFilters, listTurns, listTasks, rangeOrigins, turnsByIds, diariesForDates, membershipsForTurns, tasksForTurns };
}
export type Catalog = ReturnType<typeof createCatalog>;
