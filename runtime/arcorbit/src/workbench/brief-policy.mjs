import { createHash } from 'node:crypto';
export const briefVersion = content => createHash('sha256').update(String(content ?? '')).digest('hex');
export function briefReadiness(session, content) {
  const pending=session?.brief_pending_message;
  if(!pending)return {ready:true,reason:''}; // Direct todos have no unsummarized discussion.
  const review=session.brief_review;
  const ready=review?.message_id===pending && review.content_version===briefVersion(content);
  return {ready,reason:ready?'':'最新讨论尚未核对。交给 Auto 前，请在授权回合读取待办，核对目标和执行范围后提交 review。'};
}
export function briefSnapshot(content, session, at=new Date().toISOString()) {
  return {content:String(content??''),version:briefVersion(content),message_id:session?.brief_review?.message_id||'',at};
}
export function briefChanged(active, task) {
  return Boolean(active?.brief_snapshot && (!task || active.brief_snapshot.version!==briefVersion(task.content)));
}
export const CHAT_BRIEF_INSTRUCTIONS = '优先处理用户本轮请求；待办用于保留围绕任务目标、对后续工作有用的双方讨论结论。有实质新结论时按需维护，目标未明时如实保留，区分事实、已定决定与待确认建议。待办维护不替代本轮工作，无需例行读写或播报维护回执。';
export const AUTO_BRIEF_INSTRUCTIONS = 'Auto 使用本次绑定的待办说明版本，正文只读，禁止修改任务目标、范围或完成标准。进展走 report；需要改变要求时提出建议并进入 waiting_user，不得通过修改正文解决问题。用户补充消息不自动改变已绑定目标；涉及目标变化时先暂停并回到普通 Chat。';
