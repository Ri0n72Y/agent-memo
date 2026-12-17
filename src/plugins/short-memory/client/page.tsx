import { DeleteNote } from '../../../admin/ui/delete.tsx';
import { cardAction } from '../../../admin/ui/components.tsx';
import { DateRangeField } from '../../../admin/ui/date-range.tsx';
import { useCallback, useState } from 'react';
import { useSearchParams } from 'react-router';
import { post, useRead } from '../../../admin/ui/api.ts';

import { Badge, Button, Card, CardContent, Empty, Field, FieldGroup, FieldLabel, Input, Select } from '../../../admin/ui/components.tsx';
import { TurnCard } from '../../../admin/ui/records.tsx';

import type { OpenRecord } from '../../../admin/ui/records.tsx';
import type { DailyPage, SortOrder } from '../../../short-memory/protocol.ts';
import { readOrder, TimeOrder, ReadResult } from '../../../admin/ui/pages/shared.tsx';
import type { PageProps } from '../../../admin/ui/pages/shared.tsx';

/** @summary Read daily memory; date, range and raw mode are URL filters. */
export default function ShortPage({ store,onOpen,refresh }: PageProps) {
  const [params,setParams] = useSearchParams();
  const date = params.get('date') ?? '', end = params.get('end') ?? '';
  const raw = params.get('raw') === 'true';
  const order=readOrder(params.get('order'));
  function filter(key:string, value:string,until?:string) {
    const next = new URLSearchParams(params);
    if(value) next.set(key,value); else next.delete(key);
    if(key==='date') { if(until) next.set('end',until); else next.delete('end'); }
    setParams(next);
  }
  return <ShortPageView store={store} date={date} end={end} raw={raw} order={order} refresh={refresh} onFilter={filter} onOpen={onOpen}/>;
}

/** @summary Show daily diary/raw views and stable links to their sources. */
function ShortPageView({store,date,end,raw,order,refresh,onFilter,onOpen}: {
  store:PageProps['store'];date:string;end:string;raw:boolean;order:SortOrder;
  refresh:number;
  onFilter:(key:string,value:string,until?:string)=>void;onOpen:OpenRecord;
}) {
  return <div className="stack">
    <Card><CardContent><FieldGroup className="filter-fields">
      <Field className="range-field"><FieldLabel>日期范围</FieldLabel>
        <DateRangeField from={date} to={end} placeholder="全部日期" onApply={(a,b)=>onFilter('date',a,b)}/></Field>
      <Field><FieldLabel htmlFor="short-raw">记忆来源</FieldLabel>
        <Select id="short-raw" value={raw ? 'true' : ''} onChange={e=>onFilter('raw',e.target.value)}><option value="">日记优先</option><option value="true">原始 TSP</option></Select></Field>
    </FieldGroup></CardContent></Card>
    <div className="list-toolbar"><TimeOrder order={order} onChange={value=>onFilter('order',value)}/></div>
    <Days key={JSON.stringify([date,end,raw,order,refresh])} from={date||undefined} to={end||date||undefined} raw={raw} order={order} store={store} onOpen={onOpen}/>
  </div>;
}

function Days({store,onOpen,from,to,order,raw,after}:DailyPage & Pick<PageProps,'store'|'onOpen'>){
  const [more,setMore]=useState(false);
  const load=useCallback((signal:AbortSignal)=>post('/memory/days',{from,to,order,raw,after},signal),[from,to,order,raw,after]);
  const state=useRead(load);
  return <ReadResult state={state}>{data => <>
      {!after && !data.days.length && <Empty>没有记忆。</Empty>}
      {data.days.map(day=>{
        const records=order==='desc'?[...day.records].reverse():day.records;
        const tasks=[...day.tasks].sort((a,b)=>(order==='asc'?1:-1)*((a.timeRange.end??'').localeCompare(b.timeRange.end??'')||a.taskId.localeCompare(b.taskId)));
        return <details key={day.date} open className="daily-section">
        <summary>{day.date} <Badge>{day.kind==='diary'?'日记':'原始经历'}</Badge></summary><div className="stack">
        {day.needsDiary && <p className="muted">待生成日记</p>}
        {day.kind==='diary' ? <Card><CardContent><pre>{day.summary}</pre><DeleteNote key={day.date} kind="diary" id={day.date} store={store}/></CardContent></Card> :
          records.length ? records.map(record=><TurnCard key={record.turnId} record={record} onOpen={onOpen} timeZone={data.timezone}/>) :
          <Empty>当天没有经历。</Empty>}
        {tasks.length>0 && <div className="related-tasks"><h3>关联任务</h3>{tasks.map(task=>{
          const projects=data.projects.filter(p=>p.taskId===task.taskId).map(p=>p.title).join("、");
          return <div className="reference-row" key={task.taskId} {...cardAction(()=>onOpen({type:'task',id:task.taskId}))}><span>{[projects,task.title].filter(Boolean).join(" - ")||"未命名任务"}</span></div>})}</div>}
      </div></details>})}
      {data.next && (more
        ? <Days after={data.next} {...{store,onOpen,from,to,order,raw}}/>
        : <Button variant="outline" onClick={()=>setMore(true)}>加载更多</Button>)}
    </>}</ReadResult>;
}
