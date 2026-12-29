import {useCallback,useState} from 'react';
import {useSearchParams} from 'react-router';
import {Inbox,X,Circle,CircleDotDashed,GripVertical,Layers3,Search,Timer,ListTodo} from 'lucide-react';
import {DragDropProvider,useDraggable,useDroppable} from '@dnd-kit/react';
import {post,useRead} from '../../../admin/ui/api.ts';
import {Alert,Button,Card,Input,Select,Skeleton} from '../../../admin/ui/components.tsx';
import {DateRangeField} from '../../../admin/ui/date-range.tsx';
import type {PageProps} from '../../../admin/ui/pages/shared.tsx';
import type {Card as Item,Change,Board} from '../protocol.ts';

const lanes=[
  {id:'todo',label:'待办',Icon:Circle},
  {id:'doing',label:'进行中',Icon:Timer},
  {id:'maintenance',label:'长期维护',Icon:CircleDotDashed},
] as const;
const statusOptions=lanes.map(l=><option key={l.id} value={l.id}>{l.label}</option>);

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
    for(const group of source.projects)for(const item of group.items)if(source===board||work.has(keyOf(item)))include(item,group);
    for(const item of source.unassigned)if(source===board||work.has(keyOf(item)))include(item);
  }
  return {items:[...work.values()],projects,independent:recent?.independent??[]};
}

export function BoardPage({store,refresh,onOpen}:PageProps){
  const [params,setParams]=useSearchParams();
  const [showPool,togglePool]=useState(false);
  const [poolQuery,searchPool]=useState('');
  const [message,announce]=useState('');
  const [error,fail]=useState('');
  const pending=store(s=>s.pending);
  const from=params.get('from')||'',to=params.get('to')||from;
  const project=params.get('projectId')||'',q=params.get('q')||'';
  const status=lanes.find(l=>l.id===params.get('status'))?.id||'';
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
  const readPool=useCallback((signal:AbortSignal)=>showPool?post('/memory/board',{pool:true},signal):Promise.resolve(null),[showPool,refresh]);
  const pool=useRead(readPool);
  const backlog=pool.data&&collect(pool.data,undefined,project);
  async function change(item:Target,next:Change['status']){
    if(store.getState().pending)return;
    announce('');fail('');
    try{
      await store.getState().writeNote(()=>post('/memory/board/status',{kind:item.kind,id:item.id,status:next}));
      const notice=next==='done'?'已标记完成，记录已保留':next?'已移至「'+lanes.find(l=>l.id===next)!.label+'」':'已退回未排期池';
      announce(notice+(filtered?'。部分工作可能被当前筛选条件隐藏。':''));
    }catch{fail('无法确认状态是否已保存，请刷新核对。')}
  }
  const projects=new Map([...(data?.projects??[]),...(backlog?.projects??[])]);
  const keyword=q.trim().toLowerCase();
  const items=data?.items.filter(item=>
    (!status||item.status===status)&&
    [item.title,item.currentSummary,item.latest?.summary,item.sourcePreview,...item.projects.values()].some(s=>!keyword||s?.toLowerCase().includes(keyword))
  )??[];
  const independent=!project&&!status?data?.independent.filter(a=>a.summary.toLowerCase().includes(keyword))??[]:[];
  const term=poolQuery.trim().toLowerCase();
  const candidates=backlog?.items.filter(item=>!item.status&&(!term||
    [item.title,item.currentSummary,item.latest?.summary,item.sourcePreview,...item.projects.values()].some(s=>s?.toLowerCase().includes(term))))??[];
  const filtered=!!(q||project||from||status);
  function render(item:Work){
    return <Ticket key={keyOf(item)} item={item} pending={pending} change={change}
      open={()=>store.getState().openDetail({type:item.kind,id:item.id})}
      experience={id=>onOpen({type:'tsp',id})}/>;
  }
  return <section className="kb" aria-label="工作看板">
    <div className="kb-tools">
      <label className="kb-search"><Search size={16} aria-hidden/><Input type="search" aria-label="搜索当前看板" placeholder="搜索标题、摘要或工程…" value={q} onChange={e=>filter({q:e.target.value})}/></label>
      <Select aria-label="筛选工程" value={project} onChange={e=>filter({projectId:e.target.value})}>
        <option value="">全部工程</option>
        <option value="none">未归属工程</option>
        {project&&project!=='none'&&!projects.has(project)&&<option value={project}>已选工程</option>}
        {[...projects].map(([id,title])=><option key={id} value={id}>{title}</option>)}
      </Select>
      <Select aria-label="筛选状态" value={status} onChange={e=>filter({status:e.target.value})}>
        <option value="">全部状态</option>{statusOptions}
      </Select>
      <DateRangeField from={from} to={to} placeholder="全部日期" onApply={(a,b)=>filter({from:a,to:b||a})}/>
      {filtered&&<Button variant="ghost" onClick={()=>{announce('');setParams({})}}>重置筛选</Button>}
      <Button className="kb-add" aria-expanded={showPool} onClick={()=>togglePool(!showPool)}><Inbox size={16} aria-hidden/>未排期池</Button>
    </div>
    {from&&<p className="muted">按所选日期内的经历筛选。没有活动的工作不会显示。</p>}
    <div role="status" className="kb-feedback">{pending?'正在保存…':message}</div>
    {(readError||error)&&<Alert>{readError||error}</Alert>}
    {loading&&<Skeleton/>}
    {data&&<>
      {!result?.recent&&<Alert>近期经历读取失败，已显示有状态的工作。请刷新重试。</Alert>}
      {filtered&&!items.length&&!independent.length&&<p className="muted">没有匹配的工作，请调整筛选条件。</p>}
      <DragDropProvider onDragEnd={({operation,canceled})=>{
        if(canceled||pending)return;
        const lane=lanes.find(l=>l.id===operation.target?.id);
        const card=[...items,...candidates].find(i=>keyOf(i)===operation.source?.id);
        if(lane&&card&&card.status!==lane.id)void change(card,card.status?lane.id:'todo');
      }}>
        <div className="kb-workspace" data-pool={showPool}>
          {showPool&&<aside className="kb-pool" aria-label="未排期池">
            <header><Inbox size={17} aria-hidden/><h2>未排期池</h2><span>{candidates.length}</span>
              <Button size="sm" variant="ghost" aria-label="关闭未排期池" onClick={()=>togglePool(false)}><X size={16}/></Button>
            </header>
            <p className="muted">{project?'当前工程 · ':''}拖到任意列，统一进入待办</p>
            <Input type="search" aria-label="搜索未排期池" placeholder="搜索任务、需求或工程…" value={poolQuery} onChange={e=>searchPool(e.target.value)}/>
            {pool.loading?<Skeleton/>:pool.error?<Alert>{pool.error}</Alert>:!candidates.length?
              <p className="muted">{term||project?'没有匹配的未排期工作':'暂无未排期工作'}</p>:null}
            <div className="kb-list">{candidates.map(render)}</div>
          </aside>}
          <div className="kb-lanes">
            {lanes.map(lane=><Lane key={lane.id} lane={lane} showPool={()=>togglePool(true)}
              cards={items.filter(i=>i.status===lane.id).map(render)}/>)}
          </div>
        </div>
      </DragDropProvider>
      {!!independent.length&&<details className="kb-notes"><summary>独立经历 · {independent.length}</summary>
        {independent.map(a=><button key={a.turnId} onClick={()=>onOpen({type:'tsp',id:a.turnId})}>{a.summary}</button>)}
      </details>}
    </>}

  </section>;
}


