export function projectExecutorId(work, projectId) {
  const projects = work.project_catalog?.length ? work.project_catalog : work.projects || [];
  const id = String(projects.find(project => String(project.id) === String(projectId))?.current_user_id || '').trim();
  if (!Number.isSafeInteger(Number(id)) || Number(id) <= 0) throw new Error('无法确认当前用户在所选项目中的执行人身份，请刷新项目后重试。');
  return id;
}
