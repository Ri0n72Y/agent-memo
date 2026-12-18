// Browser entry uses the DSH loader's React instance and no Host modules.
window.__ModuleLoader__.load({id:'dsh-agent-memo',factory(require) {
  const {createElement:h,useEffect,useState,useRef} = require('react')

  const inject = ['slots','sidebarRightTabs']
  const button = (label,onClick,disabled=false) => h('button',{type:'button',onClick,disabled,title:label},label)
  const paragraph = text => h('p',{style:{whiteSpace:'pre-wrap',overflowWrap:'anywhere',margin:'8px 0'}},text)

  function Draft({draft,call,refresh}) {
    const [value,setValue]=useState(draft.summary)
    const [version,setVersion]=useState(draft.version)
    const [busy,setBusy]=useState(false)
    const [error,setError]=useState('')
    const [editing,setEditing]=useState(draft.state==='editing')
    const local=useRef(false)
    const localKey='memo:'+version
    useEffect(()=>{
      if (draft.state==='editing') {
        const copy=sessionStorage.getItem(localKey)
        if (copy!==null) {local.current=true;setValue(copy)}
      }
    },[localKey])
    useEffect(()=>{
      if (!local.current) {
        setVersion(draft.version)
        setValue(draft.summary)
        setEditing(draft.state==='editing')
      }
    },[draft.version,draft.state])
    async function run(action) {
      if (busy) return
      setBusy(true)
      setError('')
      try {
        const request = (action,v) => call({action,turn:draft.turn,version:v,summary:value})
        let v=version
        if (action==='edit' || (action==='save' && value!==draft.summary)) {
          const next=await request('edit',v)
          sessionStorage.removeItem(localKey)
          v=next.version
          setVersion(v)
          setEditing(true)
          local.current=true
        }
        if (action!=='edit') {
          await request(action,v)
          sessionStorage.removeItem(localKey)
        }
        await refresh()
      } catch { setError('操作未确认，请核对已有记录。草稿需保留时请先复制正文。') }
      finally { setBusy(false) }
    }
    return h('article',{style:{padding:12,border:'1px solid currentColor',borderRadius:12}},
      h('strong',null,'第 '+draft.turn+' 轮 · '+(draft.state==='check'?'待核对':editing?'编辑中':
        draft.state==='saving'?'正在保存':'将于 '+new Date(draft.due).toLocaleTimeString()+' 自动保存')),
      editing ? h('textarea',{value,placeholder:'未生成摘要，请手动填写本轮经历。',rows:8,'aria-label':'TSP 正文',disabled:busy,
        style:{width:'100%',resize:'vertical'},onChange:e=>{setValue(e.target.value);sessionStorage.setItem(localKey,e.target.value)}}) : paragraph(value),
      error && h('p',{role:'alert'},error),
      h('div',{style:{display:'flex',gap:10}},
        !editing && button('编辑',()=>run('edit'),busy),
        button('保存',()=>run('save'),busy||draft.state==='saving'||!value.trim()),
        button('放弃草稿',()=>run('discard'),busy||draft.state==='saving')))
  }

  function Panel({call}) {
    const [data,setData]=useState()
    const [error,setError]=useState('')
    const serial=useRef(0)
    const reading=useRef(false)
    async function refresh(force=false) {
      const request=++serial.current
      reading.current=true
      try {
        const next=await call({action:'list',force})
        if (request===serial.current) {setData(next);setError(next.offline?'无法连接 Memo，仍可编辑本地草稿。':'')}
      } catch { if (request===serial.current) setError('会话记忆暂时不可用。') }
      finally { if (request===serial.current) reading.current=false }
    }
    useEffect(()=>{
      void refresh()
      const timer=setInterval(()=>{if (!document.hidden && !reading.current) void refresh()},5000)
      return ()=>{clearInterval(timer);serial.current++}
    },[call])
    async function compress() {
      try { await call({action:'compress'}); await refresh() }
      catch { setError('摘要生成失败。') }
    }
    return h('section',{style:{height:'100%',overflow:'auto',padding:16,display:'grid',gridTemplateColumns:'minmax(0,1fr)',alignContent:'start',gap:12}},
      h('header',null,h('strong',null,'会话记忆'), ' ',button('刷新',()=>refresh(true))),
      error && h('div',{role:'alert'},error),
      data && [...data.drafts].sort((a,b)=>b.turn-a.turn).map(draft=>h(Draft,{key:draft.turn,draft,call,refresh})),
      h('details',{open:true},h('summary',null,'压缩摘要'),
        paragraph(data?.summary || '暂无摘要'),button(data?.updating?'生成中':'更新摘要',compress,!data||data.updating)),
      h('strong',null,'已保存的 TSP · '+(data?.records.length??0)),
      data && [...data.records].reverse().map(r=>h('article',{key:r.turnId},
        h('small',null,'第 '+r.turn+' 轮'),paragraph(r.summary))))
  }

  function apply(ctx) {
    const key='dsh-agent-memo'
    ctx.effect(()=>ctx.sidebarRightTabs.register({
      id:key,kind:'memo',title:()=> '会话记忆',
      guide:[{id:'open',order:35,title:()=> '会话记忆',description:()=> '查看本会话的 TSP 和压缩摘要'}],
    }))
    ctx.effect(()=>ctx.slots.inject('sidebar.right.pane.tab',()=>ctx.slots.register({
      name:'sidebar.right.pane.tab',key,
      inject:sessionId=>({
        memoId:sessionId,
        call:async payload=>{
          const response=await fetch(new URL('api/agent-memo/session',document.baseURI),{
            method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',
            body:JSON.stringify({...payload,id:'dsh:'+sessionId}),signal:AbortSignal.timeout(100000),
          })
          if (!response.ok) throw Error('Memo unavailable')
          return response.json()
        },
      }),
    },({memoId,call})=>h(Panel,{key:memoId,call}))))
  }
  return {inject,apply}
}})
