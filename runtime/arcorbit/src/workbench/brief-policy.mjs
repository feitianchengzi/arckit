import { createHash } from 'node:crypto';
export const briefVersion = content => createHash('sha256').update(String(content ?? '')).digest('hex');
export function briefReadiness(session, content) {
  const pending=session?.brief_pending_message;
  if(!pending)return {ready:true,reason:''}; // Direct todos have no unsummarized discussion.
  const review=session.brief_review;
  const ready=Boolean(review?.message_id) && review.content_version===briefVersion(content);
  return {ready,reason:ready?'':'当前待办正文尚未核对。请在任务 Chat 中核对最新范围并继续 Auto。'};
}
export function briefSnapshot(content, session, at=new Date().toISOString()) {
  return {content:String(content??''),version:briefVersion(content),message_id:session?.brief_review?.message_id||'',at};
}
export function briefChanged(active, task) {
  return Boolean(active?.brief_snapshot && (!task || active.brief_snapshot.version!==briefVersion(task.content)));
}
export const CHAT_CONTEXT_INSTRUCTIONS = [
  '优先处理用户本轮请求。同一对话已有充分上下文时，沿用仍适用的要求和决定。',
  '形成会影响后续工作的要求、决定或未决问题时，判断后续谁需要恢复它、在什么范围内有效，以及从哪里能找到它。任务内的有效说明适合放在待办，跨任务仍有效的要求优先维护在项目已有的相应载体，按需要留下引用。沿用项目约定和现有权限选择维护方式。',
  '区分已确认的要求、可核实的事实和待确认事项。候选方案、试探性的提问和执行进度不改变已确认的工作说明。'
].join('\n');

export const CHAT_BRIEF_INSTRUCTIONS = [
  '待办正文保存当前有效的任务目标、范围、要求、完成标准和影响接续的未决问题。接手或恢复时缺少任务上下文、发现正文已从外部变更，或准备更新正文、正式交接时，读取最新待办。普通连续对话按实际需要读取。',
  '本轮实质改变了后续接续所需的信息时，在当前正文上合并变化，保留仍有效的旧要求和必要引用。替换关系不明确时，保留原要求并标明待确认的问题。语义未变时沿用正文，无需例行写入或提交核对回执。'
].join('\n');
export const AUTO_BRIEF_INSTRUCTIONS = 'Auto 使用本次绑定的待办说明版本，正文只读，禁止修改任务目标、范围或完成标准。进展走 report；需要改变要求时提出建议并进入 waiting_user，不得通过修改正文解决问题。用户补充消息不自动改变已绑定目标；涉及目标变化时先暂停并回到普通 Chat。';
