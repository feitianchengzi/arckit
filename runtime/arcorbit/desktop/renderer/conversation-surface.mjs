import {
  isConversationSurfaceMessageVisible,
  transcriptMessageType,
} from "../../src/desktop/transcript-presentation.mjs";
import { renderRestrictedMarkdown } from "./restricted-markdown.mjs";

const ACTIVE_STATUSES = new Set(["streaming", "started", "running", "in_progress"]);

export function createConversationSurface({
  element,
  jumpButton,
  formatTime = (value) => String(value || ""),
  onApproval = null,
  deferOffscreenLayout = false,
  includeExecution = false,
  initialMessageCount = Infinity,
  onExternalLink = null,
  clipboard = globalThis.navigator?.clipboard,
  performAction = (action) => action(),
  requestFrame = globalThis.requestAnimationFrame || ((callback) => callback()),
} = {}) {
  if (!element || !jumpButton) throw new Error("Conversation Surface requires an element and jump button.");
  let followingLatest = true;
  let explicitSmoothScroll = false;
  let pendingRenderScroll = null;
  let activeContextId = "conversation:default";
  let nextFrameToken = 0;
  let restoreGeneration = 0;
  let settlingLatest = false;
  let suspended = false;
  let deferredRender = null;
  const contextScrollStates = new Map();
  let renderedOrder = [];
  let renderedSignatures = new Map();
  const visibleCounts = new Map();
  let lastRenderInput = null;
  let olderFramePending = false;
  let earliestVisibleId = null;
  let availableMessageCount = 0;

  const isNearBottom = () => element.scrollHeight - element.scrollTop - element.clientHeight < 72;
  const updateJumpButton = () => jumpButton.classList.toggle("hidden", followingLatest || isNearBottom());
  const saveContextScrollState = (captureAnchor = false) => {
    if (suspended || activeContextId === null) return;
    let anchor = contextScrollStates.get(activeContextId)?.anchor || null;
    if (captureAnchor && deferOffscreenLayout && !followingLatest) {
      const top = element.getBoundingClientRect().top + element.clientTop;
      const node = [...element.children].find(node => node.dataset.conversationMessageId && node.getBoundingClientRect().bottom > top);
      anchor = node ? { id: node.dataset.conversationMessageId, offset: node.getBoundingClientRect().top - top } : null;
    }
    contextScrollStates.set(activeContextId, { followingLatest, scrollTop: element.scrollTop, anchor });
  };
  const restoreReadingPosition = (restored) => {
    const node = restored.anchor && [...element.children].find(node => node.dataset.conversationMessageId === restored.anchor.id);
    if (!node) { element.scrollTop = restored.scrollTop; return; }
    // Offscreen heights are estimates. Restore a message and its visible offset,
    // not a pixel coordinate based on the previous context's measured heights.
    const generation = ++restoreGeneration;
    node.scrollIntoView({ block: "start", behavior: "instant" });
    const align = () => {
      if (suspended || generation !== restoreGeneration || !element.contains(node)) return;
      element.scrollTop += node.getBoundingClientRect().top - element.getBoundingClientRect().top - element.clientTop - restored.anchor.offset;
      saveContextScrollState();
      updateJumpButton();
    };
    align();
    requestFrame(() => { align(); requestFrame(align); });
  };
  const scrollToLatest = ({ behavior = "instant" } = {}) => {
    if (suspended) { followingLatest = true; return; }
    restoreGeneration += 1;
    followingLatest = true;
    explicitSmoothScroll = behavior === "smooth";
    element.scrollTo({ top: element.scrollHeight, behavior });
    saveContextScrollState();
    updateJumpButton();
    if (deferOffscreenLayout && behavior !== "smooth") {
      const generation = restoreGeneration;
      settlingLatest = true;
      const settle = (remaining) => {
        if (generation !== restoreGeneration || !followingLatest) return;
        element.scrollTop = element.scrollHeight;
        if (remaining) requestFrame(() => settle(remaining - 1));
        else { settlingLatest = false; saveContextScrollState(); updateJumpButton(); }
      };
      requestFrame(() => settle(2));
    }
  };
  const handleScroll = () => {
    if (suspended) return;
    if (!explicitSmoothScroll && !settlingLatest) followingLatest = isNearBottom();
    saveContextScrollState();
    updateJumpButton();
    // Keep the first paint bounded. Earlier history is revealed as the reader
    // reaches the top, preserving the visible message anchor while prepending.
    if (!followingLatest && element.scrollTop < 200 && !olderFramePending
      && (visibleCounts.get(activeContextId) || initialMessageCount) < availableMessageCount) {
      olderFramePending = true;
      const contextId = activeContextId;
      requestFrame(() => {
        olderFramePending = false;
        if (suspended || contextId !== activeContextId || !lastRenderInput) return;
        visibleCounts.set(contextId, (visibleCounts.get(contextId) || initialMessageCount) + initialMessageCount);
        earliestVisibleId = null;
        render(lastRenderInput);
      });
    }
  };
  const handleUserScrollIntent = () => {
    if (suspended) return;
    restoreGeneration += 1;
    settlingLatest = false;
    explicitSmoothScroll = false;
    followingLatest = false;
    pendingRenderScroll = null;
    saveContextScrollState();
    updateJumpButton();
  };
  const handleScrollEnd = () => {
    if (suspended) return;
    if (settlingLatest) return;
    if (deferOffscreenLayout && explicitSmoothScroll) { scrollToLatest(); return; }
    explicitSmoothScroll = false;
    followingLatest = isNearBottom();
    saveContextScrollState();
    updateJumpButton();
  };
  const flushRenderScroll = (frameToken) => {
    const pending = pendingRenderScroll;
    if (!pending || pending.frameToken !== frameToken) return;
    pendingRenderScroll = null;
    if (pending.contextId !== activeContextId) return;
    scrollToLatest();
  };
  const scheduleRenderScroll = () => {
    if (pendingRenderScroll?.contextId === activeContextId) return;
    const frameToken = ++nextFrameToken;
    pendingRenderScroll = { contextId: activeContextId, frameToken };
    requestFrame(() => flushRenderScroll(frameToken));
  };

  element.addEventListener("scroll", handleScroll, { passive: true });
  element.addEventListener("scrollend", handleScrollEnd, { passive: true });
  for (const eventName of ["wheel", "touchstart", "pointerdown", "keydown"]) {
    element.addEventListener(eventName, handleUserScrollIntent, { passive: true });
  }
  jumpButton.addEventListener("click", () => {
    pendingRenderScroll = null;
    scrollToLatest({ behavior: "smooth" });
  });

  function bindActions(messages, root = element) {
    root.querySelectorAll("[data-conversation-approval]").forEach((button) => button.addEventListener("click", () => {
      const message = messages.find((item) => item.approval_request_id === button.dataset.conversationApproval);
      if (message && onApproval) onApproval(message, button.dataset.conversationApprovalDecision);
    }));
    root.querySelectorAll("[data-task-markdown-external-link]").forEach((button) => button.addEventListener("click", () => {
      if (onExternalLink) onExternalLink(button.dataset.taskMarkdownExternalLink);
    }));
    root.querySelectorAll("[data-conversation-copy-code]").forEach((button) => button.addEventListener("click", () => {
      void Promise.resolve(performAction(() => copyConversationCode(button, { clipboard }))).catch(() => {});
    }));
  }

  function activateContext(contextId) {
    const nextContextId = contextId === undefined ? "conversation:default" : `conversation:${String(contextId || "empty")}`;
    if (nextContextId === activeContextId) return { changed: false, restored: null };
    saveContextScrollState(true);
    restoreGeneration += 1;
    activeContextId = nextContextId;
    settlingLatest = false;
    pendingRenderScroll = null;
    explicitSmoothScroll = false;
    renderedOrder = [];
    renderedSignatures = new Map();
    earliestVisibleId = null;
    const restored = contextScrollStates.get(activeContextId) || null;
    followingLatest = restored?.followingLatest ?? true;
    return { changed: true, restored };
  }

  function render({ contextId, messages = [], emptyHtml = "" } = {}) {
    if (suspended) { deferredRender = {contextId, messages, emptyHtml}; return; }
    const context = activateContext(contextId);
    lastRenderInput = { contextId, messages, emptyHtml };
    const allMessages = messages.filter(m => isConversationSurfaceMessageVisible(m) || (includeExecution && Boolean(m.content)));
    availableMessageCount = allMessages.length;
    let count = visibleCounts.get(activeContextId) || initialMessageCount;
    if (!followingLatest && earliestVisibleId) {
      const anchorIndex = allMessages.findIndex(m => m.id === earliestVisibleId);
      if (anchorIndex >= 0) count = Math.max(count, allMessages.length - anchorIndex);
    }
    visibleCounts.set(activeContextId, count);
    const visibleMessages = allMessages.slice(Math.max(0, allMessages.length - count));
    earliestVisibleId = visibleMessages[0]?.id || null;
    const entries = visibleMessages.map((message, index) => {
      const id = String(message.id || `conversation-${index}`);
      const type = transcriptMessageType(message);
      return { message, id, type, signature: messageRenderSignature(message, type) };
    });
    const nextOrder = entries.map((entry) => `${entry.id}:${entry.type}`);
    const shouldFollow = followingLatest;
    let changed = false;
    const sameStructure = nextOrder.length === renderedOrder.length && nextOrder.every((key, index) => key === renderedOrder[index]);
    let readingState = context.changed ? context.restored : null;
    if (deferOffscreenLayout && !context.changed && !sameStructure && !shouldFollow) {
      saveContextScrollState(true);
      readingState = contextScrollStates.get(activeContextId);
    }
    if (deferOffscreenLayout) element.classList.toggle("conversation-deferred-layout", visibleMessages.length > 100);
    if (!sameStructure || entries.length === 0) {
      const html = entries.length
        ? entries.map(({ message, id }) => renderConversationSurfaceMessage(message, { formatTime, approvalEnabled: Boolean(onApproval), messageId: id })).join("")
        : emptyHtml;
      if (context.changed || element.innerHTML !== html) {
        element.innerHTML = html;
        bindActions(visibleMessages);
        changed = true;
      }
    } else {
      const currentNodes = new Map([...element.querySelectorAll("[data-conversation-message-id]")]
        .map((node) => [String(node.dataset.conversationMessageId || ""), node]));
      for (const entry of entries) {
        if (renderedSignatures.get(entry.id) === entry.signature) continue;
        const current = currentNodes.get(entry.id);
        const replacement = current && conversationNodeFromHtml(element, renderConversationSurfaceMessage(entry.message, {
          formatTime,
          approvalEnabled: Boolean(onApproval),
          messageId: entry.id
        }));
        if (!current || !replacement || current.tagName !== replacement.tagName) {
          element.innerHTML = entries.map(({ message, id }) => renderConversationSurfaceMessage(message, {
            formatTime,
            approvalEnabled: Boolean(onApproval),
            messageId: id
          })).join("");
          bindActions(visibleMessages);
          changed = true;
          break;
        }
        current.className = replacement.className;
        current.innerHTML = replacement.innerHTML;
        bindActions([entry.message], current);
        changed = true;
      }
    }
    renderedOrder = nextOrder;
    renderedSignatures = new Map(entries.map((entry) => [entry.id, entry.signature]));
    if (readingState && !followingLatest) {
      restoreReadingPosition(readingState);
      saveContextScrollState();
      updateJumpButton();
    } else if ((changed || context.changed) && shouldFollow) scheduleRenderScroll();
    else updateJumpButton();
  }

  return {
    render,
    // Call before hiding and after showing. Chat event consumption continues;
    // only DOM/layout work waits until geometry is available again.
    setSuspended(value) {
      if (suspended === Boolean(value)) return;
      if (value) {
        saveContextScrollState(true);
        suspended = true;
        restoreGeneration += 1;
        pendingRenderScroll = null;
        settlingLatest = false;
        explicitSmoothScroll = false;
        return;
      }
      suspended = false;
      const restored = contextScrollStates.get(activeContextId);
      if (!followingLatest && restored) restoreReadingPosition(restored);
      const queued = deferredRender;
      deferredRender = null;
      if (queued) render(queued);
      if (followingLatest) scrollToLatest();
      else updateJumpButton();
    },
    followLatest() { followingLatest = true; saveContextScrollState(); },
    isFollowingLatest() { return followingLatest; },
    isNearBottom,
    scrollToLatest,
  };
}

