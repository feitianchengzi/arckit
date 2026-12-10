/* Sample state for the Release interaction prototype. No business operations are called. */
(() => {
  const {esc, save, state} = GlobalContext;
  const methods = [
    {id:'package', name:'生成 macOS 安装包', target:'本机产物', type:'命令行'},
    {id:'preview', name:'部署测试环境', target:'本机预览', type:'Agent'},
    {id:'channel', name:'提交测试渠道', target:'内部渠道', type:'Agent'}
  ];
  const states = {
    running:'运行中', completed:'执行结束', awaiting:'执行结束 · 交付待核验',
    failed:'执行失败', interrupted:'执行中断', stopped:'已停止'
  };
  const samples = [
    {id:'preview', run:'preview-stopped', status:'completed', availability:'预览已停止'},
    {id:'package', run:'package-missing', status:'completed', availability:'原路径未找到产物'},
    {id:'package', run:'package-failed', status:'failed', availability:''},
    {id:'channel', run:'channel-interrupted', status:'interrupted', availability:''}
  ];
  const filters = {};
  const history = () => state.releasePreviewV2 ??= {};
  const records = project => history()[project] ??= samples.map(sample => ({
    ...sample, ...methods.find(method => method.id === sample.id), version:'1.0'
  }));
  const resultLabels = {package:'在 Finder 中显示', preview:'打开预览', channel:'查看渠道记录'};
  const label = selected => GlobalContext.projects.find(project => project.id === selected)?.name || '';
  const button = (name, id, title) => `<button type="button" data-${name}="${esc(id)}">${esc(title)}</button>`;

  function result(record) {
    if (record.availability) return `<span>${esc(record.availability)}</span>`;
    return record.hasResult ? button('release-result', record.run, resultLabels[record.id]) : '';
  }

  function content(projects, selected) {
    const project = projects.find(item => item.id === selected);
    const filter = filters[selected] || '';
    const runs = project ? records(selected).filter(run => !filter || run.id === filter) : [];
    const pending = runs.filter(run => ['running','awaiting'].includes(run.status));
    const finished = runs.filter(run => !pending.includes(run));
    const list = items => items.map(run => `<article class="release-preview-row">
      <div><strong>${esc(run.name)}</strong><small>${esc(run.target)} · ${esc(states[run.status])}</small></div>
      <div class="release-preview-actions">${result(run)}${button('release-detail', run.run, '查看运行')}</div>
    </article>`).join('');
    return `<div class="release-preview">
      <nav class="gc-object-list" aria-label="产品">
        ${projects.map(item => `<button data-object="${esc(item.id)}" aria-current="${item.id === selected}">${esc(item.name)}</button>`).join('')}
      </nav>
      <section class="gc-object-detail" aria-label="发布">
      ${!project ? '<p>选择产品后查看发布方式和发布记录。</p>' : `
        <h2>${esc(project.name)}</h2>
        <section aria-label="发布方式">
          <header class="release-preview-row"><h3>发布方式</h3><a href="../chat-workspace/default.html">在 Chat 中维护</a></header>
          ${methods.map(method => `<article class="release-preview-row">
            <div><strong>${esc(method.name)}</strong><small>${esc(method.target)}</small></div>
            ${button('release-start', method.id, '发布')}
          </article>`).join('')}
        </section>
        <section aria-label="发布记录">
          <header class="release-preview-row"><h3>发布记录</h3>
            <label>发布方式 <select data-release-filter><option value="">全部</option>
              ${methods.map(method => `<option value="${method.id}" ${filter === method.id ? 'selected' : ''}>${esc(method.name)}</option>`).join('')}
            </select></label>
          </header>
          ${pending.length ? `<h4>进行中与待处理</h4>${list(pending)}` : ''}
          ${list(finished)}
          ${runs.length ? '' : '<p>暂无发布记录。</p>'}
        </section>
      `}</section>
      <dialog data-release-dialog></dialog>
    </div>`;
  }

  function bind(root, selected, render) {
    if (!label(selected)) return;
    const dialog = root.querySelector('[data-release-dialog]');
    const action = (selector, handler) => root.querySelectorAll(selector).forEach(element => {
      element.onclick = () => handler(element);
    });
    const find = id => records(selected).find(run => run.run === id);
    const reopen = id => root.closest('main')?.querySelector(`[data-release-detail="${id}"]`);
    function open(markup, trigger) {
      dialog.innerHTML = markup;
      dialog.onclose = () => trigger?.focus();
      dialog.showModal();
    }
    const dismiss = '<form method="dialog"><button>关闭</button></form>';
    function prepare(method, trigger, prior) {
      open(`<form data-release-form>
        <h3>${esc(method.name)}</h3>
        <p>${esc(label(selected))} · ${esc(method.target)} · ${esc(method.type)}</p>
        <p>代码来源 · main / 01ab23c</p>
        <label>版本 <input name="version" value="${esc(prior?.version || '')}" required autofocus></label>
        ${prior?.status === 'awaiting' ? '<label><input type="checkbox" required> 已核对上次渠道结果</label>' : ''}
        <div class="release-preview-actions"><button type="button" data-cancel>取消</button><button>确认发布</button></div>
      </form>`, trigger);
      dialog.querySelector('[data-cancel]').onclick = () => dialog.close();
      dialog.querySelector('form').onsubmit = event => {
        event.preventDefault();
        const run = `run-${Date.now()}-${records(selected).length}`;
        records(selected).unshift({...method, run, version:event.target.elements.version.value, status:'running'});
        filters[selected] = '';
        save();
        dialog.close();
        render();
        reopen(run)?.focus();
      };
    }
    function details(record, trigger) {
      open(`<h3>${esc(record.name)}</h3><p>${esc(states[record.status])}</p>
        <p>${esc(record.target)} · ${esc(record.version)} · main / 01ab23c</p>
        <details><summary>运行日志</summary><pre>模拟运行 ${esc(record.run)}</pre></details>
        ${record.type === 'Agent' ? '<details><summary>打开本次 Agent 会话</summary><p>部署步骤与本次运行相关消息（模拟）</p></details>' : ''}
        ${record.status === 'running' ? '<button data-observe>查看模拟结果</button><button data-stop>停止运行</button>' : '<button data-retry>重新准备</button>'}
        ${dismiss}`, trigger);
      dialog.querySelector('[data-observe]')?.addEventListener('click', () => {
        record.status = record.id === 'channel' ? 'awaiting' : 'completed';
        record.hasResult = true;
        save();
        dialog.close();
        render();
        reopen(record.run)?.focus();
      });
      dialog.querySelector('[data-stop]')?.addEventListener('click', () => {
        record.status = 'stopped';
        save();
        dialog.close();
        render();
        reopen(record.run)?.focus();
      });
      dialog.querySelector('[data-retry]')?.addEventListener('click', () => {
        dialog.close();
        prepare(methods.find(method => method.id === record.id), trigger, record);
      });
    }
    action('[data-release-start]', trigger => prepare(methods.find(method => method.id === trigger.dataset.releaseStart), trigger));
    action('[data-release-detail]', trigger => details(find(trigger.dataset.releaseDetail), trigger));
    action('[data-release-result]', trigger => {
      const record = find(trigger.dataset.releaseResult);
      open(`<h3>${esc(resultLabels[record.id])}</h3><p>${esc(record.name)} · ${esc(record.version)}（模拟结果）</p>${dismiss}`, trigger);
    });
    root.querySelector('[data-release-filter]').onchange = event => {
      filters[selected] = event.target.value;
      render();
      root.querySelector('[data-release-filter]')?.focus();
    };
  }

  window.ReleasePreview = {content, bind};
})();
