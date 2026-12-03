/* Local samples exercise Release without invoking commands or Agents. */
(() => {
  const {esc, state, save} = GlobalContext;
  const definitions = [{id:'review',name:'客户验收包',target:'本机产物'}, {id:'team',name:'团队验证',target:'内部渠道'}];
  const history = state.releasePreview ??= {};
  const filters = {};

  function content(projects, selected) {
    const project = projects.find(item => item.id === selected);
    const runs = history[selected] || [];
    const filter = filters[selected] || '';
    return `<div class="gc-objects"><section class="gc-object-list" aria-label="项目">${projects.map(item => `<button data-object="${esc(item.id)}" aria-current="${item.id === selected}">${esc(item.name)}</button>`).join('')}</section>
      <section class="gc-object-detail">${project ? `<h2>发布方式</h2>${definitions.map(item => `<p><strong>${esc(item.name)}</strong> · ${esc(item.target)} <button data-release-run="${item.id}">运行</button></p>`).join('')}
      <a href="../chat-workspace/default.html">在 Chat 中维护</a><h2>发布历史</h2><label>发布方式<select data-release-filter><option value="">全部</option>${definitions.map(item => `<option value="${item.id}" ${item.id === filter ? 'selected' : ''}>${esc(item.name)}</option>`).join('')}</select></label>
      ${runs.filter(run => !filter || run.id === filter).map(run => `<details><summary>${esc(run.name)} · ${esc(run.result)}</summary><p>目标 ${esc(run.target)} · 版本 ${esc(run.version)}</p><button data-release-run="${run.id}" data-version="${esc(run.version)}">重新准备</button></details>`).join('') || '<p>暂无发布记录。</p>'}
      <dialog data-release-dialog><form><h2 data-release-title></h2><label>版本<input name="version" required></label><p data-release-target></p><button type="button" data-release-close>取消</button><button>启动模拟</button></form></dialog>` : '<p>请选择项目。</p>'}</section></div>`;
  }

  function bind(root, selected, render) {
    const dialog = root.querySelector('[data-release-dialog]');
    if (!dialog) return;
    root.querySelector('[data-release-filter]').onchange = event => {
      filters[selected] = event.target.value;
      render();
      root.querySelector('[data-release-filter]')?.focus();
    };
    root.querySelectorAll('[data-release-run]').forEach(button => {
      button.onclick = () => {
        const definition = definitions.find(item => item.id === button.dataset.releaseRun);
        dialog.querySelector('[data-release-title]').textContent = definition.name;
        dialog.querySelector('[data-release-target]').textContent = definition.target;
        const form = dialog.querySelector('form');
        form.elements.version.value = button.dataset.version || '';
        form.onsubmit = event => {
          event.preventDefault();
          const result = definition.id === 'review' ? '产物已确认（模拟）' : '等待外部核验（模拟）';
          (history[selected] ??= []).unshift({...definition, version:form.elements.version.value, result});
          save();
          dialog.close();
          render();
          root.querySelector('[data-release-filter]')?.focus();
        };
        dialog.showModal();
      };
    });
    dialog.querySelector('[data-release-close]').onclick = () => dialog.close();
  }

  window.ReleasePreview = {content, bind};
})();