function Lane({lane,cards,showPool}:{lane:typeof lanes[number];cards:React.ReactNode[];showPool:()=>void}){
  const {id,label,Icon}=lane;
  const {ref,isDropTarget}=useDroppable({id});
  return <section ref={ref} className="kb-lane" data-status={id} data-over={isDropTarget} aria-label={label}>
    <header><Icon size={17} aria-hidden/><h2>{label}</h2><span>{cards.length}</span></header>
    {cards.length?cards:id==='todo'?
      <button className="kb-placeholder" onClick={showPool}><Inbox size={16} aria-hidden/>从未排期池加入</button>:
      <div className="kb-placeholder">{label} · 暂无工作</div>}
  </section>;
}

function Ticket({item,pending,open,experience,change}:{
  item:Work;pending:boolean;open:()=>void;experience:(id:string)=>void;
  change:(item:Target,s:Change['status'])=>Promise<void>;
}){
  const {ref,handleRef}=useDraggable({id:keyOf(item),disabled:pending});
  const title=item.title||Array.from(item.currentSummary||item.latest?.summary||item.sourcePreview||'未命名').slice(0,38).join('');
  const summary=item.latest?.summary||item.currentSummary;
  const Icon=item.kind==='task'?ListTodo:Layers3;
  return <Card ref={ref} className="kb-ticket">
    <div className="kb-meta"><Icon size={14} aria-hidden/>{labels[item.kind]}
      <button className="kb-grip" ref={handleRef} disabled={pending} aria-label={'拖动「'+title+'」'}>
        <GripVertical size={17} aria-hidden/>
      </button>
    </div>
    <button className="kb-open" onClick={open} disabled={pending}>
      <strong>{title}</strong>
      {summary&&summary!==title&&<span>{summary}</span>}
    </button>
    <div className="kb-tags">{item.projects.size?[...item.projects].map(([id,name])=><span key={id}>{name}</span>):<span>未归属工程</span>}</div>
    <footer>
      {item.status?<Select aria-label={'移动「'+title+'」'} disabled={pending} value={item.status}
        onChange={e=>void change(item,(e.target.value||null) as Change['status'])}>
        {statusOptions}
        <option value="done">标记完成</option>
        <option value="">退回未排期池</option>
      </Select>:<Button size="sm" disabled={pending} onClick={()=>void change(item,'todo')}>加入待办</Button>}
      {item.latest&&<Button disabled={pending} size="sm" variant="ghost" onClick={()=>experience(item.latest!.turnId)}>经历</Button>}
    </footer>
  </Card>;
}
