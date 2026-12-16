import {productReceipt} from './conversation-surface.mjs';
// Product questions have their own per-window drafts. Reading a reply must never
// select a session in the ordinary Chat coordinator.
export function createProductConversation({api, scope, expand, restore, refreshList}) {
  const root = document.querySelector('#productConversation');
  const find = selector => root.querySelector(selector);
  const target = find('select'), input = find('textarea'), send = find('form button');
  const reply = find('[data-reply]'), status = find('[role=status]');
  const toggle = find('[data-toggle]'), full = find('[data-expand]'), add = find('[data-reference]');
  const back = document.querySelector('#returnToProduct');
  const products = new Map();
  let shown, navigation, timer;
  const belongs = (session, s) => session.project_id === s.workspace &&
    (!session.remote_project_id || String(session.remote_project_id) === s.product);
  function current() {
    const s = scope();
    const key = JSON.stringify([s.account,s.product,s.workspace]);
    if (!products.has(key)) products.set(key,{id:'', drafts:new Map()});
    const product = products.get(key);
    const id = product.id;
    const sessions = s.sessions.filter(item => belongs(item,s));
    const session = sessions.find(item => item.id === id);
    if (!product.drafts.has(id)) product.drafts.set(id,{
      text:'', refs:[], task:String(session?.task_id || ''), open:true, version:0
    });
    return {...s,key,bucket:product,id,session,sessions,draft:product.drafts.get(id)};
  }
  function invalidate(draft) {
    draft.version++;
    Object.assign(draft,{reply:'',cards:'',state:'',unavailable:true,error:'会话不可用或关联已变化，请重新选择。'});
  }
  function update(snapshot,s) {
    const {draft,id} = s;
    const session = snapshot.sessions.find(x => x.id === id && belongs(x,s));
    if ((snapshot.account_scope != null && snapshot.account_scope !== s.account) ||
        snapshot.selected_session_id !== id || !session || String(session.task_id || '') !== draft.task) {
      invalidate(draft);
      return;
    }
    const messages = snapshot.messages.filter(m => ['user','assistant'].includes(m.role) && m.content);
    draft.reply = messages.slice(-2).map(m => (m.role === 'user' ? '你 · ' : 'AI · ') + m.content).join('\n');
    const lastUser = snapshot.messages.findLastIndex(m => m.role === 'user');
    draft.cards = snapshot.messages.slice(lastUser + 1).map(({native_result:r}) => {
      if (!r) return '';
      if (r.product_action && String(r.project_id) === s.product) return productReceipt(r);
      if (r.action === 'publication.start' && String(r.project_id) === s.product)
        return productReceipt({...r,status:'recorded'});
      if (r.task?.id && String(r.task.remote_project_id) === s.product)
        return productReceipt({action:'task.' + r.action,task_id:r.task.id,project_id:s.product,status:'completed'});
      return '';
    }).join('');
    draft.unavailable = false;
    draft.state = session.status;
    draft.error = session.error || '';
    if (session.status === 'failed' && draft.last && session.retry_client_request_id === draft.last.request && !draft.text) Object.assign(draft,draft.last);
  }
  async function refresh(s) {
    const version = ++s.draft.version;
    try {
      const snapshot = await api.chatSnapshot({session_id:s.id});
      if (version !== s.draft.version) return;
      update(snapshot,s);
    } catch (e) {
      if (version !== s.draft.version) return;
      invalidate(s.draft);
      s.draft.error = e.message;
    }
    if (current().draft === s.draft) render();
  }
  function changed(event) {
    const s = current();
    if (root.hidden || !s.id || s.draft.detached || (event.session_id && event.session_id !== s.id) || timer) return;
    timer = setTimeout(() => { timer = null; if (!root.hidden && current().draft === s.draft) void refresh(s); },100);
  }
  function render() {
    const s = current();
    const {draft:d,session,id,reference} = s;
    back.hidden = !navigation || navigation.key !== s.key || navigation.id !== s.chatId || !s.inChat;
    root.hidden = !s.stage || !s.product || !s.account || (!s.workspace && s.stage === 'idea');
    const detached = id && (!session || d.task !== String(session.task_id || ''));
    if (detached) invalidate(d);
    const reconnected = d.detached && !detached;
    d.detached = Boolean(detached);
    if (root.hidden) {
      shown = null;
      reply.textContent = '';
      const cards = find('[data-results]');
      cards.replaceChildren();
      cards._markup = '';
      return;
    }
    const switched = shown !== d;
    shown = d;
    if (switched || reconnected) {
      clearTimeout(timer);
      timer = null;
      if (id && !detached && !d.busy) void refresh(s);
    }
    const items = [['','新对话 · 不建待办'],...s.sessions.map(x => [x.id,
      (x.task_id ? '待办 #' + x.task_id + ' · ' : '') + x.title])];
    if (id && !session) items.push([id,'当前会话不可用']);
    const signature = JSON.stringify(items);
    if (target.dataset.options !== signature) {
      target.replaceChildren(...items.map(([value,label]) => new Option(label,value)));
      target.dataset.options = signature;
    }
    target.value = id;
    if (input.value !== d.text) input.value = d.text;
    input.readOnly = !!d.busy;
    full.hidden = !id;
    full.disabled = Boolean(detached || d.unavailable);
    add.hidden = !reference || d.refs.some(r => r.kind === reference.kind && r.id === reference.id);
    add.textContent = reference ? '+ 引用 ' + reference.label : '';
    add.disabled = !!d.busy || d.refs.length >= 30;
    find('[data-refs]').replaceChildren(...d.refs.map(ref => {
      const chip = document.createElement('button');
      chip.textContent = ref.label + ' ×';
      chip.disabled = !!d.busy;
      chip.onclick = () => { d.refs = d.refs.filter(r => r !== ref); d.request = ''; render(); };
      return chip;
    }));
    const cards = find('[data-results]');
    if (cards._markup !== d.cards) {
      cards.innerHTML = d.cards || '';
      cards._markup = d.cards;
    }
    cards.hidden = !d.open || !d.cards;
    toggle.hidden = !d.reply && !d.cards;
    toggle.textContent = d.open ? '收起回复' : '查看回复';
    reply.hidden = !d.open || !d.reply;
    if (reply.textContent !== (d.reply || '')) {
      const follow = switched || reply.scrollHeight - reply.scrollTop - reply.clientHeight < 8;
      reply.textContent = d.reply || '';
      if (follow) reply.scrollTop = reply.scrollHeight;
    }
    const problem = !s.workspace ? '请先绑定工作区，输入会保留。' :
      (detached || d.unavailable) ? '发送目标已变化，请重新选择。' :
      session?.execution?.mode === 'automation' ? 'Auto 正在执行，请打开完整对话查看。' :
      ['starting','running','waiting_approval','interrupting'].includes(d.state || session?.status) ? '处理中，可在完整对话查看进度与确认请求。' : '';
    status.textContent = d.busy ? '发送中…' : problem || d.error || '';
    send.disabled = Boolean(problem || d.busy || !d.text.trim());
    send.textContent = d.error && d.request ? '重试' : '发送';
  }
  input.oninput = () => {
    if (current().draft !== shown) return render();
    Object.assign(shown,{text:input.value,request:'',last:null,error:''});
    render();
  };
  target.onchange = () => { current().bucket.id = target.value; render(); };
  add.onclick = () => {
    const s = current();
    if (s.draft !== shown || !s.reference) return;
    shown.refs.push(s.reference);
    shown.request = '';
    render();
  };
  toggle.onclick = () => { shown.open = !shown.open; render(); };
  full.onclick = async () => {
    const s = current();
    navigation = s;
    try { await expand(s); }
    catch (error) { s.draft.error = error.message; render(); }
  };
  back.onclick = () => {
    if (!back.hidden && navigation?.key === current().key) restore(navigation);
    navigation = null;
    render();
  };
  find('form').onsubmit = async event => {
    event.preventDefault();
    const s = current(), d = s.draft;
    if (send.disabled || d !== shown || !s.stage) return;
    d.busy = true;
    d.last = null;
    d.version++;
    d.request ||= crypto.randomUUID();
    const last = {request:d.request, text:d.text, refs:d.refs};
    render();
    try {
      const result = await api.sendChatMessage({
        client_request_id:d.request, text:d.text, session_id:s.id, project_id:s.workspace,
        product_context:{account:s.account,product_id:s.product,stage:s.stage,task_id:d.task},
        native_context:{capability:null,refs:d.refs}
      });
      const id = result.selected_session_id;
      if (!id || (s.id && id !== s.id) || !result.sessions.some(x => x.id === id && belongs(x,s)) ||
          (result.account_scope != null && result.account_scope !== s.account)) throw Error('未能核对发送目标，请重试。');
      if (!s.id) {
        s.bucket.drafts.delete('');
        s.bucket.drafts.set(id,d);
        if (!s.bucket.id) s.bucket.id = id;
      }
      Object.assign(d,{last,request:'',text:'',refs:[],open:true});
      update(result,{...s,id});
      refreshList();
      void refresh({...s,id});
    } catch (error) {
      d.error = error.message;
    } finally {
      d.busy = false;
      render();
    }
  };
  return {render,changed};
}
