export const CHAT_SESSION_PREVIEW_LIMIT = 5;
const projectNameOrder = new Intl.Collator('zh-Hans-CN-u-co-pinyin', { sensitivity: 'base' });

// Only a submitted message changes recency; metadata and selection do not move rows.
export function groupChatSessions({ sessions = [], projects = [] } = {}) {
  const projectsById = new Map(projects.map(project => [String(project.id || ''), project]));
  const groups = new Map(projects.map(project => [String(project.id), {
    project_id: String(project.id), project_name: String(project.name || project.id),
    available: true, sessions: []
  }]));
  for (const session of sessions) {
    const id = String(session.project_id || '');
    const project = projectsById.get(id);
    if (!groups.has(id)) groups.set(id, {
      project_id: id, project_name: String(project?.name || id || '不可用的工作区'),
      available: Boolean(project), sessions: []
    });
    groups.get(id).sessions.push(session);
  }
  return [...groups.values()].sort((a, b) => projectNameOrder.compare(a.project_name, b.project_name)
      || a.project_id.localeCompare(b.project_id))
    .map(group => ({ ...group, sessions: group.sessions.slice().sort((a, b) =>
      String(b.last_message_at || b.created_at || '').localeCompare(String(a.last_message_at || a.created_at || ''))
      || String(a.id || '').localeCompare(String(b.id || ''))) }));
}

export function chatSessionListGroups({ sessions, projects, mode, search = '' }) {
  const query = mode === 'all' ? search.trim().toLocaleLowerCase() : '';
  const matching = sessions.filter(session => session.has_messages !== false && (mode === 'all' || session.active));
  const groups = groupChatSessions({ sessions: matching, projects });
  if (mode !== 'all') return groups.filter(group => group.sessions.length);
  if (!query) return groups;
  return groups.flatMap(group => {
    if (group.project_name.toLocaleLowerCase().includes(query)) return [group];
    const sessions = group.sessions.filter(session => session.title.toLocaleLowerCase().includes(query));
    return sessions.length ? [{ ...group, sessions }] : [];
  });
}

export function chatSessionVisibility(group, { collapsed = false, limit = CHAT_SESSION_PREVIEW_LIMIT } = {}) {
  const count = Math.max(CHAT_SESSION_PREVIEW_LIMIT, Math.trunc(Number(limit) || CHAT_SESSION_PREVIEW_LIMIT));
  return {
    collapsed,
    hidden_count: collapsed ? group.sessions.length : Math.max(0, group.sessions.length - count),
    sessions: collapsed ? [] : group.sessions.slice(0, count)
  };
}
