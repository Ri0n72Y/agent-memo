import { useCallback, useState } from 'react';
import { Link as RouterLink, Navigate, useSearchParams } from 'react-router';
import type { Kind, Item, Detail, Target, Save, Link } from '../protocol.ts';
import type { Notebook } from '../service.ts';
import { post, useRead, HttpError } from '../../../admin/ui/api.ts';
import { Alert, Badge, Button, Card, CardHeader, CardTitle, CardContent, Empty, Input, Textarea } from '../../../admin/ui/components.tsx';
import { ReadResult, Pagination, type PageProps } from '../../../admin/ui/pages/shared.tsx';
import type { NoteDraft } from '../../../admin/ui/store.ts';
import { displayTime } from '../../../admin/ui/time.ts';

const names = {project:'工程', requirement:'需求', task:'任务'};
const kinds = ['project','requirement'] as const;
type Open = (target:Target)=>void;

function failure(error:unknown) {
  if (error instanceof HttpError) return error.message;
  return '写入结果未确认，请刷新核对后再操作。';
}

/** @summary Keep navigation and applied search in the URL across detail visits. */
export default function NotebookPage(props:PageProps) {
  const [params,setParams] = useSearchParams();
  const id = params.get('id');
  const kind = params.get('kind') === 'task' ? 'task' : kinds.find(k=>k===params.get('kind')) ?? 'project';
  if (kind==='task' && (!id || id==='new')) return <Navigate replace to="/task"/>;
  const query = params.get('q') ?? '';
  const open:Open = target=>setParams({kind:target.kind,id:target.id});
  return <div className="stack">
    <div className="list-toolbar">
      <div className="actions">{kinds.map(k=><Button key={k} variant={k===kind?'default':'outline'}
        aria-pressed={k===kind} onClick={()=>setParams({kind:k})}>{names[k]}</Button>)}</div>
      {kind==='task' ? <RouterLink to="/task">返回任务列表</RouterLink> : id ? <Button variant="outline" onClick={()=>setParams({kind})}>返回列表</Button>
        : <Button onClick={()=>open({kind,id:'new'})}>新建{names[kind]}</Button>}
    </div>
    {!id ? <Picker key={kind+query} kind={kind} refresh={props.refresh} query={query}
      search={q=>setParams({kind,q})} choose={open}/>
      : id==='new' && kind!=='task' ? <Editor {...props} key={kind} kind={kind} open={open}/>
      : <Note {...props} key={kind+id} kind={kind} id={id} open={open}/>}
  </div>;
}

/** @summary Search previews without expanding Task sources or full project notes. */
function Picker({kind,refresh,query,search,choose,exclude}:{
  kind:Kind;refresh:number;query:string;search:(query:string)=>void;choose:(item:Item)=>void;exclude?:string;
}) {
  const [offset,setOffset] = useState(0);
  const state = useRead(useCallback((signal:AbortSignal)=>post('/notebook/search',{kind,query,offset},signal),[kind,query,offset,refresh]));
  return <div className="stack">
    <form className="actions" onSubmit={event=>{
      event.preventDefault();
      setOffset(0);
      search(String(new FormData(event.currentTarget).get('q') ?? '').trim());
    }}>
      <Input name="q" aria-label="检索笔记" placeholder="搜索标题、摘要或正文" maxLength={200} defaultValue={query}/>
      <Button type="submit" variant="outline">搜索</Button>
    </form>
    <ReadResult state={state}>{data=><>
      {!data.items.length && <Empty>没有匹配的{names[kind]}。</Empty>}
      {data.items.map(item=><Card key={item.id}>
        <CardHeader className="record-header"><CardTitle>{item.title || '未命名任务'}</CardTitle>
          <Button size="sm" disabled={item.id===exclude} variant="outline" onClick={()=>choose(item)}>{exclude?'关联':'查看'}</Button>
        </CardHeader>
        <CardContent><p className="summary preview">{item.summary || '暂无摘要'}</p></CardContent>
      </Card>)}
      {(offset>0 || data.more) && <Pagination page={offset/10+1} next={data.more?'more':null} disabled={false}
        onPrev={()=>setOffset(offset-10)} onNext={()=>setOffset(offset+10)}/>}
    </>}</ReadResult>
  </div>;
}

type NoteProps = PageProps & Target & {open:Open};

/** @summary Re-read both ends of references after explicit writes. */
function Note(props:NoteProps) {
  const {kind,id,refresh,open,onOpen} = props;
  const state = useRead(useCallback((signal:AbortSignal)=>post('/notebook/read',{kind,id},signal),[kind,id,refresh]));
  return <ReadResult state={state}>{({record,links})=><>
    <Card><CardHeader className="record-header"><CardTitle>{record.title || '未命名任务'}</CardTitle>
      {kind==='task' ? <Button onClick={()=>onOpen({type:'task',id})}>查看任务与经历</Button>
        : <span className="muted">{displayTime(record.updatedAt)}</span>}
    </CardHeader><CardContent>
      {record.summary && <p className="summary">{record.summary}</p>}
      {record.content && <pre>{record.content}</pre>}
    </CardContent></Card>
    <Editor {...props} record={record} open={open}/>
    <Relations {...props} links={links}/>
    {kind==='requirement' && <History id={id}/>}
  </>}</ReadResult>;
}

