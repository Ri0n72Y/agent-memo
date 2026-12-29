import {useCallback,useState} from 'react';
import {useSearchParams} from 'react-router';
import {CheckCircle2,Circle,CircleDotDashed,GripVertical,Layers3,Plus,Search,Timer,ListTodo} from 'lucide-react';
import {Picker} from '../../../admin/ui/notes.tsx';
import {post,useRead} from '../../../admin/ui/api.ts';
import {Alert,Button,Card,Dialog,IconButton,Input,Select,Skeleton} from '../../../admin/ui/components.tsx';
import {DateRangeField} from '../../../admin/ui/date-range.tsx';
import type {PageProps} from '../../../admin/ui/pages/shared.tsx';
import type {Card as Item,Change,Board} from '../protocol.ts';

const lanes=[
  {id:'todo',label:'待办',Icon:Circle},
  {id:'doing',label:'进行中',Icon:Timer},
  {id:'done',label:'已完成',Icon:CheckCircle2},
  {id:'maintenance',label:'长期维护',Icon:CircleDotDashed},
] as const;
const statusOptions=lanes.map(l=><option key={l.id} value={l.id}>{l.label}</option>);
type Status=typeof lanes[number]['id'];
type Work=Item & {projects:Map<string,string>};
type Target=Pick<Change,'kind'|'id'>;
const keyOf=(item:Target)=>item.kind+':'+item.id;
const labels={task:'任务',requirement:'需求'};

// A task shared across projects has a single status. Keep all its project names.
function collect(board:Board,recent:Board|undefined,selected:string){
  const work=new Map<string,Work>();
  const projects=new Map<string,string>();
  function include(item:Item,project?:Board['projects'][number]){
    if(project)projects.set(project.id,project.title);
    if(selected && selected!==(project?.id??'none'))return;
    const key=keyOf(item);
    const card=work.get(key)??{...item,projects:new Map<string,string>()};
    if(project){
      card.projects.set(project.id,project.title);
    }
    if(item.latest&&!card.latest)card.latest=item.latest;
    work.set(key,card);
  }
  for(const source of [board,recent]){
    if(!source)continue;
    for(const group of source.projects)for(const item of group.items)include(item,group);
    for(const item of source.unassigned)include(item);
  }
  return {items:[...work.values()],projects,independent:recent?.independent??[]};
}