export async function copyConversationCode(button, { clipboard = globalThis.navigator?.clipboard, setTimer = globalThis.setTimeout } = {}) {
  const code = button.closest(".chat-code-block")?.querySelector("code")?.textContent || "";
  if (!clipboard?.writeText) throw new Error("当前环境不支持复制代码。");
  await clipboard.writeText(code);
  button.textContent = "已复制";
  setTimer?.(() => { button.textContent = "复制"; }, 1200);
}

export function productReceipt(result, identity = '') {
  const label = {'task.read':'读取待办','task.update':'修改待办','task.review':'核对待办','task.create':'创建待办',
    'task.bind':'关联待办','publication.start':'发布','idea.execute':'Idea 接入','publication.read':'发布记录','idea.propose':'Idea 修改建议','feedback.read':'查看反馈','feedback.convert':'反馈转待办','feedback.reply':'回复反馈',executions:'查看执行'}[result.action] || '操作';
  const link = (kind,id,text) => id ? `<button type="button" class="secondary-button" data-product-source="${kind}" data-source-project="${escapeHtml(result.project_id)}" data-source-id="${escapeHtml(id)}">${text} #${escapeHtml(id)}</button>` : '';
  const state = result.status === 'recorded' ? '已记录运行，打开查看状态' :
    result.status === 'failed' ? '失败 · ' + result.error :
    result.status === 'completed' ? '已完成' : result.status === 'running' ? '执行中' : '待确认';
  const retry = result.status === 'failed' && result.feedback_id ?
    `<button type="button" class="secondary-button" data-recover-feedback="${escapeHtml(result.feedback_id)}" data-source-project="${escapeHtml(result.project_id)}" data-recover-action="${escapeHtml(result.action)}">核对后重试</button>` : '';
  return `<div class="chat-native-result" ${identity}><span>${escapeHtml(label)} · ${escapeHtml(state)}</span>
    ${link('feedback',result.feedback_id,'反馈')}${link('task',result.task_id,'待办')}${link('execution',result.execution_id,'执行')}
    ${link('release',result.run_id,'发布')}${escapeHtml(result.run_status || '')}${link('idea',result.idea_id,'Idea')}${retry}</div>`;
}

