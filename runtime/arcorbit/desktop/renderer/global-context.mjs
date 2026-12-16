// The catalog is permission-filtered by Workshop. Product selection only narrows the product workspace.
export function productScope(platform = {}, selected = 'all', account = String(platform.user?.id || '')) {
  const ids = (platform.projects || []).map(project => String(project.id));
  const projectId = ids.includes(String(selected)) ? String(selected) : 'all';
  const projectIds = projectId === 'all' ? ids : [projectId];
  return { key: JSON.stringify([account, projectId]), projectId, projectIds };
}
export const includesProject = (scope, id) => scope.projectIds.includes(String(id || ''));
export function scopedChatProjects(projects, platform, scope) {
  const localIds = new Set((platform.projects || []).filter(p => includesProject(scope, p.id)).map(p => String(p.local_project_id || p.id)));
  return projects.filter(p => localIds.has(String(p.id)));
}
export function restoredSelection(items, current, remembered, id = item => String(item.id)) {
  return [current, remembered].find(value => value && items.some(item => id(item) === String(value))) || String(items[0] ? id(items[0]) : '');
}
export function syncSummary(snapshot = {}, platform = {}, {authenticated = true, syncing = false} = {}) {
  const projects = Object.entries(snapshot.realtime?.projects || {});
  const errors = [], seen = new Set(), limitedProjects = new Set();
  let limited = false, retryAt = 0;
  function add(error, fallback) {
    const e = typeof error === 'string' ? { message: error } : error;
    const message = e.message || e.error || '同步失败';
    if (e.code === 'rate_limited' || Number(e.status) === 429 || message === '请求过于频繁，正在等待同步恢复。') {
      limited = true;
      if (e.project_id) limitedProjects.add(String(e.project_id));
      const deadline = typeof e.retry_at === 'number' ? e.retry_at : Date.parse(e.retry_at || '');
      if (Number.isFinite(deadline)) retryAt = Math.max(retryAt, deadline);
      return;
    }
    const section = e.section || e.source || fallback;
    const key = JSON.stringify([e.project_id || '', section, message]);
    if (seen.has(key)) return;
    seen.add(key);
    errors.push(`${e.project_id ? `产品 ${e.project_id} · ` : ''}${section}：${message}`);
  }
  for (const error of platform.errors || []) add(error, '任务源');
  for (const [id, health] of projects) if (health.error || ['degraded','reconnecting'].includes(health.state)) add({ ...health, project_id: id, message: health.error || '正在重连' }, '实时同步');
  for (const error of snapshot.source_errors || []) add(error, '任务源');
  const onlyRateLimited = limited && !errors.length;
  if (limited) errors.unshift(`请求限流，同步暂缓${limitedProjects.size ? `；受影响产品：${[...limitedProjects].join('、')}` : ''}${retryAt ? `；预计 ${new Date(retryAt).toLocaleTimeString()} 后重试` : '；正在等待自动恢复'}`);
  if (['error','degraded'].includes(snapshot.source_status) && !errors.length) errors.unshift(snapshot.source_error || '任务源部分同步失败');
  if (['error','degraded','unknown'].includes(platform.source_status) && !errors.length) errors.push('平台来源尚未全部同步成功');
  const busy = syncing || snapshot.source_status === 'syncing';
  return { label: !authenticated || snapshot.source_status === 'unauthenticated' ? '未登录' : busy ? '正在同步…' : onlyRateLimited ? '同步暂缓' : errors.length ? '部分同步失败' : snapshot.synced_at ? '已同步' : '尚未同步', time: snapshot.synced_at || '', errors, busy };
}

// Serialize owner transitions. A scope switch must not overwrite another object's draft.
export function createChatScopeController({coordinator, getScope, getProjects, defaults, storage, keepAuthorizedSessions = false, isCurrentSnapshot = () => true}) {
  let previousKey = '', tail = Promise.resolve();
  let directSession = null;
  const selections = new Map(), drafts = new Map();
  function read(key) { try { return JSON.parse(storage?.getItem(key) || 'null'); } catch { return null; } }
  function write(key, value) { try { storage?.setItem(key, JSON.stringify(value)); } catch {} }
  function hasDirectSession(sessionId, key = getScope().key) {
    return directSession?.key === key && directSession.sessionId === sessionId;
  }
  function selectDirectSession(sessionId, isCurrent) {
    const key = getScope().key;
    tail = tail.catch(() => {}).then(async () => {
      if (key !== getScope().key || !isCurrent()) return;
      capture(key);
      await coordinator.selectSession(sessionId);
      const { owner } = coordinator.getState();
      if (key !== getScope().key || !isCurrent()) return;
      if (owner.session_id !== sessionId) throw new Error('无法打开对应的任务 Chat。');
      directSession = getProjects().some(project => project.id === owner.project_id) ? null : { key, sessionId };
    });
    return tail;
  }
  function capture(key = previousKey) {
    if (!key) return;
    const value = coordinator.getState(), owner = value.owner;
    if (!isCurrentSnapshot(value.snapshot)) return;
    if (hasDirectSession(owner.session_id, key)) return;
    const selection = {...owner}; selections.set(key, selection); write(`arcorbit:chat-scope:${key}`, selection);
    if (!owner.session_id && owner.project_id) {
      const account = JSON.parse(key)[0], draftKey = `${account}:${owner.project_id}`;
      const draft = {text:value.draft, configuration:value.configuration};
      drafts.set(draftKey,draft); write(`arcorbit:chat-scope-draft:${draftKey}`,draft);
    }
  }
  function reconcile() {
    tail = tail.catch(() => {}).then(async () => {
      const scope = getScope(), key = scope.key;
      if (previousKey && previousKey !== key) capture();
      const value = coordinator.getState(), projects = getProjects(), ids = new Set(projects.map(p => String(p.id)));
      if (!isCurrentSnapshot(value.snapshot)) return;
      const validOwner = ids.has(String(value.owner.project_id));
      const accountChanged = previousKey && JSON.parse(previousKey)[0] !== JSON.parse(key)[0];
      previousKey = key;
      if (!accountChanged && hasDirectSession(value.owner.session_id, key)
        && value.snapshot.sessions.some(session => session.id === value.owner.session_id)) return;
      directSession = null;
      const authorized = session => keepAuthorizedSessions || ids.has(String(session.project_id));
      const ownerSession = value.snapshot.sessions.find(session => session.id === value.owner.session_id);
      if (!accountChanged && (ownerSession ? authorized(ownerSession) : validOwner && !value.owner.session_id)) { capture(); return; }
      const saved = selections.get(key) || read(`arcorbit:chat-scope:${key}`);
      const session = value.snapshot.sessions.find(s => s.id === saved?.session_id && authorized(s));
      await coordinator.flushDraft();
      if (key !== getScope().key) return;
      if (session) await coordinator.selectSession(session.id);
      else if (!projects.length) await coordinator.clearScopeSelection();
      else {
        const project = projects.find(p => String(p.id) === saved?.project_id) || projects[0];
        const draftKey = `${JSON.parse(key)[0]}:${project?.id || ''}`;
        const draft = drafts.get(draftKey) || read(`arcorbit:chat-scope-draft:${draftKey}`);
        await coordinator.newDraft(project?.id || '', draft?.configuration || defaults());
        if (draft && key === getScope().key) coordinator.setDraft(draft.text);
      }
      if (key === getScope().key) capture();
    });
    return tail;
  }
  return {reconcile, capture, selectDirectSession, hasDirectSession};
}
