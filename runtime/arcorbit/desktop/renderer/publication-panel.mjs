const escape = value => String(value ?? '').replace(/[&<>"']/g,char => ({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
}[char]));

const labels = {starting:'准备中',running:'运行中',awaiting_evidence:'待核验',completed:'已完成',
  failed:'失败',interrupted:'已中断',stopped:'已停止',stopping:'正在停止'};

export function publicationOverview(runs, formatTime) {
  const pending = [];
  const finished = [];
  for (const run of runs) {
    const group = ['starting', 'running', 'stopping', 'awaiting_evidence'].includes(run.status) ? pending : finished;
    group.push(run);
  }

  const runLink = run => `
    <button type="button" class="release-overview-run" data-release="publication-detail" data-id="${escape(run.id)}">
      <strong>${escape(run.definition.name)}</strong>
      <span class="release-state ${escape(run.status)}">${escape(labels[run.status] || run.status)}</span>
      <small>${escape(formatTime(run.created_at))}</small>
    </button>`;

  return `
    ${pending.length ? `<section><h3>进行中与待核验</h3>${pending.map(runLink).join('')}</section>` : ''}
    ${finished.length ? `<section><h3>近期发布</h3>${finished.slice(0, 5).map(runLink).join('')}</section>` : ''}
    ${runs.length ? '' : '<p class="release-empty">暂无发布记录。</p>'}`;
}

export function publicationPanel({definitions = [],runs = [],filter = '',formatTime}) {
  const available = definitions.filter(item => item.definition);
  const options = new Map([...runs.map(run=>[run.definition.id,run.definition.name]),...available.map(({definition:d})=>[d.id,d.name])]);
  const records = runs.filter(run => !filter || run.definition.id === filter);
  return `<div class="release-section-title"><h2>发布方式</h2><button type="button" class="secondary-button" data-release="publication-chat">在 Chat 中维护</button></div>
    <div class="release-projects">${definitions.map(item => item.error
      ? `<article><code>${escape(item.path)}</code><p role="status">${escape(item.error)}</p></article>`
      : `<article><h3>${escape(item.definition.name)}</h3><p>${escape(item.definition.purpose)}</p><small>${escape(item.definition.target || (item.definition.executor.kind === 'agent' ? 'Agent' : '命令'))}</small>
          <div><button type="button" class="primary-button" data-release="publication-start" data-method="${escape(item.definition.id)}">运行</button></div></article>`).join('')
      || '<p class="release-empty">当前工作区还没有发布方式。可以在 Chat 中把已有发布流程保存下来。</p>'}</div>
    <div class="release-section-title"><h2>发布历史</h2><label>发布方式 <select id="releasePublicationFilter"><option value="">全部</option>
      ${[...options].map(([id,name])=>`<option value="${escape(id)}" ${filter === id ? 'selected' : ''}>${escape(name)}</option>`).join('')}</select></label></div>
    ${records.map(run=>`<article class="release-record"><div><strong>${escape(run.definition.name)}</strong>
      <small>${escape(formatTime(run.created_at))} · ${escape(run.origin === 'chat' ? 'Chat' : 'Release')} ${run.source?.commit ? '· '+escape(run.source.commit.slice(0,8)) : ''}</small></div>
      <span class="release-state ${escape(run.status)}">${escape(labels[run.status] || run.status)}</span>
      <button type="button" class="secondary-button" data-release="publication-detail" data-id="${escape(run.id)}">查看</button></article>`).join('') || '<p class="release-empty">没有匹配的发布记录。</p>'}`;
}

function dialog(body) {
  const modal = document.createElement('dialog');
  const focus = document.activeElement;
  modal.className = 'release-dialog';
  modal.innerHTML = body;
  document.body.append(modal);
  modal.addEventListener('close',() => {modal.remove();focus?.focus();},{once:true});
  modal.showModal();
  return modal;
}

export function choosePublicationInputs(item, prior = {}) {
  const d = item.definition;
  return new Promise(resolve => {
    const modal = dialog(`<form method="dialog"><h2>${escape(d.name)}</h2>
      <p>${escape(d.target || d.purpose)}</p>
      ${d.inputs.map(param=>`<label>${escape(param.label)}<input name="${escape(param.key)}" value="${escape(prior[param.key] ?? param.default ?? '')}" ${param.required ? 'required' : ''}></label>`).join('')}
      <div><button type="button" class="secondary-button" data-cancel>取消</button><button value="prepare" class="primary-button">准备运行</button></div></form>`);
    modal.querySelector('[data-cancel]').onclick = () => modal.close();
    modal.addEventListener('close',() => resolve(modal.returnValue === 'prepare'
      ? Object.fromEntries(new FormData(modal.querySelector('form'))) : null),{once:true});
  });
}

export function viewPublication(run,{canRetry,onRetry,onOpenAgent}) {
  const modal = dialog(`<h2>${escape(run.definition.name)}</h2>
    <p>${escape(labels[run.status] || run.status)}${run.message ? ' · '+escape(run.message) : ''}</p>
    <p>${escape(run.workspace)} · ${escape(run.source?.commit || '工作区')}${run.source?.dirty ? ' · 含未提交改动' : ''}</p>
    <p>配置版本 <code>${escape(run.definition_revision.slice(0,12))}</code></p>
    <p>${escape(run.definition.completion.description || run.definition.completion.kind)}</p>
    ${run.evidence?.length ? `<h3>凭证</h3><ul>${run.evidence.map(item=>`<li>${escape(item.kind)} · ${escape(item.id || item.path)} ${escape(item.remote || '')} ${escape(item.ref || '')} ${escape(item.url || '')}${item.verification === 'reported' ? '（待核验）' : ''}${item.exit_code === undefined || item.exit_code === null ? '' : ' · 退出码 '+escape(item.exit_code)}</li>`).join('')}</ul>` : ''}
    ${run.session_id ? `<p>Agent 会话 <code>${escape(run.session_id)}</code> <button type="button" class="secondary-button" data-open-agent>打开会话</button></p>` : ''}
    <details><summary>发布配置与输入</summary><pre>${escape(JSON.stringify({definition:run.definition,inputs:run.params},null,2))}</pre></details>
    ${run.log ? `<details><summary>运行日志${run.log_truncated ? '（已截断）' : ''}</summary><pre>${escape(run.log)}</pre></details>` : ''}
    <form method="dialog"><button class="secondary-button">关闭</button>
      ${canRetry ? '<button type="button" class="primary-button" data-retry>重新准备</button>' : ''}</form>`);
  const openAgent = modal.querySelector('[data-open-agent]');
  if (openAgent) openAgent.onclick=()=>{modal.close();onOpenAgent();};
  const retry = modal.querySelector('[data-retry]');
  if (retry) retry.onclick=()=>{modal.close();onRetry();};
}
