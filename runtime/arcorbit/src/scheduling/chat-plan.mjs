const directive = /^(?:(?:请(?:你)?|帮我|替我|给我|麻烦(?:你)?|现在|直接|我要你|我想让你|我需要你)\s*)*(?:新建|创建|添加|安排|设置|设定|建立|配置|定时(?:运行|执行)?|schedule\b|set\s+up\b|create\b|add\b)/iu;
const requested = /^(?:请(?:你)?|帮我|替我|给我|麻烦(?:你)?|我要你|我想让你|我需要你|please\b)/iu;
const timing = /定时|排程|日程|周期|每天|每日|每周|每个工作日|明天|今晚|后天|\d{1,2}\s*(?:点|时|:\d{2})|\b(?:scheduled?|recurring|every|daily|weekly|tomorrow)\b/iu;
const negated = /(?:别|不要|无需|不用|不必|先不|暂不|不需要)\s*(?:实际|真的|直接|帮我)?\s*(?:新建|创建|添加|安排|设置|设定|建立|配置|定时)|\b(?:do\s+not|don't|never)\s+(?:actually\s+)?(?:schedule|create|add|set\s+up)\b|(?:怎么|如何)(?:新建|创建|添加|安排|设置|设定|建立)|是否(?:支持|可以)|测试示例|只(?:讨论|分析|调研|写示例)|\b(?:example\s+only|how\s+(?:to|would)|discuss|hypothetically)\b/iu;
const polite = /^(?:could|can|would|will)\s+you\s+|^(?:你能|能不能|可以)(?=帮我|替我|请你)/iu;
const documentRequest = /(?:创建|新建|添加)(?:一份|一个)?\s*(?:关于|描述|解释)|(?:定时任务|定时计划)(?:的)?(?:说明|方案|文档|示例|设计)|\b(?:a\s+document|an?\s+example)\s+(?:about|of)\b/iu;
const repeatCommand = /^(?:每个工作日|每天|每日|每周)[^，。,!?！？]{0,24}(?:汇总|整理|检查|生成|同步|发送|统计|保存)|^(?:every|each)\b[^.,!?]{0,45}\b(?:summari[sz]e|generate|check|compile|send)\b/iu;

function userInstruction(value) {
  let fenced = false;
  return String(value || '').split('\n').filter(line => {
    if (/^\s*(?:\x60{3,}|~{3,})/u.test(line)) { fenced = !fenced; return false; }
    return !fenced && !/^\s*>/u.test(line);
  }).join('\n').trim();
}

export function isScheduleCreationRequest(value) {
  const text = userInstruction(value).replace(polite, '');
  return Boolean(text && !negated.test(text) && !documentRequest.test(text) && timing.test(text) &&
    (directive.test(text) || (!/[?？]\s*$/u.test(text) && repeatCommand.test(text)) ||
      (requested.test(text) && /每天|每日|每周|每个工作日|\bevery\b/iu.test(text))));
}

export const requiredScheduleDetails = ['project', 'trigger', 'time_zone', 'content'];

export function answersScheduledPlanQuestion(value, missing, projects) {
  const text = userInstruction(value);
  if (!text || negated.test(text) || /^(?:取消|停止|算了|换个话题|cancel\b|stop\b|never mind\b)/iu.test(text)) return false;
  return missing.some(field => {
    if (field === 'trigger') return timing.test(text);
    if (field === 'time_zone') return /时区|时间|\b(?:UTC|GMT|[A-Z][a-z]+\/[A-Z][A-Za-z_]+)\b/u.test(text);
    if (field === 'project') return /本项目|当前项目|这个项目/u.test(text) || projects.some(project => text.includes(project.name) || text === project.id);
    return /^(?:任务|内容|目标|就是|汇总|整理|检查|生成|写|统计|读取|总结|summari[sz]e\b|check\b|write\b)/iu.test(text);
  });
}

export function explicitlyAllowsScheduledAuto(value) {
  const text = userInstruction(value);
  if (explicitlyDisallowsScheduledAuto(text)) return false;
  return /(?:允许|授权|交给|使用|用)\s*(?:本计划|这项计划|待办)?\s*Auto\b|\b(?:allow|authorize|use|hand off to)\s+(?:the\s+)?(?:todo\s+)?Auto\b/iu.test(text);
}

export function explicitlyDisallowsScheduledAuto(value) {
  return /(?:不要|不用|不允许|禁止|别)\s*(?:使用|调用|交给|启动|用)?\s*(?:待办)?\s*Auto\b|\b(?:don't|do not|never)\s+(?:use|start|allow)\s+Auto\b/iu.test(userInstruction(value));
}

export const scheduledPlanTool = {
  name: 'arcorbit_scheduled_plan',
  description: 'Read available Workshop project bindings or create a real scheduled plan when the current user message explicitly requests it. Reconcile prior conversation references into standalone content. If required timing, project, or goal is unclear, ask. A successful creation saves the plan and shows an Open Plan receipt in Chat.',
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['projects', 'clarify', 'create'] },
      authorization_quote: { type: 'string' },
      missing: { type: 'array', items: { type: 'string', enum: requiredScheduleDetails } },
      project_id: { type: 'string' },
      name: { type: 'string' },
      trigger: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['once', 'weekly'] },
          time: { type: 'string', description: 'HH:MM in the plan time zone' },
          time_zone: { type: 'string', description: 'IANA time zone such as Asia/Shanghai' },
          date: { type: 'string', description: 'YYYY-MM-DD for a one-time plan' },
          weekdays: { type: 'array', items: { type: 'integer', minimum: 1, maximum: 7 }, description: 'Repeat days, Monday=1 through Sunday=7' }
        },
        required: ['kind', 'time', 'time_zone'],
        additionalProperties: false
      },
      content: { type: 'string' },
      output: { type: 'string' },
      completion: { type: 'string' },
      instructions: { type: 'string' },
      allow_auto: { type: 'boolean' }
    },
    required: ['action'],
    additionalProperties: false
  }
};
