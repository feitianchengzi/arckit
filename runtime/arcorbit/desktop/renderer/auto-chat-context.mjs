// Historical feedback and the originating todo can have distinct execution IDs.
export function executionItems(snapshot, { includeArchived = false } = {}) {
  const rows = new Map();
  for (const item of [...(snapshot.execution_history || []), ...(snapshot.active_executions || [])]) {
    const id = item.execution_id || item.history_id;
    if (id && (includeArchived || !item.archived_at)) rows.set(id, {...rows.get(id), ...item});
  }
  return [...rows.values()];
}

export function belongsToAutoChat(item, target) {
  if (!item || !target || String(item.task_id) !== String(target.task_id)) return false;
  if (item.project_id && target.project_id && String(item.project_id) !== String(target.project_id)) return false;
  if (item.execution_id) return item.execution_id === target.execution_id;
  if (item.run_id) return item.run_id === target.run_id;
  return (item.feedback_id || '') === (target.feedback_id || '');
}
