import { useId,useRef,useState } from 'react';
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
  const id=useId();
  const panel=useRef<HTMLDivElement>(null);
  const [range,setRange]=useState<DateRange>();
  const [picking,setPicking]=useState(false);
  function apply(a:string,b:string){panel.current?.hidePopover();onApply(a,b);}
  return <div>
    <Button variant="outline" popoverTarget={id} onClick={()=>{
      setRange({from:parse(from),to:parse(to)});setPicking(false);
    }}>{from||to?[from||'…',to].filter(Boolean).join(' — '):placeholder}</Button>
    <div ref={panel} popover="auto" id={id} className="range-panel">
      <DayPicker mode="range" locale={zhCN} defaultMonth={parse(from)} selected={range}
        onDayClick={day=>{
          if(!picking || !range?.from){setRange({from:day});setPicking(true);return;}
          setRange(day<range.from?{from:day,to:range.from}:{from:range.from,to:day});
          setPicking(false);
        }}/>
      <div className="actions">
        <span>{range?.from?stamp(range.from):'选择日期'}{range?.to?' — '+stamp(range.to):''}</span>
        <IconButton icon="clear" label="清除日期" onClick={()=>apply('','')}/>
        <IconButton icon="check" label="确认日期" disabled={!range?.from}
          onClick={()=>range?.from && apply(stamp(range.from),range.to?stamp(range.to):'')}/>
      </div>
    </div>
  </div>;
}
