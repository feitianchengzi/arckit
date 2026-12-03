const outcomes = ['completed', 'continue', 'waiting', 'blocked', 'auto'];

export const scheduledResultTool = {
  name: 'arcorbit_scheduled_result',
  description: 'Record this scheduled Chat turn’s conclusion. Cite the artifact or concrete evidence for each completion criterion. Use waiting for missing user input, blocked when unable to proceed, continue for a concrete next step, and auto only when this plan explicitly authorizes the handoff.',
  inputSchema: {
    type: 'object',
    properties: {
      outcome: { type: 'string', enum: outcomes },
      summary: { type: 'string', maxLength: 2000 },
      evidence: { type: 'array', maxItems: 12, items: { type: 'string', maxLength: 2000 } },
      next_step: { type: 'string', maxLength: 2000 }
    },
    required: ['outcome', 'summary'],
    additionalProperties: false
  }
};

export function normalizeScheduledResult(input, allowAuto) {
  const bounded = value => typeof value === 'string' && value.length <= 2000 ? value.trim() : '';
  const summary = bounded(input.summary);
  const nextStep = bounded(input.next_step);
  const entries = input.evidence ?? [];
  if (!Array.isArray(entries) || entries.length > 12 || entries.some(entry => !bounded(entry))) {
    throw new Error('请提供具体且有界的证据引用。');
  }
  const evidence = entries.map(bounded);
  const outcome = input.outcome;
  if (!outcomes.includes(outcome) || !summary) throw new Error('请提交结论及摘要。');
  if (outcome === 'completed' && !evidence.length) throw new Error('完成结论需要具体的产物或证据。');
  if (['waiting', 'continue'].includes(outcome) && !nextStep) throw new Error('请说明需要的输入或下一步。');
  if (outcome === 'auto' && !allowAuto) throw new Error('本次计划版本未授权 Auto。');
  return { outcome, summary, evidence, next_step: nextStep };
}

export function scheduledRequestId(runId, step = 'start') {
  if (!/^[a-f0-9]{64}$/.test(runId) || !/^(?:start|(?:verify|continue|resume):[1-9][0-9]*)$/.test(step)) {
    throw new Error('无效的定时运行或回合标识。');
  }
  return `scheduled:${runId}:${step}`;
}
