import { useRef, useState, useLayoutEffect } from 'react';
import Markdown from 'react-markdown';
import { Button, cardAction } from './components.tsx';
import type { ReactNode } from 'react';
import type { StoredTurn } from '../../tsp/protocol.ts';
import { eventTime } from '../../tsp/time.ts';
import type { TaskTimeRange } from '../../task-summary/time.ts';
import type { TaskSummary } from '../../task-summary/protocol.ts';
import type { MemoryRef } from '../../short-memory/protocol.ts';
import { Badge, IconButton, Card, CardContent, CardDescription, CardHeader, CardTitle } from './components.tsx';
import { displayTime, displaySpan } from './time.ts';

export type OpenRecord = (ref: MemoryRef) => void;

/** Human-readable metadata without guessing missing origin. */
export function turnOrigin(record: StoredTurn) {
  return [record.source ?? '未知来源', '第 '+record.turn+' 轮'].join(' · ');
}

export function turnTime(record:StoredTurn,timeZone?:string) {
  return displayTime(eventTime(record),timeZone);
}

/** Render one TSP; identifiers are internal navigation keys, never headings. */
export function TurnCard({ record, onOpen, preview = true, action, timeZone }: { record: StoredTurn; onOpen?: OpenRecord; preview?: boolean; action?: ReactNode; timeZone?:string }) {
  return <Card {...(onOpen?cardAction(()=>onOpen({type:'tsp',id:record.turnId})): {})}>
    <CardHeader className="record-header"><div className="record-heading"><CardTitle>{turnTime(record,timeZone)}</CardTitle><CardDescription>{turnOrigin(record)}</CardDescription></div>
      {action}
    </CardHeader>
    <CardContent><p className={preview ? 'summary preview' : 'summary'}>{record.summary}</p></CardContent>
  </Card>;
}


export function TaskCard({record,onOpen,projects,onProject}:{
  record:TaskSummary & {title?:string|null;timeRange?:TaskTimeRange};
  onOpen:OpenRecord;projects:{projectId:string;title:string}[];onProject:(id:string)=>void;
}) {
  return <NoteCard title={record.title} summary={record.summary} open={()=>onOpen({type:'task',id:record.taskId})}
    meta={<>
      <CardDescription>{displaySpan(record.timeRange)}</CardDescription>
      <div className="actions">
        <Badge>{record.summarized.length} 已摘要</Badge><Badge>{record.new.length} 待摘要</Badge>
        {projects.map(p=><Button key={p.projectId} size="sm" variant="outline" onClick={()=>onProject(p.projectId)}>{p.title}</Button>)}
      </div>
    </>}/>;
}

export function NoteCard({title,summary,open,meta,action}:{
  title?:string|null;summary?:string|null;open?:()=>void;meta?:ReactNode;action?:ReactNode;
}) {
  const box=useRef<HTMLDivElement>(null);
  const [expanded,setExpanded]=useState(false);
  const [long,setLong]=useState(false);
  useLayoutEffect(()=>{
    const element=box.current!;
    const measure=()=>setLong(element.scrollHeight>240);
    measure();
    const observer=new ResizeObserver(measure);
    observer.observe(element);
    return ()=>observer.disconnect();
  },[summary]);
  return <Card {...(open?cardAction(open):{})}>
    <CardHeader className="record-header"><div className="record-heading">
      {title && <CardTitle>{title}</CardTitle>}{meta}
    </div>{action}</CardHeader>
    <CardContent>
      <div className={'markdown'+(expanded?'':' clipped')} ref={box}>
        <Markdown skipHtml components={{img:()=>null}}>{summary?.replace(/^#{1,6}[ \t]+(?:Summary|Reflection)[ \t]*\r?$/gim,'') ?? ''}</Markdown>
      </div>
      {long && <IconButton icon={expanded?'collapse':'expand'} label={expanded?'收起':'展开'} aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}/>}
    </CardContent>
  </Card>;
}
