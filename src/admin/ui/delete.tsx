import { useState } from 'react';
import type { DeleteRequest } from '../../plugins/notebook/delete.ts';
import type { Notebook } from '../../plugins/notebook/service.ts';
import type { PageProps } from './pages/shared.tsx';
import { post } from './api.ts';
import { Alert,Button,IconButton } from './components.tsx';

const names={project:'工程',requirement:'需求',tsp:'经历',task:'任务',diary:'日记'};
type Preview=Awaited<ReturnType<Notebook['remove']>>;

/** Keep confirmation inside the existing dialog or diary card. */
export function DeleteNote({kind,id,store}:Pick<DeleteRequest,'kind'|'id'> & Pick<PageProps,'store'>){
  const [plan,setPlan]=useState<Preview>();
  const [error,setError]=useState('');
  const [reading,setReading]=useState(false);
  const busy=store(s=>s.pending)||reading;
  async function preview(){
    setReading(true);setError('');
    try{setPlan(await post('/notebook/delete',{kind,id}));}
    catch{setError('无法读取删除影响，请刷新后再试。');}
    finally{setReading(false);}
  }
  async function confirm(confirmation:string){
    try{
      await store.getState().writeNote(async()=>{
        const result=await post('/notebook/delete',{kind,id,confirmation});
        if(!result.deleted) throw new Error();
      });
      store.getState().afterDelete(kind,id);
    }catch{setError('删除未确认，请刷新核对后重新预览。');setPlan(undefined);}
  }
  return <div className="stack">
    {error && <Alert>{error}</Alert>}
    {!plan?<div><IconButton icon="clear" label={'删除'+names[kind]} disabled={busy} onClick={preview}/></div>:
      <section className="stack" aria-label="删除预览">
        <strong>永久删除{names[kind]}？</strong>
        <p>{plan.label}</p>
        {kind==='diary' && <p>保留原始经历，恢复按日展示。</p>}
        {kind==='task' && <p>保留所有原始经历。</p>}
        {kind==='tsp' && <p>同时移除以下任务中的引用。已有摘要和日记不会改写。</p>}
        {plan.affected.map(t=><div key={t.taskId}>{t.title||'未命名任务'} · {t.covered?'已摘要':'待摘要'}{t.blocked?' · 将失去必要来源，禁止删除':''}</div>)}
        {plan.links.length>0 && <p>将解除 {plan.links.length} 条关联，保留关联笔记。</p>}
        {plan.revisions>0 && <p>同时删除 {plan.revisions} 条修订历史。</p>}
        <div className="actions">
          <Button disabled={busy} variant="outline" onClick={()=>setPlan(undefined)}>取消</Button>
          {plan.confirmation && <Button disabled={busy} onClick={()=>void confirm(plan.confirmation!)}>确认永久删除</Button>}
        </div>
      </section>}
  </div>;
}
