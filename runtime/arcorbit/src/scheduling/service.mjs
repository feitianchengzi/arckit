import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { createProductStore } from '../product-store.mjs';
import { nextCalendarOccurrence, normalizeCalendarTrigger } from './calendar.mjs';

const CATCH_UP_MS = 24 * 60 * 60 * 1000;
const TERMINAL = new Set(['completed', 'failed', 'skipped', 'cancelled']);
const digest = value => createHash('sha256').update(value).digest('hex');

function required(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`请填写${label}。`);
  return value.trim();
}

export function scheduledTaskContent(definition) {
  return [
    definition.content,
    `预期产物：${definition.output}`,
    definition.instructions ? `执行说明：${definition.instructions}` : '',
    `完成条件：${definition.completion}`
  ].filter(Boolean).join('\n\n');
}

function normalizeDefinition(input) {
  const definition = {
    name: required(input.name, '计划名称'),
    project_id: required(input.project_id, '项目'),
    workspace_id: required(input.workspace_id, '执行工作区'),
    trigger: normalizeCalendarTrigger(input.trigger),
    content: required(input.content, '任务内容'),
    output: required(input.output, '预期产物'),
    instructions: String(input.instructions ?? '').trim(),
    completion: required(input.completion, '完成条件'),
    allow_auto: input.allow_auto === true
  };
  if (definition.name.length > 120) throw new Error('计划名称不能超过 120 个字符。');
  if (scheduledTaskContent(definition).length > 10000) throw new Error('任务内容、预期产物、执行说明及完成条件合计过长。');
  return definition;
}

export function createScheduledTaskService({ dataDir, clock = Date.now }) {
  const stores = new Map();

  function accountStore(scope) {
    if (!scope) throw new Error('请先登录。');
    if (!stores.has(scope)) {
      stores.set(scope, createProductStore(join(dataDir, `${digest(scope)}.json`), {
        version: 1, plans: [], runs: [], creation_receipts: {}
      }));
    }
    return stores.get(scope);
  }

  async function snapshot(scope) {
    const { plans, runs } = await accountStore(scope).read();
    return { plans, runs };
  }

  async function create(scope, input, requestId, assertCurrent) {
    const definition = normalizeDefinition(input);
    const receiptKey = digest(required(requestId, '创建请求标识'));
    const fingerprint = digest(JSON.stringify(definition));
    let result;
    await accountStore(scope).update(async state => {
      await assertCurrent?.();
      const receipt = state.creation_receipts[receiptKey];
      if (receipt) {
        if (receipt.fingerprint !== fingerprint) throw new Error('此创建请求已经用于其他计划。');
        result = state.plans.find(plan => plan.id === receipt.plan_id);
        return;
      }
      const now = clock();
      const nextAt = nextCalendarOccurrence(definition.trigger, now);
      if (nextAt === null) throw new Error('请选择未来的运行时间。');
      result = { id: randomUUID(), revision: 1, enabled: true, definition, created_at: now, next_at: nextAt };
      state.plans.push(result);
      state.creation_receipts[receiptKey] = { fingerprint, plan_id: result.id };
    });
    return structuredClone(result);
  }

  async function setEnabled(scope, id, expectedRevision, enabled) {
    if (typeof enabled !== 'boolean') throw new Error('请选择有效的计划状态。');
    let result;
    await accountStore(scope).update(state => {
      const plan = currentPlan(state, id, expectedRevision);
      if (plan.enabled !== enabled) {
        plan.enabled = enabled;
        plan.revision += 1;
        plan.next_at = enabled ? nextCalendarOccurrence(plan.definition.trigger, clock()) : null;
      }
      result = plan;
    });
    return structuredClone(result);
  }

  async function edit(scope, id, expectedRevision, input) {
    const definition = normalizeDefinition(input);
    let result;
    await accountStore(scope).update(state => {
      const plan = currentPlan(state, id, expectedRevision);
      const nextAt = nextCalendarOccurrence(definition.trigger, clock());
      if (nextAt === null) throw new Error('请选择未来的运行时间。');
      plan.definition = definition;
      plan.revision += 1;
      plan.next_at = plan.enabled ? nextAt : null;
      result = plan;
    });
    return structuredClone(result);
  }

  async function collectDue(scope) {
    const store = accountStore(scope);
    const now = clock();
    const snapshot = await store.read();
    if (!snapshot.plans.some(plan => isDue(plan, now))) return [];
    const added = [];
    await store.update(state => {
      for (const plan of state.plans) {
        if (!isDue(plan, now)) continue;
        const active = state.runs.some(run => run.plan_id === plan.id && !TERMINAL.has(run.status));
        const { slots, expired, nextAt } = dueSlots(plan, now);
        const expiredEntries = expired === null ? [] : [[expired, 'expired']];
        const entries = slots.map((scheduledAt, index) =>
          [scheduledAt, index < slots.length - 1 ? 'superseded' : active ? 'overlap' : '']);
        for (const [scheduledAt, reason] of [...expiredEntries, ...entries]) {
          const id = digest(JSON.stringify([plan.id, scheduledAt]));
          if (state.runs.some(run => run.id === id)) continue;
          const run = {
            id, revision: 0, plan_id: plan.id, plan_revision: plan.revision, scheduled_at: scheduledAt, triggered_at: now,
            definition: structuredClone(plan.definition), status: reason ? 'skipped' : 'queued', reason
          };
          state.runs.push(run);
          added.push(run);
        }
        plan.next_at = nextAt;
      }
    });
    return structuredClone(added);
  }

  async function updateRun(scope, run, patch) {
    let result;
    await accountStore(scope).update(state => {
      const current = state.runs.find(item => item.id === run.id);
      if (!current || current.status !== run.status || (current.revision ?? 0) !== (run.revision ?? 0)) {
        throw new Error('定时运行记录已变化。');
      }
      for (const key of ['task_id', 'session_id']) {
        if (current[key] && patch[key] && current[key] !== patch[key]) throw new Error('定时派发关联已变化。');
      }
      Object.assign(current, patch, { revision: (run.revision ?? 0) + 1 });
      result = current;
    });
    return structuredClone(result);
  }

  async function updateDispatch(scope, run, patch) {
    if (run.status !== 'queued') throw new Error('当前运行未等待派发。');
    return updateRun(scope, run, patch);
  }

  return { snapshot, create, setEnabled, edit, collectDue, updateDispatch, updateRun };
}

function currentPlan(state, id, expectedRevision) {
  const plan = state.plans.find(item => item.id === id);
  if (!plan || plan.revision !== expectedRevision) throw new Error('计划已更新，请刷新后重试。');
  return plan;
}

function isDue(plan, now) {
  return plan.enabled && plan.next_at !== null && plan.next_at <= now;
}

function dueSlots(plan, now) {
  const cutoff = now - CATCH_UP_MS;
  const next = value => nextCalendarOccurrence(plan.definition.trigger, value);
  const expired = plan.next_at < cutoff ? plan.next_at : null;
  // One history entry represents the overdue span outside the catch-up window.
  let nextAt = expired === null ? plan.next_at : next(cutoff - 1);
  const slots = [];
  while (nextAt !== null && nextAt <= now) {
    slots.push(nextAt);
    nextAt = next(nextAt);
  }
  return { slots, expired, nextAt };
}