export function BoardPage({store,refresh,onOpen}:PageProps){
  const [params,setParams]=useSearchParams();
  const [picker,pick]=useState<Status|null>(null);
  const [message,announce]=useState('');
  const [error,fail]=useState('');
  const pending=store(s=>s.pending);
  const from=params.get('from')||'',to=params.get('to')||from;
  const project=params.get('projectId')||'',q=params.get('q')||'';
  const status=params.get('status')||'';
  function filter(changes:Record<string,string>){
    announce('');
    const next=new URLSearchParams(params);
    for(const [key,value] of Object.entries(changes))value?next.set(key,value):next.delete(key);
    setParams(next,{replace:true});
  }
  const load=useCallback(async(signal:AbortSignal)=>{
    const dates=from?{from,to}:{};
    const board=await post('/memory/board',{...dates,status:lanes.map(l=>l.id)},signal);
    // Recent work is supplemental. A failed activity read must not hide scheduled work.
    try{
      const recent=await post('/memory/board',dates,signal);
      return {board,recent};
    }catch{
      return {board,recent:undefined};
    }
  },[from,to,refresh]);
  const {data:result,loading,error:readError}=useRead(load);
  const data=result&&collect(result.board,result.recent,project);
  async function change(item:Target,next:Change['status']){
    if(store.getState().pending)return;
    announce('');fail('');
    try{
      await store.getState().writeNote(()=>post('/memory/board/status',{kind:item.kind,id:item.id,status:next}));
      pick(null);
      const notice=next?'已移至「'+lanes.find(l=>l.id===next)!.label+'」':'已清除状态，原记录仍保留';
      announce(notice+(filtered?'。部分工作可能被当前筛选条件隐藏。':''));
    }catch{fail('无法确认状态是否已保存，请刷新核对。')}
  }
  const keyword=q.trim().toLowerCase();
  const items=data?.items.filter(item=>
    (!status||item.status===status)&&
    [item.title,item.currentSummary,item.latest?.summary,...item.projects.values()].some(s=>!keyword||s?.toLowerCase().includes(keyword))
  )??[];
  const independent=!project&&!status?data?.independent.filter(a=>a.summary.toLowerCase().includes(keyword))??[]:[];
  const filtered=!!(q||project||from||status);
  return <section className="kb" aria-label="工作看板">
    <div className="kb-tools">
      <label className="kb-search"><Search size={16} aria-hidden/><Input type="search" aria-label="搜索当前看板" placeholder="搜索标题、摘要或工程…" value={q} onChange={e=>filter({q:e.target.value})}/></label>
      <Select aria-label="筛选工程" value={project} onChange={e=>filter({projectId:e.target.value})}>
        <option value="">全部工程</option>
        <option value="none">未归属工程</option>
        {project&&project!=='none'&&!data?.projects.has(project)&&<option value={project}>已选工程</option>}
        {data&&[...data.projects].map(([id,title])=><option key={id} value={id}>{title}</option>)}
      </Select>
      <Select aria-label="筛选状态" value={status} onChange={e=>filter({status:e.target.value})}>
        <option value="">全部状态</option>{statusOptions}
      </Select>
      <DateRangeField from={from} to={to} placeholder="全部日期" onApply={(a,b)=>filter({from:a,to:b||a})}/>
      {filtered&&<Button variant="ghost" onClick={()=>{announce('');setParams({})}}>重置筛选</Button>}
      <Button className="kb-add" disabled={pending} onClick={()=>{fail('');pick('todo')}}><Plus size={16} aria-hidden/>加入看板</Button>
    </div>
    {from&&<p className="muted">按所选日期内的经历筛选。没有活动的工作不会显示。</p>}
    <div role="status" className="kb-feedback">{pending?'正在保存…':message}</div>
    {(readError||(!picker&&error))&&<Alert>{readError||error}</Alert>}
    {loading&&<Skeleton/>}
    {data&&<>
      {!result?.recent&&<Alert>近期经历读取失败，已显示有状态的工作。请刷新重试。</Alert>}
      {filtered&&!items.length&&!independent.length&&<p className="muted">没有匹配的工作，请调整筛选条件。</p>}
      <BoardView items={items} pending={pending} add={s=>{fail('');pick(s)}} change={change}
        open={item=>store.getState().openDetail({type:item.kind,id:item.id})}
        experience={id=>onOpen({type:'tsp',id})} range={!!from}/>
      {!!independent.length&&<details className="kb-notes"><summary>独立经历 · {independent.length}</summary>
        {independent.map(a=><button key={a.turnId} onClick={()=>onOpen({type:'tsp',id:a.turnId})}>{a.summary}</button>)}
      </details>}
    </>}
    {picker&&<AddDialog initial={picker} refresh={refresh} busy={pending} error={error}
      close={()=>{pick(null);fail('')}} save={change}/>}
  </section>;
}

type ViewProps={
  items:Work[];pending:boolean;range:boolean;add:(s:Status)=>void;
  change:(item:Target,s:Change['status'])=>Promise<void>;
  open:(item:Target)=>void;experience:(id:string)=>void;
};

