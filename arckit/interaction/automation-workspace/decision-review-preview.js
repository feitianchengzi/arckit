(() => {
  const context = window.GlobalContext;
  const page = document.getElementById('gc-page');
  const section = document.createElement('section');
  section.setAttribute('aria-labelledby', 'preview-decision-heading');
  section.innerHTML = `<h2 id="preview-decision-heading" tabindex="-1">待复核的 Auto 决策</h2>
    <p role="status"></p><div class="gc-object-detail"></div>`;
  const list = section.querySelector('div');
  const status = section.querySelector('[role="status"]');
  const records = [
    { id: 'progress', reason: '导出过程中如何显示反馈？', choice: '显示导出进度' },
    { id: 'retry', reason: '导出失败后如何恢复？', choice: '' },
  ];
  let conflict = new URLSearchParams(location.search).has('decision-conflict');
  const task = '128';
  const approved = context.state.reviewedAutoDecisions ??= [];

  function render() {
    page.querySelector('.gc-page-toolbar').after(section);
    const pending = context.includes('orbit') ? records.filter(record => !approved.includes(record.id)) : [];
    list.innerHTML = pending.map(({ id, reason, choice }) => `<article>
      <h3>${reason}</h3><p>ArcOrbit · 改善阅读记录导出体验</p><p>当前选择：${choice || '尚未选择'}</p>
      ${choice ? `<button type="button" data-confirm="${id}">确认当前选择</button>` : ''}
      <a href="${context.href('Chat')}?task=${task}">打开 Chat</a>
    </article>`).join('') || '<p>当前范围没有待复核的 Auto 决策。</p>';
  }

  section.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-refresh')) {
      status.textContent = '已刷新，请核对当前选择。';
      render();
      list.querySelector('[data-confirm]')?.focus();
      return;
    }
    const record = records.find(item => item.id === button.dataset.confirm);
    if (!record?.choice) return;
    if (conflict) {
      conflict = false;
      record.choice = '先显示进度，再提供下载';
      button.disabled = true;
      status.innerHTML = '决策已更新。<button type="button" data-refresh>刷新</button>';
      status.querySelector('button').focus();
      return;
    }
    approved.push(record.id);
    context.save();
    status.textContent = '已确认当前选择。';
    render();
    (list.querySelector('a') || section.querySelector('h2')).focus();
  });

  context.on(render);
  render();
})();
