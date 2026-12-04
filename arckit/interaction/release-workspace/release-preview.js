/* Local samples exercise Release without invoking commands or Agents. */
(() => {
  const {esc, save} = GlobalContext;
  const definitions = [{id:'review',name:'客户验收包',target:'本机产物'}, {id:'team',name:'团队验证',target:'内部渠道'}];
  const history = () => GlobalContext.state.releasePreview ??= {};
  const filters = {};
  const drafts = {};
  let side = 'overview';

  function content(projects, selected) {
    const project = projects.find(item => item.id === selected);
    const runs = history()[selected] || [];
    const filter = filters[selected] || '';
    const navigation = GlobalContext.state.project === 'all' ? [{id:'all', name:'全部项目'}, ...projects] : projects;
    return `
      <div class="release-preview">
        <nav class="gc-object-list" aria-label="项目">
          <h2>项目</h2>
          ${navigation.map(item => `<button data-object="${esc(item.id)}" aria-current="${item.id === selected}">${esc(item.name)}</button>`).join('')}
        </nav>
        <section class="gc-object-detail" aria-label="项目详情">
          ${project ? `
            <h2>${esc(project.name)}</h2>
            <h3>发布方式</h3>
            ${definitions.map(item => `<p><strong>${esc(item.name)}</strong> · ${esc(item.target)} <button data-release-run="${item.id}">运行</button></p>`).join('')}
            <a href="../chat-workspace/default.html">在 Chat 中维护</a>
            <h3>发布历史</h3>
            <label>发布方式<select data-release-filter>
              <option value="">全部</option>
              ${definitions.map(item => `<option value="${item.id}" ${item.id === filter ? 'selected' : ''}>${esc(item.name)}</option>`).join('')}
            </select></label>
            ${runs.map((run,index) => (!filter || run.id === filter) ? `
              <details data-preview-run="${index}">
                <summary>${esc(run.name)} · ${esc(run.result)}</summary>
                <p>目标 ${esc(run.target)} · 版本 ${esc(run.version)}</p>
                <button data-release-run="${run.id}" data-version="${esc(run.version)}">重新准备</button>
              </details>` : '').join('') || '<p>暂无发布记录。</p>'}
            <dialog data-release-dialog><form>
              <h2 data-release-title></h2><label>版本<input name="version" required></label>
              <p data-release-target></p><button type="button" data-release-close>取消</button><button>启动模拟</button>
            </form></dialog>` : '<h2>全部项目</h2><p>从左侧选择项目，查看发布方式与历史。</p>'}
        </section>
        <aside aria-label="发布辅助面板">
          <div class="release-preview-views">
            <button data-release-side="overview" aria-pressed="${side === 'overview' || !project}">概览</button>
            <button data-release-side="agent" aria-pressed="${side === 'agent' && !!project}" ${project ? '' : 'disabled'}>Agent</button>
          </div>
          ${!project ? '<p>选择项目后查看发布状态。</p>' : side === 'agent'
            ? `<h3>${esc(project.name)} · Agent</h3><label>会话草稿（模拟）<textarea data-release-draft>${esc(drafts[selected] || '')}</textarea></label>`
            : `<h3>发布动态</h3>${runs.slice(0,5).map((run,index) => `<button data-release-recent="${index}">${esc(run.name)} · ${esc(run.result)}</button>`).join('') || '<p>暂无发布记录。</p>'}`}
        </aside>
      </div>`;
  }

  function bind(root, selected, render) {
    for (const button of root.querySelectorAll('[data-release-side]')) {
      button.onclick = () => {
        side = button.dataset.releaseSide;
        render();
        root.querySelector('[data-release-side][aria-pressed="true"]')?.focus();
      };
    }
    root.querySelector('[data-release-draft]')?.addEventListener('input', event => {
      drafts[selected] = event.target.value;
    });
    const dialog = root.querySelector('[data-release-dialog]');
    if (!dialog) return;
    for (const button of root.querySelectorAll('[data-release-recent]')) {
      button.onclick = () => {
        filters[selected] = '';
        render();
        const details = root.querySelector(`[data-preview-run="${button.dataset.releaseRecent}"]`);
        details.open = true;
        details.querySelector('summary').focus();
      };
    }
    root.querySelector('[data-release-filter]').onchange = event => {
      filters[selected] = event.target.value;
      render();
      root.querySelector('[data-release-filter]')?.focus();
    };
    for (const button of root.querySelectorAll('[data-release-run]')) {
      button.onclick = () => {
        const definition = definitions.find(item => item.id === button.dataset.releaseRun);
        dialog.querySelector('[data-release-title]').textContent = definition.name;
        dialog.querySelector('[data-release-target]').textContent = definition.target;
        const form = dialog.querySelector('form');
        form.elements.version.value = button.dataset.version || '';
        form.onsubmit = event => {
          event.preventDefault();
          const result = definition.id === 'review' ? '产物已确认（模拟）' : '等待外部核验（模拟）';
          (history()[selected] ??= []).unshift({...definition, version:form.elements.version.value, result});
          save();
          dialog.close();
          render();
          root.querySelector('[data-release-filter]')?.focus();
        };
        dialog.querySelector('[data-release-close]').onclick = () => dialog.close();
        dialog.onclose = () => button.focus();
        dialog.showModal();
      };
    }
  }

  window.ReleasePreview = {content, bind};
})();
