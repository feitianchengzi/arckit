import { publicationCompletionLabel } from '../../src/release/publication-completion.mjs';

const escape = value => String(value ?? '').replace(/[&<>"']/g,char => ({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
}[char]));

const executionLabels = {
  starting:'准备中',running:'运行中',awaiting_evidence:'执行结束',completed:'执行结束',
  failed:'执行失败',interrupted:'已中断',stopped:'已停止',stopping:'正在停止',confirming:'待确认'
};
export const publicationStatusLabel = status => executionLabels[status] || status || '';
const verificationLabels = {artifact:'产物已核验','git-ref':'远端引用已核验'};
const availabilityLabels = {
  missing:'原路径未找到产物',unavailable:'暂时无法检查产物',
  old_workspace:'产物属于原工作区',stopped:'本机预览不可达'
};
const pendingStatuses = ['starting','running','stopping','awaiting_evidence'];
const resultLabel = {artifact:'在 Finder 中显示',preview:'打开预览',channel:'查看渠道记录',ci:'查看 CI 记录',git:'查看 Git 记录',deployment:'查看部署'};
const button = (action,label,attrs='') => `<button type="button" class="secondary-button" data-release="${action}" ${attrs}>${escape(label)}</button>`;

function verification(run) {
  if (run.status === 'awaiting_evidence') return '待核验';
  if (run.status !== 'completed') return '';
  return verificationLabels[run.definition.completion.kind] || '';
}

function resultActions(run, {details = false} = {}) {
  return (run.results || []).map(result => {
    const attrs = `data-id="${escape(run.id)}" data-key="${escape(result.key)}"`;
    const availability = availabilityLabels[result.availability];
    if (availability && !details) return `<small>${escape(availability)}</small>`;
    const title = escape(result.path || result.id || result.url);
    const reveal = result.kind === 'artifact' ? ' data-reveal="true"' : '';
    const label = resultLabel[result.kind] || '查看结果';
    const available = !availability || ['missing','unavailable','stopped'].includes(result.availability);
    return details ? `<li>
        <span>${title}${result.verification === 'reported' ? ' · 已报告' : ''}</span>
        ${availability ? `<small>${escape(availability)}</small>` : ''}
        ${available ? button('publication-result',availability ? '重新检查' : label,attrs+reveal) : ''}
        ${result.kind === 'artifact' && !availability ? button('publication-result','打开产物',attrs) : ''}
      </li>` : button('publication-result',label,`${attrs}${reveal} title="${title}"`);
  }).join('');
}

export function publicationPanel({definitions = [],runs = [],preparations = [],filter = '',formatTime}) {
  const available = definitions.filter(item => item.definition && !item.definition.archived);
  const options = new Map([...runs.map(run=>[run.definition.id,run.definition.name]),...available.map(({definition:d})=>[d.id,d.name])]);
  const records = runs.filter(run => !filter || run.definition.id === filter);
  const pending = [...preparations.filter(item=>!runs.some(run=>run.request_id===item.request_id)),
    ...records.filter(run => pendingStatuses.includes(run.status))];
  const finished = records.filter(run => !pendingStatuses.includes(run.status));
  const row = run => `<article class="release-record" ${run.preparation ? 'role="status"' : ''}><div><strong>${escape(run.definition.name)}</strong>
      <small>${escape([formatTime(run.created_at),run.definition.target,run.origin === 'chat' ? 'Chat' : 'Release'].filter(Boolean).join(' · '))}</small></div>
      <div class="release-record-state"><span class="release-state ${escape(run.status)}">${escape(executionLabels[run.status] || run.status)}</span>
        ${verification(run) ? `<small>${escape(verification(run))}</small>` : ''}</div>
      ${run.preparation ? '' : `<div class="release-record-actions">${resultActions(run)}
        ${button('publication-detail','查看运行',`data-id="${escape(run.id)}"`)}
        ${button('publication-conversation','打开对话',`data-id="${escape(run.id)}"`)}</div>`}</article>`;
  const invalid = definitions.filter(item => item.error);
  return `<section aria-labelledby="publication-method-title">
    <div class="release-section-title"><h2 id="publication-method-title">发布方式</h2>${button('publication-chat','在 Chat 中维护')}</div>
    <div class="release-methods">${available.map(({definition:d}) => `
      <article class="release-method"><div><h3>${escape(d.name)}</h3><p>${escape(d.purpose)}</p>
      ${d.target ? `<small>${escape(d.target)}</small>` : ''}<small>${escape(publicationCompletionLabel(d))}</small></div>
      <button type="button" class="primary-button" data-release="publication-start" data-method="${escape(d.id)}" ${preparations.some(run=>run.definition.id===d.id) ? 'disabled' : ''}>发布</button></article>`).join('')
      || '<p class="release-empty">尚无可用发布方式。可以在 Chat 中保存已有流程。</p>'}
      ${invalid.map(item=>`<p class="release-warning" role="status">${escape(item.path)} · ${escape(item.error)}</p>`).join('')}
    </div></section>
    ${publicationHistory({filter,options,pending,finished,row})}`;
}

