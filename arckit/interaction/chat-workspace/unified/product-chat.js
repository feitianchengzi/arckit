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
  const draft = () => ({value:'',ref:false,open:true});
  const product = (name,stage) => ({name,stage,full:false,target:'new',new:draft(),thread:draft(),messages:[],scroll:{}});
  const a = product('阅读器','Feedback'), b = product('笔记','Automation');
  let current = a;
  const stages = {Idea:'把读者收藏的文章带到离线场景。',Work:'待办 #15 · 修复离线缓存',Automation:'等待确认 · 是否保留下载记录？',Release:'1.4.2 · 已发布离线缓存修复',Operations:'根据已发布的修复整理更新说明。',Feedback:'反馈 #28 · 断网时无法打开已收藏的文章。'};
  function navigate(update) {
    current.scroll[current.stage] = current.full ? current.scroll[current.stage] : el('body').scrollTop;
    update();
    render();
  }
  function render() {
    const p = current, d = p[p.target], body = el('body'), rail = el('rail'), reply = el('reply');
    for (const id of ['a','b']) el(id).setAttribute('aria-current',String((id==='a'?a:b)===p));
    el('thread').setAttribute('aria-current',String(p.full));
    el('heading').textContent = p.name + ' / ' + (p.full?'反馈分析':p.stage);
    body.replaceChildren(); rail.replaceChildren(); reply.replaceChildren();
    if (p.full) {
      button(rail,'‹ 返回 ' + p.stage,()=>navigate(()=>p.full=false));
      text(rail,'待办详情 · Auto · 执行记录 · 协同 · 文件 · Git');
      p.messages.forEach(message=>text(body,message));
    } else {
      text(rail,'定时任务 · 生命周期');
      for (const stage of Object.keys(stages)) {
        button(rail,stage,()=>navigate(()=>p.stage=stage)).setAttribute('aria-current',String(stage===p.stage));
      }
      text(body,stages[p.stage]);
      if (p.stage==='Feedback') button(body,'＋ 引用反馈',()=>{d.ref=true; render();});
      if (p.stage==='Automation' && p===b) button(body,'保留下载记录',()=>{
        el('b').textContent='笔记 · 已完成 1';
        stages.Automation='已处理 · 保留下载记录';
        render();
      });
      if (p.target==='thread' && p.messages.length) {
        if (d.open) text(reply,p.messages.at(-1));
        button(reply,d.open?'收起回复':'查看回复',()=>{d.open=!d.open;render();});
        button(reply,'完整对话',()=>navigate(()=>p.full=true));
      }
    }
    el('destination').value=p.target;
    el('destination').disabled=p.full;
    el('chip').hidden=!d.ref;
    el('draft').value=d.value;
    body.scrollTop=p.full?body.scrollHeight:p.scroll[p.stage]||0;
  }
  el('draft').oninput=e=>current[current.target].value=e.target.value;
  el('destination').onchange=e=>navigate(()=>current.target=e.target.value);
  el('chip').onclick=()=>{current[current.target].ref=false;render();};
  el('a').onclick=()=>navigate(()=>current=a);
  el('b').onclick=()=>navigate(()=>current=b);
  el('newChat').onclick=()=>navigate(()=>{current.full=false;current.target='new';});
  el('thread').onclick=()=>navigate(()=>{current.full=true;current.target='thread';});
  document.querySelector('form').onsubmit=e=>{
    e.preventDefault();
    const p=current, d=p[p.target];
    if (!d.value.trim()) return;
    p.messages.push('你 · '+d.value, d.ref?'AI · 反馈 #28 对应待办 #15。1.4.2 已发布修复，建议核对离线复现结果。':'AI · 已记录关于 '+p.stage+' 的问题。');
    p[p.target]=draft();
    p.target='thread';
    p.thread.open=true;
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