/** @summary Persist only unsubmitted edits, including their original concurrency token. */
function Editor({record,kind,store,open}:PageProps & {record?:Detail;kind:Kind;open:Open}) {
  const key = kind+':'+(record?.id ?? 'new');
  const saved = store(s=>s.noteDrafts[key]);
  const pending = store(s=>s.pending);
  const [error,setError] = useState('');
  const draft:NoteDraft = saved ?? { title:record?.title ?? '', summary:kind==='project'?record?.summary ?? '':'',
    content:record?.content ?? '',reason:'',updatedAt:record?.updatedAt ?? '',previous:record?.title ?? null };
  const set = (value:NoteDraft|null)=>{store.getState().draftNote(key,value);setError('');};
  if (record && !saved) return <div><Button variant="outline" onClick={()=>set(draft)}>
    {kind==='task'?'编辑短标题':'编辑笔记'}</Button></div>;
  const stale = record && (kind==='task' ? draft.previous!==record.title : draft.updatedAt!==record.updatedAt);
  async function save() {
    const {title,content,summary,updatedAt,reason,previous} = draft;
    const edit = record ? {id:record.id,updatedAt} : {};
    const payload:Save = kind==='task' ? {kind,id:record!.id,title,previous}
      : kind==='project' ? {kind,title,content,summary,...edit}
      : record ? {kind,title,content,id:record.id,updatedAt,reason} : {kind,title,content};
    try {
      const result = await store.getState().writeNote(()=>post('/notebook/save',payload));
      store.getState().draftNote(key,null);
      if (!record) open({kind,id:result.id});
    } catch(e) { setError(failure(e)); }
  }
  return <form className="stack" onSubmit={e=>{e.preventDefault();void save();}}>
    {stale && <Alert>原文已更新。请复制需要保留的草稿后放弃旧稿，再根据上方最新内容编辑。</Alert>}
    <label>标题<Input required maxLength={120} value={draft.title} disabled={pending} onChange={e=>set({...draft,title:e.target.value})}/></label>
    {kind==='project' && <label>工程摘要<Textarea required maxLength={32000} rows={3} disabled={pending}
      value={draft.summary} onChange={e=>set({...draft,summary:e.target.value})}/></label>}
    {kind!=='task' && <label>正文 · Markdown<Textarea required maxLength={32000} rows={9} disabled={pending}
      value={draft.content} onChange={e=>set({...draft,content:e.target.value})}/></label>}
    {kind==='requirement' && record && <label>修订原因<Input required maxLength={500} disabled={pending}
      value={draft.reason} onChange={e=>set({...draft,reason:e.target.value})}/></label>}
    {error && <Alert>{error}</Alert>}
    <div className="actions"><Button type="submit" disabled={pending||!!stale}>保存</Button>
      <Button variant="outline" disabled={pending} onClick={()=>set(null)}>放弃草稿</Button></div>
  </form>;
}

/** @summary Orient each reference once, even when added from the destination. */
function Relations({kind,id,links,open,store,refresh}:NoteProps & {links:Awaited<ReturnType<Notebook['read']>>['links']}) {
  const [pick,setPick] = useState<Kind|null>(null);
  const [query,setQuery] = useState('');
  const [error,setError] = useState('');
  const pending = store(s=>s.pending);
  const choices:Kind[] = kind==='task' ? ['project','requirement'] : kind==='project' ? ['task'] : ['requirement','task'];
  async function change(note:Target,incoming:boolean,attach:boolean) {
    const here = {kind,id};
    const other = {kind:note.kind,id:note.id};
    const payload:Link = incoming ? {from:other,to:here,attach} : {from:here,to:other,attach};
    try {
      await store.getState().writeNote(()=>post('/notebook/link',payload));
    } catch(e) { setError(failure(e)); }
  }
  return <Card>
    <CardHeader><CardTitle>关联笔记</CardTitle></CardHeader>
    <CardContent className="stack">
      {error && <Alert>{error}</Alert>}
      {links.map(({note,incoming})=><div className="reference-row" key={note.kind+note.id}>
        <div><Badge>{kind==='requirement' && note.kind===kind ? incoming?'上级需求':'子需求' : names[note.kind]}</Badge>
          <Button variant="ghost" onClick={()=>open({kind:note.kind,id:note.id})}>{note.title || '未命名任务'}</Button>
          <p className="summary preview">{note.summary}</p></div>
        <Button size="sm" variant="outline" disabled={pending} onClick={()=>void change(note,incoming,false)}>解除关联</Button>
      </div>)}
      <div className="actions">{choices.map(k=><Button key={k} disabled={pending} variant="outline"
        onClick={()=>{setQuery('');setPick(pick===k?null:k);setError('');}}>
        {pick===k?'收起': '关联'+(k===kind?'子':'')+names[k]}</Button>)}</div>
      {pick && <Picker key={pick+query} kind={pick} refresh={refresh} query={query} search={setQuery}
        exclude={id} choose={note=>void change(note,note.kind==='task',true)}/>}
    </CardContent>
  </Card>;
}

/** @summary Fetch archived snapshots only when requested. */
function History({id}:{id:string}) {
  const [show,setShow] = useState(false);
  return <div className="stack"><div><Button variant="outline" onClick={()=>setShow(!show)}>
    {show?'收起':'查看'}修订历史</Button></div>{show && <Versions id={id}/>}</div>;
}

function Versions({id}:{id:string}) {
  const [offset,setOffset] = useState(0);
  const state = useRead(useCallback((signal:AbortSignal)=>post('/notebook/history',{id,offset},signal),[id,offset]));
  return <ReadResult state={state}>{data=><>
    {!data.items.length && <Empty>暂无修订。</Empty>}
    {data.items.map(v=><Card key={v.revisedAt}><CardHeader><CardTitle>{v.title}</CardTitle>
      <p className="muted">{displayTime(v.revisedAt)} · {v.reason}</p></CardHeader>
      <CardContent><pre>{v.content}</pre></CardContent></Card>)}
    {(offset>0 || data.more) && <Pagination page={offset/10+1} next={data.more?'more':null} disabled={false}
      onPrev={()=>setOffset(offset-10)} onNext={()=>setOffset(offset+10)}/>}
  </>}</ReadResult>;
}