export function renderConversationSurfaceMessage(message, { formatTime = (value) => String(value || ""), approvalEnabled = true, messageId = String(message?.id || "") } = {}) {
  const type = transcriptMessageType(message);
  const identity = `data-conversation-message-id="${escapeHtml(messageId)}" data-conversation-message-type="${escapeHtml(type)}"`;
  const time = formatTime(message.updated_at || message.created_at);
  const status = String(message.status || "completed").toLowerCase();
  if (type === 'loop' || type === 'structured') {
    return `<details class="chat-reasoning" ${identity}><summary>${escapeHtml(message.kind === 'error' || status === 'failed' ? '执行异常' : '执行进展')} · ${escapeHtml(time)}</summary><div>${renderConversationMarkdown(message.content || '')}</div></details>`;
  }
  if (type === "reasoning") {
    return `<details class="chat-reasoning" ${identity}><summary>思考过程 · ${escapeHtml(time)}</summary><div>${escapeHtml(message.content)}</div></details>`;
  }
  if (type === 'tool' && message.native_result?.product_action) return productReceipt(message.native_result,identity);
  if (type === 'tool' && message.native_result?.action === 'scheduled_plan.create') {
    const plan = message.native_result.plan;
    const timing = plan.next_at == null ? '无后续运行' : new Intl.DateTimeFormat('zh-CN', {
      dateStyle: 'short', timeStyle: 'short', timeZone: plan.time_zone
    }).format(plan.next_at);
    return `<button type="button" class="chat-native-result scheduled-chat-receipt" ${identity} data-scheduled-plan="${escapeHtml(plan.id)}">
      <span><strong>${escapeHtml(plan.name)}</strong>
      <small>${escapeHtml(plan.project_name)} · ${plan.enabled ? '已启用' : '已暂停'}</small>
      <small>下次运行 ${escapeHtml(timing)} · ${escapeHtml(plan.time_zone)}</small></span><span>打开计划 →</span></button>`;
  }
  if (type === 'tool' && message.native_result?.action === 'publication.start') {
    const run = message.native_result;
    return `<button type="button" class="chat-native-result" ${identity} data-publication-run="${escapeHtml(run.run_id)}" data-publication-project="${escapeHtml(run.project_id)}">
      <span><strong>${escapeHtml(run.name)}</strong><small>发布运行已记录</small></span><span>查看发布记录 →</span></button>`;
  }
  if (type === "tool" && message.native_result?.task) {
    const r=message.native_result,t=r.task;
    if (['read','update','review'].includes(r.action)) return `<details class="chat-native-result" ${identity}><summary>待办 #${escapeHtml(t.id)} · ${r.action==='update'?'已更新':r.action==='review'?'已核对':'已读取'}</summary><button type="button" data-native-task="${escapeHtml(t.id)}">打开待办对话</button></details>`;
   return `<button type="button" class="chat-native-result" ${identity} data-native-task="${escapeHtml(t.id)}"><span><strong title="${escapeHtml(t.title)}">${escapeHtml(t.title)}</strong><small>#${escapeHtml(t.id)} · ${escapeHtml(t.state)} · ${r.associated?"对应当前会话":r.action=== "create"?"从本会话创建": "已读取最新结果"}</small></span><span>打开对话 →</span></button>`;
  }
  if (type === "tool") {
    const glyph = ["failed", "error"].includes(status) ? "!" : ACTIVE_STATUSES.has(status) ? "◌" : "✓";
    return `<div class="chat-tool" ${identity}><span>${glyph}</span><span>${escapeHtml(message.content || "使用工具")}</span><small>${escapeHtml(messageStatusLabel(status))}</small></div>`;
  }
  if (type === "approval") {
    const approvalButton = (decision, label, style) => `<button class="${style}-button" data-conversation-approval="${escapeHtml(message.approval_request_id)}" data-conversation-approval-decision="${decision}" type="button">${label}</button>`;
    const actions = status === "pending" && approvalEnabled
      ? `<div class="chat-approval-actions">
        ${approvalButton("accept", "允许本次操作", "primary")}
        ${message.approval_allow_turn ? approvalButton("accept_turn", "允许本轮维护", "secondary") : ""}
        ${approvalButton("decline", "拒绝", "secondary")}
      </div>`
      : `<small>${status === "completed" ? "已允许" : status === "pending" ? "等待在任务控制面板处理" : "已拒绝或已失效"}</small>`;
    return `<section class="chat-approval" ${identity}><p><strong>${escapeHtml(message.approval_title || "Codex 请求批准")}</strong><br><span>${escapeHtml(message.content)}</span></p>${actions}</section>`;
  }
  if (type === "error") return `<div class="chat-error conversation-error" ${identity} role="alert">${escapeHtml(message.content)}</div>`;
  const user = type === "user";
  const content = user
    ? escapeHtml(message.content).replaceAll("\n", "<br>")
    : message.content ? renderConversationMarkdown(message.content) : `<span class="chat-streaming-cursor">▍</span>`;
  const context=message.native_context;const tags=user&&context ? `<div class="chat-message-context">${[context.capability,...(context.refs||[])].filter(Boolean).map(x=>`<span>${escapeHtml(x.label)}</span>`).join("")}</div>` : "";
  const delivery = message.delivery_status ? `<span title="${escapeHtml(message.delivery_error || '')}">${escapeHtml(({queued:'等待送达',sending:'正在送达',delivered:'已送达',failed:'未送达',unknown:'送达未确认'})[message.delivery_status] || message.delivery_status)}${message.delivery_error ? ` · ${escapeHtml(message.delivery_error)}` : ''}</span>` : '';
  const label = user ? "你" : message.actor_label || "Codex";
  return `<article class="chat-message ${user ? "user" : "assistant"}" ${identity}><div class="chat-message-meta"><strong>${escapeHtml(label)}</strong><span>${escapeHtml(time)}</span>${delivery}${status === "interrupted" ? "<span>已停止</span>" : ""}</div><div class="chat-message-content">${content}${tags}</div></article>`;
}

export function renderConversationMarkdown(value) {
  return renderRestrictedMarkdown(value)
    .replaceAll("<pre>", `<div class="chat-code-block"><button data-conversation-copy-code type="button">复制</button><pre>`)
    .replaceAll("</pre>", "</pre></div>");
}

function messageStatusLabel(status) {
  return ({ streaming: "进行中", started: "进行中", running: "进行中", in_progress: "进行中", completed: "完成", interrupted: "已停止", failed: "失败", error: "失败" })[status] || status;
}

function messageRenderSignature(message, type) {
  return JSON.stringify([
    type,
    message.role || "",
    message.kind || "",
    message.content || "",
    JSON.stringify(message.native_context||null),JSON.stringify(message.native_result||null),
    message.status || "", message.delivery_status || "", message.delivery_error || "",
    message.approval_request_id || "",
    message.approval_title || "",
    message.approval_allow_turn === true,
    message.actor_label || "",
    message.updated_at || message.created_at || ""
  ]);
}

function conversationNodeFromHtml(element, html) {
  const document = element.ownerDocument;
  if (!document?.createElement) return null;
  const template = document.createElement("template");
  template.innerHTML = html;
  return template.content.firstElementChild;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[character]);
}
