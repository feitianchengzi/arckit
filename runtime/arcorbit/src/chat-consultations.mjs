import { createHash, randomUUID } from 'node:crypto';
import { findSessionById } from './desktop/desktop-store.mjs';

export const consultationTool = {
  name: 'arcorbit_consultation',
  description: 'Use Workshop consultations from either participant’s local Chat. List linked requests, read the current signed exchange, resolve a named project member, create a request, reply or close. Reading and drafting are local. For create, reply or close use an exact authorization_quote from the current user message and the desktop will preview the write for approval. Read the current revision before replying or closing. Workshop never stores either Chat or thread.',
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['list', 'members', 'read', 'create', 'reply', 'close'] },
      consultation_id: { type: 'string' },
      expert: { type: 'string', description: 'Exact project username or Workshop numeric user id.' },
      subject: { type: 'string' },
      content: { type: 'string' },
      related_task_id: { type: 'string', description: 'Optional same-project task id. Empty explicitly omits the link.' },
      expected_revision: { type: 'integer', minimum: 1 },
      authorization_quote: { type: 'string' },
    },
    required: ['action'],
    additionalProperties: false,
  },
};

const key = (...parts) => JSON.stringify(parts.map(String));
const id = value => String(value ?? '');
const sessionAt = (store, sessionId) => findSessionById(store, sessionId)?.session;

