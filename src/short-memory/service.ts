import type { DailyPage } from './protocol.ts';
import { FileError } from '../filesystem/types.ts';
import type { Database } from '../database/surreal.ts';
import type { Catalog } from '../database/catalog.ts';
import { debug } from '../debug.ts';
import type { DebugLog } from '../debug.ts';
import { eventTime } from '../tsp/time.ts';
import { getShortMemorySchema, diarySchema } from './protocol.ts';
import type { GetShortMemory, Diary } from './protocol.ts';
import { createDayKey, dayStart, shiftDay, selectedDays } from './dates.ts';
import { renderShortMemory } from './render.ts';
import type { DayMemory } from './render.ts';

type Serialize = <T>(work: () => Promise<T>) => Promise<T>;
const maxBytes = 4 * 1024 * 1024;

export function createShortMemory(db: Database, catalog: Catalog, serialize: Serialize, zone = 'Asia/Shanghai', log:DebugLog=debug) {
  const dateOf = createDayKey(zone);
  async function get(input: GetShortMemory) {
    const parsed = getShortMemorySchema.safeParse(input);
    if (!parsed.success) throw new FileError(400, 'Invalid Short Memory read arguments.');
    const query = parsed.data, today = dateOf(Date.now()), selected = selectedDays(query, today);
    return readDays(selected,today,query.format);
  }

  async function readDays(selected:ReturnType<typeof selectedDays>,today:string,format?:string) {
    // Read-only recovery does not hold the global mutation queue. Results are a
    // live view: concurrent source edits may be reflected by the next read.
    const diaries = new Map((await catalog.diariesForDates(selected.filter(d=>!d.raw).map(d=>d.date))).map(d=>[d.date,d]));
    const origins = await catalog.rangeOrigins(dayStart(selected[0].date,zone),dayStart(shiftDay(selected.at(-1)!.date,1),zone));
    const sourceDays = new Map(origins.map(o=>[o.turnId,dateOf(Date.parse(o.eventTime))]));
    const rawDates = new Set(selected.filter(d=>d.raw || !diaries.has(d.date)).map(d=>d.date));
    const records = await catalog.turnsByIds(origins.filter(o=>rawDates.has(sourceDays.get(o.turnId)!)).map(o=>o.turnId));
    const days: DayMemory[] = selected.map(({date})=>{
      const diary=diaries.get(date);
      return {date,kind:diary?'diary':'raw',summary:diary?.summary ?? null,records:[],tasks:[],needsDiary:false};
    });
    const byDay = new Map(days.map(day=>[day.date,day]));
    for(const record of records) {
      const day=byDay.get(dateOf(Date.parse(eventTime(record))));
      if(day?.kind==='raw') day.records.push(record);
    }
    for(const task of await catalog.tasksForTurns(origins.map(o=>o.turnId))) {
      const dates=new Set(task.turnIds.map(id=>sourceDays.get(id)).filter((d):d is string=>d!==undefined));
      for(const date of dates) byDay.get(date)?.tasks.push({taskId:task.taskId,timeRange:task.timeRange});
    }
    for(const {date,raw} of selected) {
      const day=byDay.get(date)!;
      day.needsDiary=day.kind==='raw' && date<today && day.records.length>0 && !raw;
    }
    const result = format==='json'
      ? {format:'json' as const,timezone:zone,days}
      : {format:'markdown' as const,timezone:zone,
          days:days.map(({date,kind,needsDiary})=>({date,kind,needsDiary})),
          document:renderShortMemory(days)};
    if (Buffer.byteLength(JSON.stringify(result)) > maxBytes)
      throw new FileError(413, 'Short Memory exceeds 4 MiB; read fewer days or use the Console TSP list.');
    return result;
  }
  async function setDiary(input: Diary) {
    const parsed = diarySchema.safeParse(input);
    if (!parsed.success) throw new FileError(400, 'Invalid Diary arguments.');
    const diary = parsed.data;
    if (Buffer.byteLength(JSON.stringify(diary)) > 1024 * 1024)
      throw new FileError(413, 'Diary exceeds 1 MiB.');
    return serialize(async () => {
      await db.query('UPSERT type::record("diary", $day) CONTENT $data RETURN NONE;', { day: diary.date, data: diary });
      log('diary.write.complete', { date: diary.date });
      return { ok: true as const, date: diary.date };
    });
  }
  async function listDays(input:DailyPage) {
    const today=dateOf(Date.now());
    const {raw,from,to,after}=input;
    const todayOnly=!from && !to && !after;
    const {page,next}=todayOnly
      ? {page:[today],next:undefined}
      : await catalog.populatedDays(input,zone);
    const days:DayMemory[]=[];
    for(const date of page){
      const result=await readDays([{date,raw}],today,'json');
      if(result.format==='json') days.push(...result.days.filter(d=>todayOnly||d.kind==='diary'||d.records.length));
    }
    const ids=[...new Set(days.flatMap(d=>d.tasks.map(t=>t.taskId)))];
    const titles=ids.length ? await db.rows('SELECT taskId,title FROM task_summary WHERE taskId IN $ids;', {ids}) as {taskId:string;title?:string}[] : [];
    const byId=new Map(titles.map(t=>[t.taskId,t.title]));
    return {timezone:zone,next,days:days.map(d=>({...d,
      tasks:d.tasks.map(t=>({...t,title:byId.get(t.taskId)??null}))}))};
  }
  async function summaries(input:GetShortMemory){
    const dates=selectedDays(input,dateOf(Date.now())).map(d=>d.date);
    const index=new Map((await catalog.diariesForDates(dates)).map(d=>[d.date,d.summary]));
    return dates.map(date=>({date,summary:index.get(date)??null}));
  }
  return { get, setDiary, listDays, summaries };
}
export type ShortMemoryService = ReturnType<typeof createShortMemory>;
