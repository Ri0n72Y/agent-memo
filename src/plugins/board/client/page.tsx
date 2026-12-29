import {useCallback,useState} from 'react';
import {useSearchParams} from 'react-router';
import {Picker} from '../../../admin/ui/notes.tsx';
import {post,useRead} from '../../../admin/ui/api.ts';
import {cardAction,Alert,Button,Card,CardHeader,CardContent,CardTitle,CardDescription,Input,Select} from '../../../admin/ui/components.tsx';
import type {PageProps} from '../../../admin/ui/pages/shared.tsx';
import type {Card as Item,Change,Activity,Query,Board} from '../protocol.ts';

const labels={todo:'待办',doing:'进行中',done:'已完成',maintenance:'长期维护'};
const options=Object.entries(labels).map(([key,label])=><option key={key} value={key}>{label}</option>);
export function BoardPage({store,refresh,onOpen}:PageProps){
  const [params,setParams]=useSearchParams();
  const [picker,pick]=useState<'task'|'requirement'|null>(null);
  const [search,find]=useState('');
  const [candidate,select]=useState<{kind:Change['kind'];id:string;title:string|null}|null>(null);
  const [error,setError]=useState('');
  const pending=store(s=>s.pending);
  const load=useCallback((signal:AbortSignal)=>{
    const q:Query={};
    const status=params.get('status') as Change['status'];
    if(status)q.status=[status];
    for(const key of ['from','to','projectId'] as const)if(params.get(key))q[key]=params.get(key)!;
    return post('/memory/board',q,signal);
  },[params,refresh]);
  const result=useRead(load);
  const data=result.data;
  async function change(item:Pick<Item,"id"|"kind">,status:Change['status']){
    setError('');
    try{await store.getState().writeNote(()=>post('/memory/board/status',{kind:item.kind,id:item.id,status}));select(null)}
    catch{setError('无法确认状态是否已保存，请刷新后核对。')}
  }
  return <section>
    <form key={params.toString()} className="flex flex-wrap items-end gap-3" onSubmit={e=>{
      e.preventDefault();
      const next=new URLSearchParams();
      new FormData(e.currentTarget).forEach((v,k)=>{if(v)next.set(k,String(v))});
      if(next.has('from')!==next.has('to')||(next.get('from')??'')>(next.get('to')??'')){setError('请填写完整且有序的日期范围。');return}
      setError('');setParams(next);
    }}>
      <label>开始<Input type="date" name="from" defaultValue={params.get('from')??''}/></label>
      <label>结束<Input type="date" name="to" defaultValue={params.get('to')??''}/></label>
      <label>工作状态<Select name="status" defaultValue={params.get('status')??''}><option value="">近期进展</option>{options}</Select></label>
      <label>工程 ID<Input name="projectId" defaultValue={params.get('projectId')??''}/></label>
      <Button type="submit">查询</Button><Button variant="outline" onClick={()=>{setError('');setParams({})}}>重置</Button>
    </form>
    <p className="muted">默认显示近七天进展。只选状态时包含近期无活动的工作。</p>
    <div className="actions">
      {(['task','requirement'] as const).map(kind=><Button key={kind} variant="outline" onClick={()=>{select(null);find('');pick(kind)}}>{kind==='task'?'选择任务':'选择需求'}</Button>)}
      {(picker||candidate)&&<Button variant="outline" onClick={()=>{pick(null);select(null)}}>取消</Button>}
    </div>
    {picker&&<Picker key={picker} kind={picker} refresh={refresh} query={search} search={find} choose={item=>{select({...item,kind:picker});pick(null)}}/>}
    {candidate&&<Card><CardContent>{candidate.title||'未命名'}
      {Object.entries(labels).map(([key,label])=><Button key={key} disabled={pending} onClick={()=>void change(candidate,key as Change['status'])}>设为{label}</Button>)}
    </CardContent></Card>}
    {(error||result.error)&&<Alert>{error||result.error}</Alert>}
    {result.loading&&<p>读取中…</p>}
    {data&&<BoardView data={data} pending={pending} onOpen={onOpen} change={change}
      openCard={target=>store.getState().openDetail(target)}/>}
  </section>;
}

type BoardViewProps={
  data:Board;
  pending:boolean;
  onOpen:PageProps['onOpen'];
  openCard:(target:{type:Item['kind'];id:string})=>void;
  change:(item:Item,status:Change['status'])=>Promise<void>;
};

function BoardView({data,pending,onOpen,openCard,change}:BoardViewProps){
  function activity(a:Activity){
    return <p key={a.turnId}><Button variant="outline" onClick={()=>onOpen({type:'tsp',id:a.turnId})}>查看经历</Button> {a.summary}</p>;
  }
  function cards(items:Item[]){
    return items.map(item=><Card key={item.kind+item.id} {...cardAction(()=>openCard({type:item.kind,id:item.id}))}>
      <CardHeader><CardTitle>
          {item.kind==='task'?'任务':'需求'} · {item.title||(item.currentSummary && Array.from(item.currentSummary).slice(0,38).join(''))||"未命名"}
        </CardTitle>
        <Select aria-label={'状态 '+(item.title||"未命名")} disabled={pending} value={item.status??''}
          onChange={e=>void change(item,(e.target.value||null) as Change['status'])}>
          <option value="">未设置</option>{options}
        </Select>
      </CardHeader>
      <CardContent>{item.currentSummary&&<p>当前摘要 · {item.currentSummary}</p>}{item.latest&&activity(item.latest)}</CardContent>
    </Card>);
  }
  return <>
    {data.projects.map(p=><section key={p.id}><h2>{p.title}</h2><CardDescription>{p.summary}</CardDescription>{cards(p.items)}</section>)}
    {!!data.unassigned.length&&<section><h2>未归属工程</h2>{cards(data.unassigned)}</section>}
    {!!data.independent.length&&<section><h2>独立经历</h2>{data.independent.map(activity)}</section>}
    {!data.projects.length&&!data.unassigned.length&&!data.independent.length&&<p>没有符合条件的工作。</p>}
  </>;
}
