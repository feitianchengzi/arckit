import { createHash } from 'node:crypto';
export const briefVersion = content => createHash('sha256').update(String(content ?? '')).digest('hex');
export function briefReadiness(session, content) {
  const pending=session?.brief_pending_message;
  if(!pending)return {ready:true,reason:''}; // Direct todos have no unsummarized discussion.
  const review=session.brief_review;
  const ready=review?.message_id===pending && review.content_version===briefVersion(content);
  return {ready,reason:ready?'':'最新讨论尚未核对到待办说明，请在普通 Chat 中整理后再交给 Auto。'};
}
export function briefSnapshot(content, session, at=new Date().toISOString()) {
  return {content:String(content??''),version:briefVersion(content),message_id:session?.brief_review?.message_id||'',at};
}
export function briefChanged(active, task) {
  return Boolean(active?.brief_snapshot && (!task || active.brief_snapshot.version!==briefVersion(task.content)));
}
export const CHAT_BRIEF_INSTRUCTIONS = '普通 Chat 维护待办正文为当前有效的工作说明：目标背景、范围约束、已确认要求、完成标准、必要资料与待确认问题。仅把用户明确新增、修改、撤销的要求合并进去；未获认可的 Agent 建议不得写成已确认要求。进展、尝试、测试和完成声明走 report/共享工作记录，不堆入正文。先 read，必要时使用 update（提供 reason）；无变化不重写。结束回复前对主待办调用 review，携带最新 read/update 返回的 version，声明已核对本轮讨论；review 只是核对回执，不是验收或完成。更新成功后简短说明变化；冲突重读再判断，不覆盖他人修改。';
export const AUTO_BRIEF_INSTRUCTIONS = 'Auto 使用本次绑定的待办说明版本，正文只读，禁止修改任务目标、范围或完成标准。进展走 report；需要改变要求时提出建议并进入 waiting_user，不得通过修改正文解决问题。用户补充消息不自动改变已绑定目标；涉及目标变化时先暂停并回到普通 Chat。';
