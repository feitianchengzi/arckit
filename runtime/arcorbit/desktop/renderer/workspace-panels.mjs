// Keep one live inspector and one stage list. Moving the existing nodes preserves
// listeners, drafts and the editor when the surrounding layout changes.
export function createWorkspacePanels({select, create, resume}) {
  const byId = id => document.getElementById(id);
  const stages = byId('productWorkspaceStages');
  const panel = byId('chatDetailsPanel');
  const home = panel.parentElement;
  const drawer = byId('productWorkspaceDetail');
  const nav = document.createElement('div');
  nav.className = 'workspace-stage-list';
  nav.append(...Array.from(stages.children).slice(1));
  panel.append(nav);
  const bar = panel.querySelector('.workspace-tools');
  byId('workspaceProduct').onclick = () => select('product');
  byId('workspaceConversation').onclick = () => select('detail');
  const empty = document.createElement('div');
  empty.className = 'workspace-empty';
  empty.innerHTML = '<p></p><button class="secondary-button" type="button">新对话</button><button class="text-button" type="button">打开最近对话</button>';
  empty.children[1].onclick = create;
  empty.children[2].onclick = resume;
  panel.append(empty);
  function placeBar() {
    const target = drawer.hidden ? panel : drawer;
    byId('productStagesClose').hidden = !drawer.hidden || panel.parentElement !== stages;
    if (bar.parentElement !== target) target.prepend(bar);
  }
  new MutationObserver(placeBar).observe(drawer, {attributes:true, attributeFilter:['hidden']});
  return ({product, mode, bound, canCreate, linked, recent, title}) => {
    const target = product ? stages : home;
    if (panel.parentElement !== target) target.append(panel);
    const tool = mode === 'files' || mode === 'git';
    const chat = !tool && mode !== 'product';

    const unavailable = tool && !bound || chat && !linked;
    panel.classList.toggle('workspace-unavailable', unavailable);
    nav.hidden = mode !== 'product';
    byId('conversationOverview').hidden = unavailable || mode !== 'detail';
    byId('conversationList').hidden = unavailable || !['auto','consultation'].includes(mode);
    byId('workspaceConversation').title = title;
    empty.hidden = !unavailable;
    empty.firstElementChild.textContent = !bound ? '请先选择已绑定本地工作区的产品。' : canCreate || recent ? '当前产品尚未打开对话。' : '请将产品加入当前工作集后新建对话。';
    empty.children[1].hidden = !canCreate;
    empty.children[2].hidden = !recent;
    byId('workspaceProduct').setAttribute('aria-pressed', String(mode === 'product'));
    byId('workspaceConversation').setAttribute('aria-pressed', String(chat));
    const close = product ? byId('productStagesClose') : byId('chatDetailsClose');
    if (bar.lastElementChild !== close) bar.append(close);
    byId('productStagesClose').hidden = !product || !drawer.hidden;
    byId('chatDetailsClose').hidden = product;
    placeBar();
  };
}