function publicationHistory({filter,options,pending,finished,row}) {
  return `<section aria-labelledby="publication-records-title">
    <div class="release-section-title"><h2 id="publication-records-title">发布记录</h2>
      <label>发布方式 <select id="releasePublicationFilter"><option value="">全部</option>
      ${[...options].map(([id,name])=>`<option value="${escape(id)}" ${filter === id ? 'selected' : ''}>${escape(name)}</option>`).join('')}</select></label></div>
    ${pending.length ? `<h3>进行中与待处理</h3>${pending.map(row).join('')}` : ''}
    ${finished.map(row).join('')}
    ${pending.length || finished.length ? '' : '<p class="release-empty">暂无发布记录。</p>'}
  </section>`;
}

function dialog(body) {
  const modal = document.createElement('dialog');
  const focus = document.activeElement;
  modal.className = 'release-dialog';
  modal.innerHTML = body;
  document.body.append(modal);
  modal.addEventListener('close',() => {modal.remove();focus?.focus({preventScroll:true});},{once:true});
  modal.showModal();
  return modal;
}

export function choosePublicationInputs(item, prior = {}, needsCheck = false) {
  const d = item.definition;
  if (!d.inputs.length && !needsCheck) return Promise.resolve({});
  return new Promise(resolve => {
    const modal = dialog(`<form method="dialog"><h2>${escape(d.name)}</h2>
      <p>${escape(d.target || d.purpose)} · ${d.executor.kind === 'agent' ? 'Agent' : '命令行'}</p>
      ${d.inputs.map(param=>`<label>${escape(param.label)}<input name="${escape(param.key)}" value="${escape(prior[param.key] ?? param.default ?? '')}" ${param.required ? 'required' : ''}></label>`).join('')}
      ${needsCheck ? '<label class="release-checkbox"><input type="checkbox" required> 已核对上次外部发布结果</label>' : ''}
      <div class="release-dialog-actions"><button type="button" class="secondary-button" data-cancel>取消</button><button value="prepare" class="primary-button">继续</button></div></form>`);
    modal.querySelector('[data-cancel]').onclick = () => modal.close();
    modal.addEventListener('close',() => resolve(modal.returnValue === 'prepare'
      ? Object.fromEntries(new FormData(modal.querySelector('form'))) : null),{once:true});
  });
}

export function viewPublication(run,{canRetry,canStop,onRetry,onStop,onOpenAgent,onRefresh,onResult}) {
  const target = run.definition.target || '项目工作区';
  const results = resultActions(run,{details:true});
  const modal = dialog(`<h2>${escape(run.definition.name)}</h2>
    <p>${escape([executionLabels[run.status] || run.status,verification(run),run.message].filter(Boolean).join(' · '))}</p>
    ${results ? `<h3>结果</h3><ul class="release-results">${results}</ul>` : ''}
    <p>${escape(target)} · ${escape(run.source?.commit || '工作区')}${run.source?.dirty ? ' · 含未提交改动' : ''}</p>
    <p>${escape(publicationCompletionLabel(run.definition))}</p>
    <p><code>${escape(run.workspace)}</code></p>
    ${run.evidence?.length ? `<details><summary>交付凭证</summary><ul>${run.evidence.map(item=>`<li>${escape(item.kind)} · ${escape(item.id || item.path)} ${escape(item.remote || '')} ${escape(item.ref || '')} ${escape(item.url || '')}${item.verification === 'reported' ? '（已报告）' : ''}${item.exit_code == null ? '' : ' · 退出码 '+escape(item.exit_code)}</li>`).join('')}</ul></details>` : ''}
    <details><summary>发布配置与输入</summary><pre>${escape(JSON.stringify({definition:run.definition,inputs:run.params},null,2))}</pre></details>
    <details><summary>运行日志${run.log_truncated ? '（已截断）' : ''}</summary><pre>${escape(run.log || '暂无命令日志')}</pre></details>
    <p data-result-feedback role="status"></p>
    <form method="dialog" class="release-dialog-actions"><button class="secondary-button">关闭</button>
      <button type="button" class="secondary-button" data-refresh>刷新状态</button>
      ${run.session_id ? '<button type="button" class="secondary-button" data-open-agent>打开本次 Agent 会话</button>' : ''}
      ${canStop ? '<button type="button" class="secondary-button" data-stop>停止运行</button>' : ''}
      ${canRetry ? '<button type="button" class="primary-button" data-retry>重新准备</button>' : ''}</form>`);
  for (const [selector, callback] of [['[data-open-agent]',onOpenAgent],['[data-stop]',onStop],['[data-retry]',onRetry],['[data-refresh]',onRefresh]]) {
    const element = modal.querySelector(selector);
    if (element) element.onclick = () => {modal.close();callback();};
  }
  modal.querySelectorAll('[data-release="publication-result"]').forEach(element=>{
    element.onclick = async () => {
      const feedback = modal.querySelector('[data-result-feedback]');
      try {
        const result = await onResult(element.dataset.key,!!element.dataset.reveal);
        feedback.textContent = availabilityLabels[result.availability] || '已打开结果。';
      } catch (error) {feedback.textContent=error.message;}
    };
  });
  return modal;
}

export function publicationResultMessage(result) {
  return availabilityLabels[result.availability] || '';
}