export function createChatConsultations({ platform, runManager, getAccountScope, confirm, onChange = () => {} }) {
  async function scopeOf(expected) {
    const scope = await getAccountScope();
    if (!scope || (expected && expected !== scope)) throw new Error('Workshop 账号已变化或尚未登录。');
    return scope;
  }

  const metadata = () => runManager.readDesktopChatMetadata();
  const update = updater => runManager.updateDesktopChatMetadata(updater);
  const binding = (store, scope, request) => {
    const direct = store.chat?.consultations?.[key(scope, request.project_id, request.id)];
    const pending = request.origin_request_id && store.chat?.consultation_pending?.[key(scope, request.origin_request_id)];
    return id(direct || (id(pending?.project_id) === id(request.project_id) ? pending.session_id : ''));
  };

  async function list(input = {}) {
    const scope = await scopeOf(input.scope);
    const rows = await platform.listConsultations({ project_id: input.project_id, related_task_id: input.related_task_id }, scope);
    return decorate(rows, scope);
  }

  async function decorate(rows, scope) {
    const store = await metadata();
    await scopeOf(scope);
    return rows.map(request => ({ ...request, local_session_id: binding(store, scope, request) }));
  }

  async function read(consultationId, scope) {
    const detail = await platform.readConsultation(consultationId, scope);
    await scopeOf(scope);
    return detail;
  }

  async function open(consultationId) {
    const scope = await scopeOf();
    const { consultation } = await read(consultationId, scope);
    const projectId = id(consultation.project_id);
    const initial = await metadata();
    const localId = id(initial.automation?.project_bindings?.[projectId]);
    if (!initial.projects.some(project => project.id === localId)) {
      throw new Error('请为协同所属项目绑定本地工作区，再打开 Chat。');
    }
    await scopeOf(scope);
    let localSessionId;
    await update(store => {
      let session = sessionAt(store, binding(store, scope, consultation));
      if (session && (session.project_id !== localId || session.workbench_account_scope !== scope)) {
        throw new Error('协同的原会话工作区或账号已变化。');
      }
      if (!session) {
        const now = new Date().toISOString();
        session = {
          id: 'CHAT-' + randomUUID(), kind: 'chat', title: consultation.subject,
          project_id: localId, remote_project_id: projectId, workbench_account_scope: scope,
          status: 'completed', auto_associate_task: false, created_at: now, updated_at: now,
        };
        (store.sessions[localId] ||= []).unshift(session);
      }
      session.chat_hidden = false;
      localSessionId = session.id;
      (store.chat.consultations ||= {})[key(scope, projectId, consultation.id)] = localSessionId;
      if (consultation.origin_request_id) delete store.chat.consultation_pending?.[key(scope, consultation.origin_request_id)];
      return store;
    });
    await scopeOf(scope);
    onChange({ scope });
    return { session_id: localSessionId };
  }

  async function detail(consultationId, { markRead = false } = {}) {
    const scope = await scopeOf();
    const result = await read(consultationId, scope);
    if (markRead && result.consultation.unread) {
      const receipt = await platform.markConsultationRead(consultationId, result.consultation.message_sequence, scope);
      await scopeOf(scope);
      result.consultation.read_sequence = receipt.read_sequence;
      result.consultation.unread = false;
      onChange({ scope, requests: await decorate([result.consultation], scope) });
    }
    return result;
  }

  async function invoke(ctx, args, turn) {
    const projectId = id(ctx.project.id);
    const scope = await scopeOf(ctx.scope);
    const sessionId = ctx.session.id;
    const choices = async () => {
      const members = await platform.listProjectMembers(projectId);
      await scopeOf(scope);
      return members.map(member => ({ user_id: member.user_id, username: member.username, is_me: member.is_me }));
    };
    if (args.action === 'members') return { members: await choices() };
    const current = async () => (await list({ project_id: projectId })).filter(item => item.local_session_id === sessionId);
    if (args.action === 'list') {
      const consultations = await current();
      await scopeOf(scope);
      return { consultations };
    }
    if (args.action === 'create') {
      const expert = id(args.expert).trim();
      const matches = (await choices()).filter(member => id(member.user_id) === expert || member.username === expert);
      if (matches.length !== 1 || matches[0].is_me) throw new Error('请指定一位明确的同项目成员。');
      const recipient = matches[0];
      const body = {
        project_id: projectId, expert_id: recipient.user_id,
        related_task_id: Object.hasOwn(args, 'related_task_id') ? args.related_task_id : ctx.session.task_id,
        subject: id(args.subject).trim(), content: id(args.content).trim(),
        request_id: requestId(scope, sessionId, turn.requestId, 'create'),
      };
      if (!body.subject || !body.content) throw new Error('发送前须提炼主题和可共享的问题。');
      await authorize(args, turn, { title: '发起协同', to: recipient.username, ...body });
      await scopeOf(scope);
      await turn.assertActive();
      await update(store => {
        const session = sessionAt(store, sessionId);
        if (!session || session.workbench_account_scope !== scope) throw new Error('当前 Chat 已变化。');
        (store.chat.consultation_pending ||= {})[key(scope, body.request_id)] = { project_id: projectId, session_id: sessionId };
        return store;
      });
      await turn.assertActive();
      const result = await platform.createConsultation(body, scope);
      await scopeOf(scope);
      await update(store => {
        (store.chat.consultations ||= {})[key(scope, projectId, result.id)] = sessionId;
        delete store.chat.consultation_pending?.[key(scope, body.request_id)];
        return store;
      });
      onChange();
      return { consultation: result };
    }

    if (!['read', 'reply', 'close'].includes(args.action)) throw new Error('未知协同操作。');
    const requests = await current();
    const match = args.consultation_id ? requests.find(request => id(request.id) === id(args.consultation_id)) :
      requests.length === 1 ? requests[0] : null;
    if (!match) throw new Error('请从当前 Chat 的关联协同中选择一条请求。');
    const target = await read(match.id, scope);
    if (args.action === 'read') return target;
    const expected = Number(args.expected_revision);
    if (!Number.isSafeInteger(expected) || expected < 1) throw new Error('请读取协同并提供当前版本。');
    const body = { expected_revision: expected, request_id: requestId(scope, sessionId, turn.requestId, args.action, match.id) };
    const title = args.action === 'reply' ? '发送协同回复' : '结束协同';
    if (args.action === 'reply') {
      body.content = id(args.content).trim();
      if (!body.content) throw new Error('请输入要发送的答复。');
    }
    const request = target.consultation;
    const other = request.viewer_id === request.requester_id ? request.expert_name : request.requester_name;
    await authorize(args, turn, { title, to: other, subject: request.subject, ...body });
    await scopeOf(scope);
    await turn.assertActive();
    const mutation = args.action === 'reply' ? platform.replyConsultation : platform.closeConsultation;
    const result = await mutation(match.id, body, scope);
    await scopeOf(scope);
    onChange();
    return { consultation: result };
  }

  async function authorize(args, turn, preview) {
    const quote = id(args.authorization_quote).trim();
    if (!quote || !turn.userText.includes(quote)) throw new Error('请引用本轮用户明确要求发送或结束的原文。');
    await turn.assertActive();
    if (!await confirm(preview)) throw new Error('用户取消了共享操作。');
  }

  return { list, detail, open, invoke, decorate };
}

function requestId(...parts) {
  return createHash('sha256').update(key(...parts)).digest('hex');
}
