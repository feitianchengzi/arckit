export function createScheduledTaskManagement({ service, getContext, openTask, controlRun }) {
  async function context(expectedScope) {
    const ctx = await getContext();
    if (!ctx?.scope || (expectedScope && ctx.scope !== expectedScope)) throw new Error('Workshop 账号已变化，请重新登录或刷新。');
    return ctx;
  }

  function authorizeBinding(ctx, definition) {
    if (!definition) throw new Error('请填写定时计划。');
    const project = ctx.projects.find(item => item.id === definition.project_id);
    if (!project?.workspace_id || project.workspace_id !== definition.workspace_id) {
      throw new Error('项目或执行工作区不可用，请核对本机绑定。');
    }
    return project;
  }

  async function read(ctx) {
    const state = await service.snapshot(ctx.scope);
    const projects = new Set(ctx.projects.map(item => item.id));
    const plans = state.plans.filter(plan => projects.has(plan.definition.project_id));
    const visiblePlans = new Set(plans.map(plan => plan.id));
    const runs = state.runs.filter(run => visiblePlans.has(run.plan_id) && projects.has(run.definition.project_id));
    await context(ctx.scope);
    return { projects: ctx.projects, plans, runs };
  }

  async function create(input, { scope, requestId, assertCurrent } = {}) {
    const ctx = await context(scope);
    const project = authorizeBinding(ctx, input);
    const plan = await service.create(ctx.scope, input, requestId, async () => {
      authorizeBinding(await context(ctx.scope), input);
      await assertCurrent?.();
    });
    await context(ctx.scope);
    return { plan, project: { id: project.id, name: project.name } };
  }

  async function createFromChat(input, { scope, requestId, workspaceId, defaultProjectId, assertCurrent }) {
    const ctx = await context(scope);
    const candidates = ctx.projects.filter(project => project.workspace_id === workspaceId);
    const projectId = input.project_id || defaultProjectId || (candidates.length === 1 ? candidates[0].id : '');
    const project = ctx.projects.find(item => item.id === projectId);
    if (!project?.workspace_id) throw new Error('请选择有本机执行工作区的项目。');
    return create({ ...input, project_id: project.id, workspace_id: project.workspace_id }, { scope, requestId, assertCurrent });
  }

  async function command(action, input = {}) {
    if (action === 'create') {
      if (typeof input.request_id !== 'string' || !input.request_id.trim()) throw new Error('缺少计划创建标识。');
      return create(input.definition, { requestId: `page:${input.request_id}` });
    }
    const ctx = await context();
    const snapshot = await read(ctx);
    if (action === 'snapshot') return snapshot;
    if (action === 'source') {
      const run = snapshot.runs.find(item => item.session_id === input.session_id && item.task_id);
      return run ? { plan_id: run.plan_id, run_id: run.id } : null;
    }
    if (['open-run', 'control-run'].includes(action)) {
      const run = snapshot.runs.find(item => item.id === input.run_id);
      if (!run) throw new Error('找不到此定时运行。');
      authorizeBinding(ctx, run.definition);
      if (action === 'control-run') {
        await controlRun(ctx.scope, run.id, input.operation);
        return read(await context(ctx.scope));
      }
      if (!run.session_id || !run.task_id) throw new Error('此运行尚未关联待办 Chat。');
      const opened = await openTask({
        project_id: run.definition.workspace_id, remote_project_id: run.definition.project_id,
        task_id: run.task_id, existing_only: true
      }, ctx.scope);
      if (opened.session_id !== run.session_id) throw new Error('原待办 Chat 关联已变化。');
      await context(ctx.scope);
      return { session_id: run.session_id, task_id: run.task_id, plan_id: run.plan_id, project_id: run.definition.project_id };
    }
    const plan = snapshot.plans.find(item => item.id === input.plan_id);
    if (!plan) throw new Error('找不到此定时计划。');
    if (action === 'edit') {
      authorizeBinding(ctx, input.definition);
      await service.edit(ctx.scope, plan.id, input.revision, input.definition);
    } else if (action === 'enable') {
      if (input.enabled) authorizeBinding(ctx, plan.definition);
      await service.setEnabled(ctx.scope, plan.id, input.revision, input.enabled);
    } else throw new Error('未知定时任务操作。');
    return read(await context(ctx.scope));
  }

  return { command, create, createFromChat, async projects(scope) { return (await context(scope)).projects; } };
}