function BoardView({items,pending,add,change,open,experience,range}:ViewProps){
  const [drag,setDrag]=useState<Work|null>(null);
  const [over,highlight]=useState<Status|null>(null);
  const unplanned=items.filter(item=>!item.status);
  function clear(){setDrag(null);highlight(null)}
  function render(item:Work){
    const title=item.title||Array.from(item.currentSummary||item.latest?.summary||'未命名').slice(0,38).join('');
    const summary=item.latest?.summary||item.currentSummary;
    const Icon=item.kind==='task'?ListTodo:Layers3;
    return <Card key={keyOf(item)} className="kb-ticket" draggable={!pending}
      data-dragging={drag===item} onDragStart={e=>{
        e.dataTransfer.effectAllowed='move';
        e.dataTransfer.setData('application/x-agentmemo-work',keyOf(item));
        setDrag(item);
      }} onDragEnd={clear}>
      <div className="kb-meta"><Icon size={14} aria-hidden/>{labels[item.kind]}<GripVertical size={15} aria-hidden/></div>
      <button className="kb-open" onClick={()=>open(item)} disabled={pending}>
        <strong>{title}</strong>
        {summary&&summary!==title&&<span>{summary}</span>}
      </button>
      <div className="kb-tags">{item.projects.size?[...item.projects].map(([id,name])=><span key={id}>{name}</span>):<span>未归属工程</span>}</div>
      <footer>
        <Select aria-label={'移动「'+title+'」'} disabled={pending} value={item.status??''}
          onChange={e=>void change(item,(e.target.value||null) as Change['status'])}>
          <option value="">{item.status?'移出看板':'选择状态'}</option>
          {statusOptions}
        </Select>
        {item.latest&&<Button size="sm" variant="ghost" onClick={()=>experience(item.latest!.turnId)}>经历</Button>}
      </footer>
    </Card>;
  }
  return <>
    <div className="kb-lanes">
      {lanes.map(({id,label,Icon})=>{
        const cards=items.filter(item=>item.status===id);
        return <section key={id} className="kb-lane" data-status={id} data-over={over===id}
          aria-label={label} onDragOver={e=>{
            if(!drag||pending||drag.status===id)return;
            e.preventDefault();e.dataTransfer.dropEffect='move';highlight(id);
          }} onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))highlight(null)}}
          onDrop={e=>{
            e.preventDefault();clear();
            if(drag&&!pending&&drag.status!==id&&e.dataTransfer.getData('application/x-agentmemo-work')===keyOf(drag))void change(drag,id);
          }}>
          <header><Icon size={17} aria-hidden/><h2>{label}</h2><span>{cards.length}</span>
            <IconButton icon="add" variant="ghost" label={'添加到'+label} disabled={pending} onClick={()=>add(id)}/>
          </header>
          {cards.map(render)}
          {!cards.length&&<button className="kb-placeholder" disabled={pending} onClick={()=>add(id)}>
            <Plus size={15} aria-hidden/> {drag?'放到这里':'添加工作'}
          </button>}
        </section>;
      })}
    </div>
    {!!unplanned.length&&<section className="kb-intake">
      <h2>近期未排期 <small>{unplanned.length}</small></h2>
      <p className="muted">{range?'所选日期内':'近七天'}有进展的任务，可以拖入上方列或选择状态。</p>
      <div>{unplanned.map(render)}</div>
    </section>}
  </>;
}

function AddDialog({initial,refresh,busy,close,save,error}:{
  initial:Status;refresh:number;busy:boolean;close:()=>void;save:ViewProps['change'];error:string;
}){
  const [kind,setKind]=useState<Change['kind']>('task');
  const [status,setStatus]=useState<Status>(initial);
  const [query,search]=useState('');
  const [selected,select]=useState<{id:string;title:string|null}|null>(null);
  return <Dialog title="加入看板" busy={busy} onClose={close}>
    <div className="stack">
      <div className="kb-choose">
        {(['task','requirement'] as const).map(k=><Button key={k} variant={k===kind?'default':'outline'}
          disabled={busy} aria-pressed={k===kind} onClick={()=>{setKind(k);search('');select(null)}}>{labels[k]}</Button>)}
        <Select aria-label="目标状态" value={status} disabled={busy} onChange={e=>setStatus(e.target.value as Status)}>
          {statusOptions}
        </Select>
      </div>
      {error&&<Alert>{error}</Alert>}
      {selected?<><strong>{selected.title||'未命名'}</strong>
        <p className="muted">更新该{labels[kind]}在所有关联工程中的状态，保留原有内容。</p>
        <div className="actions"><Button variant="outline" disabled={busy} onClick={()=>select(null)}>重新选择</Button>
          <Button disabled={busy} onClick={()=>void save({kind,id:selected.id},status)}>确认加入</Button></div></>:
        <Picker key={kind} kind={kind} refresh={refresh} query={query} search={search} choose={select}/>}
    </div>
  </Dialog>;
}
