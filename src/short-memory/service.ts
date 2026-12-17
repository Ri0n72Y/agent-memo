import type { DailyPage } from './protocol.ts';
import { effectiveTime, timeCondition } from '../database/memory.ts';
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
      throw new FileError(413, 'Short Memory exceeds 4 MiB; read fewer days or page through get_tsp.');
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
  /** Select dates before fetching prose. Gaps never consume a page slot. */
  async function listDays({from,to,after,order,raw}:DailyPage) {
    const descending=order==='desc';
    const start=after && !descending && (!from || after>=from) ? shiftDay(after,1) : from;
    const end=after && descending && (!to || after<=to) ? shiftDay(after,-1) : to;
    let lower=start && dayStart(start,zone);
    let upper=end && dayStart(shiftDay(end,1),zone);
    const dates=new Set<string>();
    // Bound timestamp transfer even for long histories. A full batch can
    // skip the rest of its final day because only distinct dates matter.
    while(dates.size<6){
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
      const diaries=await db.rows('SELECT date FROM diary WHERE date >= $start AND date <= $end ORDER BY date '+
        (descending?'DESC':'ASC')+' LIMIT 6;', {start:start??'0001-01-01',end:end??'9999-12-30'}) as {date:string}[];
      for(const d of diaries) dates.add(d.date);
    }
    const keys=[...dates].sort();
    if(descending) keys.reverse();
    const page=keys.slice(0,5);
    const days:DayMemory[]=[];
    const today=dateOf(Date.now());
    for(const date of page){
      const result=await readDays([{date,raw}],today,'json');
      if(result.format==='json') days.push(...result.days.filter(d=>d.kind==='diary'||d.records.length));
    }
    const ids=[...new Set(days.flatMap(d=>d.tasks.map(t=>t.taskId)))];
    const titles=ids.length ? await db.rows('SELECT taskId,title FROM task_summary WHERE taskId IN $ids;', {ids}) as {taskId:string;title?:string}[] : [];
    const byId=new Map(titles.map(t=>[t.taskId,t.title]));
    return {timezone:zone,next:keys.length>5?page.at(-1):undefined,days:days.map(d=>({...d,
      tasks:d.tasks.map(t=>({...t,title:byId.get(t.taskId)??null}))}))};
  }
  return { get, setDiary, listDays };
}
export type ShortMemoryService = ReturnType<typeof createShortMemory>;
