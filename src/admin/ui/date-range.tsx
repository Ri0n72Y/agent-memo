import * as Popover from '@radix-ui/react-popover';
import { useState } from 'react';
import { DayPicker,type DateRange } from 'react-day-picker';
import { zhCN } from 'react-day-picker/locale';
import { Button,IconButton } from './components.tsx';

const stamp=(d:Date)=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
const parse=(s:string)=>s && Number.isFinite(Date.parse(s))?new Date(s+'T12:00:00'):undefined;
export function shiftDate(s:string,n:number) {
  const d=parse(s);
  if(!d)return '';
  d.setDate(d.getDate()+n);
  return stamp(d);
}

/** Both endpoints are inclusive. Commit the selection in one operation. */
export function DateRangeField({from,to,onApply,placeholder}:{from:string;to:string;placeholder:string;onApply:(a:string,b:string)=>void}) {
  const [open,setOpen]=useState(false);
  const [range,setRange]=useState<DateRange>();

  function apply(a:string,b:string){setOpen(false);onApply(a,b);}
  return <Popover.Root open={open} onOpenChange={next=>{
    if(next) setRange({from:parse(from),to:parse(to)});
    setOpen(next);
  }}>
    <Popover.Trigger asChild><Button variant="outline">{from||to?[from||'…',to].filter(Boolean).join(' — '):placeholder}</Button></Popover.Trigger>
    <Popover.Portal><Popover.Content align="start" sideOffset={5} collisionPadding={8} className="range-panel">
      <DayPicker mode="range" locale={zhCN} defaultMonth={parse(from)} selected={range}
        min={1} resetOnSelect onSelect={setRange}/>
      <div className="actions">
        <span>{range?.from?stamp(range.from):'选择日期'}{range?.to?' — '+stamp(range.to):''}</span>
        <IconButton icon="clear" label="清除日期" onClick={()=>apply('','')}/>
        <IconButton icon="check" label="确认日期" disabled={!range?.from}
          onClick={()=>range?.from && apply(stamp(range.from),range.to?stamp(range.to):'')}/>
      </div>
    </Popover.Content></Popover.Portal>
  </Popover.Root>;
}
