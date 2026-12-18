(() => {
  const el = id => document.getElementById(id);
  const text = (parent, value) => {
    const p = document.createElement('p');
    p.textContent = value;
    parent.append(p);
  };
  function button(parent,label,action) {
    const node = document.createElement('button');
    node.textContent = label;
    node.onclick = action;
    parent.append(node);
    return node;
  }
  function product(name,stage,title) {
    return {name,stage,title,tool:"产品",pages:new Set([stage]),pins:new Set(),page:stage,full:false,thread:{messages:[],draft:''},fresh:{messages:[],draft:''},scroll:{}};
  }
  const a=product('阅读器','Feedback','反馈分析'), b=product('笔记','Automation','下载记录');
  const context=window.GlobalContext;
  const requested=new URLSearchParams(location.search).get('workTask');
  const work=context.state.pageObjects?.Work?.find(item=>item.id===requested && context.includes(item.project));
  if (work) {
    a.name=context.projects.find(item=>item.id===work.project)?.name || a.name;
    el('a').textContent=a.name;
    a.title=work.name;
    a.stage='Work';
    a.pages=new Set(['Work',a.title]);
    a.page=a.title;
    a.full=true;
    a.tool='对话';
  }
  let current = a;
  const stages = {Idea:'把读者收藏的文章带到离线场景。',Work:'待办 #15 · 修复离线缓存',Automation:'等待确认 · 是否保留下载记录？',Release:'1.4.2 · 已发布离线缓存修复',Operations:'根据已发布的修复整理更新说明。',Feedback:'反馈 #28 · 断网时无法打开已收藏的文章。',定时任务:'每周一汇总产品反馈。'};
  function navigate(update) {
    current.scroll[current.stage] = current.full ? current.scroll[current.stage] : el('body').scrollTop;
    update();
    render();
  }
  function kind(product,page) {
    if (page===product.title || page==='新对话') return 'chat';
    if (Object.hasOwn(stages,page)) return 'product';
    if (page.startsWith('待办 #') || page.startsWith('Auto · ') || page.startsWith('协同 · ')) return 'detail';
    return page.startsWith('Git · ') ? 'git' : 'file';
  }
  function open(page,tool) {
    navigate(()=>{
      const p=current;
      p.page=page;
      if (!p.pins.has(page)) {
        for (const old of p.pages) {
          if (old!==page && !p.pins.has(old) && kind(p,old)===kind(p,page)) p.pages.delete(old);
        }
      }
      p.pages.add(page);
      p.full=page===p.title || page==='新对话';
      p.newChat=page==='新对话';
      if (stages[page]) p.stage=page;
      if (tool) { p.tool=tool; p.list=''; }
    });
  }
  function render() {
    const p=current, body=el('body'), rail=el('rail');
    const linked=p===a && work;
    const taskPage=linked?'待办 #'+work.id:'待办 #15';
    el('a').setAttribute('aria-current',String(p===a));
    el('b').setAttribute('aria-current',String(p===b));
    el('thread').textContent=p.title;
    el('thread').setAttribute('aria-current',String(p.full));
    el('heading').textContent=p.name+' / '+p.page;
    body.replaceChildren();
    rail.replaceChildren();
    el('tools').replaceChildren();
    el('tabs').replaceChildren();
    for(const tool of ['产品','对话','文件','Git']) {
      button(el('tools'),tool,()=>{p.tool=tool;p.list='';render();}).setAttribute('aria-current',String(p.tool===tool));
    }
    for(const page of p.pages) {
      button(el('tabs'),page,()=>open(page)).setAttribute('aria-current',String(page===p.page));
      const pinned=p.pins.has(page);
      const pin=button(el('tabs'),pinned?'取消钉住':'钉住',()=>{
        if(pinned) {p.pins.delete(page);open(page);}
        else {p.pins.add(page);render();}
      });
      pin.setAttribute('aria-label',pin.textContent+' '+page);
      pin.setAttribute('aria-pressed',String(pinned));
      button(el('tabs'),'×',()=>{p.pins.delete(page);p.pages.delete(page);if(page===p.page)open([...p.pages].at(-1)||p.stage);else render();}).setAttribute('aria-label','关闭 '+page);
    }
    if(p.tool==='产品') {
      button(rail,'定时任务',()=>open('定时任务')).setAttribute('aria-current',String(p.page==='定时任务'));
      text(rail,'生命周期');
      for(const stage of Object.keys(stages).filter(name=>name!=='定时任务')) button(rail,stage,()=>open(stage)).setAttribute('aria-current',String(stage===p.page));
    } else if(p.tool==='对话') {
      const entry=(label,page)=>button(rail,label,()=>open(page));
      const more=(label,list)=>button(rail,label,()=>{p.list=list;render();});
      if (p.list) {
        more('‹ 对话概览','');
        text(rail,p.list);
        if (p.list==='执行记录') entry('已完成 · 验证离线缓存','Auto · 验证');
        else entry('收到 · 离线阅读范围','协同 · 离线阅读');
      } else {
        text(rail,'待办');
        entry(linked?'#'+work.id+' '+work.name:'#15 修复离线缓存',taskPage);
        text(rail,'Auto 执行');
        entry('已完成 · 验证离线缓存','Auto · 验证');
        more('执行记录 ›','执行记录');
        text(rail,'同事协同');
        entry('离线阅读范围','协同 · 离线阅读');
        more('全部协同 ›','全部协同');
      }
    } else {
      const name=p.tool==='文件'?'README.md':'Git · README.md';
      button(rail,name,()=>open(name));
    }
    document.querySelector('footer').hidden=!p.full;
    if(p.full) {
      const thread=p.newChat?p.fresh:p.thread;
      thread.messages.forEach(message=>text(body,message));
      el('draft').value=thread.draft;
    } else if(!stages[p.page]) {
      const pages={'待办 #15':'修复离线缓存\n断网后也能打开已收藏文章。\n\n评论与附件\n已补充断网场景。','Auto · 验证':'验证完成\n已确认离线时可打开收藏文章。','协同 · 离线阅读':'同事回复\n本次仅覆盖已收藏文章。'};
      if (linked && p.page===taskPage) {
        text(body,context.state.drafts['Work:'+work.id] || work.name);
        text(body,'评论与附件');
        const draft=document.createElement('textarea');
        draft.setAttribute('aria-label','评论草稿');
        draft.value=context.state.drafts['comment:'+work.id] || '';
        draft.oninput=()=>{context.state.drafts['comment:'+work.id]=draft.value;context.save();};
        body.append(draft);
      } else text(body,pages[p.page] || (p.page.startsWith('Git')?'+ ':'')+p.name+' · 离线使用说明');
    } else {
      text(body,stages[p.stage]);
      if (p.stage==='Automation' && p===b) button(body,'保留下载记录',()=>{
        el('b').textContent='笔记 · 已完成 1';
        stages.Automation='已处理 · 保留下载记录';
        render();
      });
    }
    body.scrollTop=p.full?body.scrollHeight:p.scroll[p.stage]||0;
  }
  for (const [id,p] of [['a',a],['b',b]]) el(id).onclick=()=>{current=p;open(p.stage,'产品');};
  el('thread').onclick=()=>open(current.title,'对话');
  el('newChat').onclick=()=>open('新对话','对话');
  el('draft').oninput=e=>(current.newChat?current.fresh:current.thread).draft=e.target.value;
  document.querySelector('form').onsubmit=e=>{
    e.preventDefault();
    const thread=current.newChat?current.fresh:current.thread;
    if (!current.full || !thread.draft.trim()) return;
    thread.messages.push('你 · '+thread.draft,'AI · 已收到关于'+current.name+'的问题。');
    thread.draft='';
    render();
  };
  const split=el('split');
  const size=value=>{
    const height=Math.min(68,Math.max(25,value));
    document.body.style.setProperty('--split',height+'%');
    localStorage.setItem('arcorbit-demo-split',height);
  };
  size(Number(localStorage.getItem('arcorbit-demo-split'))||42);
  split.onpointerdown=e=>split.setPointerCapture(e.pointerId);
  split.onpointermove=e=>{if(split.hasPointerCapture(e.pointerId))size(e.clientY/innerHeight*100);};
  split.onkeydown=e=>{if(['ArrowUp','ArrowDown'].includes(e.key))size(Number(localStorage.getItem('arcorbit-demo-split'))+(e.key==='ArrowUp'?-5:5));};
  render();
})();
