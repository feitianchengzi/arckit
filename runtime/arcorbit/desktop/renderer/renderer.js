import { createConversationOverview, historyRows } from './conversation-overview.mjs';
import { createWorkspacePanels } from './workspace-panels.mjs';
import { createWorkspaceSidebar } from './workspace-sidebar.mjs';
import {executionItems,belongsToAutoChat} from './auto-chat-context.mjs';
import { createChatWorkSurface } from './chat-work-surface.mjs';
import { createAutomationDecisionReviews } from './automation-decision-reviews.mjs';
import { createChatConsultationSurface } from './chat-consultation-surface.mjs';
import { productExecutionCounts } from './conversation-executions.mjs';
import { chatSessionStatuses, createChatSessionDecisionStatus } from './chat-session-status.mjs';
import { createConversationExecutionSurface } from './conversation-execution-surface.mjs';
import { createNetworkSettingsForm } from './network-settings-form.mjs';
import { createStallDiagnostics } from './stall-diagnostics.mjs';
import { createChatGitSurface, gitSummaryButton, gitSummary, gitSummaryMarkup } from './chat-git-surface.mjs';
import { createChatGitState } from './chat-git-state.mjs';
import { taskCreationAutomation } from './task-creation-automation.mjs';
import { taskCreationSettingsKey, taskCreationSelection, readTaskCreationSettings, writeTaskCreationSettings, restoreTaskCreationSettings } from './task-creation-settings.mjs';
import { executorLabel } from './executor-label.mjs';
import { defaultWorkFilters } from './task-filter-defaults.mjs';
import { createChatFilesSurface } from './chat-files-surface.mjs';
import { createChatNativeSurface } from './chat-native-surface.mjs';
let chatNativeSurface=null;
let chatWorkSurface=null;
import { initializeGlobalTopbarMenus } from './global-topbar-menus.mjs';
import { productScope, includesProject, scopedChatProjects, syncSummary, createChatScopeController } from './global-context.mjs';
import { applyWorkSyncHealth } from './work-sync-health.mjs';
import { openMemberAddSheet } from "./project-member-add.mjs";
import { createEngineeringSurface } from './engineering-surface.mjs';
import { createScheduledTasksPage } from './scheduled-tasks.mjs';
import { createProductPageTabs, createProductWorkspace, groupProjects, isProductWorkspacePage, productStage } from './product-workspace.mjs';
import { createReleaseSurface } from "./release-surface.mjs";
import { createProductSurface } from "./product-surface.mjs";
import { createConversationComposer } from "./conversation-composer.mjs";
import { createCodexSettingsForm } from "./codex-settings-form.mjs";
import {
  normalizeCodexExecutionSettings,
  normalizeCodexSettings,
  validateCodexExecutionSettingsPatch
} from "../../src/codex-model-settings.mjs";
import {
  isConversationSurfaceMessageVisible,
  statusGlyph,
  structuredResultPresentation,
  summarizeLoopStatus,
  summarizeToolActivity,
  transcriptMessageType
} from "../../src/desktop/transcript-presentation.mjs";
import { renderRestrictedMarkdown, resolveWorkTaskReference, workTaskReference, workTaskReferenceSelection } from "./restricted-markdown.mjs";
import { summarizeAutomationExecution } from "../../src/desktop/automation-execution-summary.mjs";
import { createConversationSurface } from "./conversation-surface.mjs";
import {
  buildTaskCommentContent,
  normalizeTaskAttachmentUrl,
  parseTaskAttachmentContent,
  taskAttachmentFileName,
  taskCommentTextToMarkdown
} from "../../src/work-task-attachment-content.mjs";
import {
  captureTaskAttachmentRequest,
  invalidateTaskAttachmentCaches,
  isTaskAttachmentRequestCurrent,
  taskAttachmentIdentityKey
} from "../../src/work-task-attachment-cache.mjs";
import { createChatStateCoordinator } from "./chat-state-coordinator.mjs";
import { installChatResize } from "./chat-resize.mjs";
import { CHAT_SESSION_PREVIEW_LIMIT, chatSessionVisibility, chatSessionListGroups } from "./chat-session-groups.mjs";
import { installChatSessionSwipe } from "./chat-session-swipe.mjs";
import { createWorkQueryState, normalizeWorkQuery, workQueryKey } from "./work-query-state.mjs";
import { completedAcceptanceSelectionAfterSuccess, nextCompletedAcceptanceTaskId } from "./work-task-selection.mjs";
import { taskDisplayTitle } from "../../src/task-display-title.mjs";
import { initializeWindowControls } from "./window-controls.mjs";
import { activityOwnerMatchesRun, applyRunActivityPatch, createSingleFlightActivitySync } from "./run-activity-sync.mjs";
import {
  canManageProject,
  deriveAutomationGuidance,
  deriveWorkEligibilityGuidance,
  isCurrentProjectUser
} from "../../src/desktop/today-guidance.mjs";
import { createRetrievalStore, isCurrentSelection, createTriageGate } from "./retrieval-state.mjs";

const api = window.arckitDesktop;

const TASK_STATES = ["pending_review", "pending", "in_progress", "completed", "accepted", "cancelled", "blocked"];
const STATE_LABELS = {
  pending_review: "待评审",
  pending: "待处理",
  in_progress: "进行中",
  completed: "已完成",
  accepted: "已验收",
  cancelled: "已取消",
  blocked: "已阻塞"
};
const STATE_ICONS = {
  pending_review: "○",
  pending: "●",
  in_progress: "◌",
  completed: "✓",
  accepted: "◆",
  cancelled: "×",
  blocked: "!"
};
const FEEDBACK_STATE_LABELS = {
  pending: "待处理",
  accepted: "已确认",
  in_progress: "开发中",
  completed: "已完成",
  converted: "已转待办",
  ignored: "已忽略"
};
const RECOVERY_LABELS = {
  claim_failed: "领取任务失败",
  start_failed: "Runtime 启动失败",
  runtime_incomplete: "Runtime 尚未收束",
  completion_writeback_failed: "完成状态写回失败",
  external_state_change: "活动任务被外部修改",
  task_missing: "活动任务缺失",
  discovered_in_progress: "发现可恢复的进行中任务",
  multiple_active_tasks: "存在多个进行中任务",
  runtime_process_missing: "Runtime 进程未连接",
  safe_stop_requested: "正在安全停止",
  cli_handoff_failed: "Codex CLI 接管失败",
  case_reconciliation_failed: "Case 对账失败",
  case_binding_missing: "需要确认任务对应的 Case"
};
const RECOVERY_ACTION_LABELS = {
  retry_sync: "重新同步",
  retry_start: "重试同一任务",
  retry_case_reuse: "复用已有 Case",
  retry_as_new_case: "作为新事项继续",
  retry_cli_handoff: "重试切换到 CLI",
  retry_complete: "重试完成写回",
  feedback_continue: "补充说明并继续",
  accept_server_state: "接受服务器事实",
  mark_blocked: "标记为已阻塞"
};

function displayTaskTitle(task, fallback = "") {
  if (!task || typeof task !== "object") return taskDisplayTitle(task, fallback);
  return taskDisplayTitle(task.content ?? task.display_title ?? task.title, fallback || task.id);
}

function wireSelectableRow(row, { selected = false } = {}) {
  row.tabIndex = 0;
  row.setAttribute("role", "button");
  row.setAttribute("aria-selected", String(selected));
  row.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    row.click();
  });
}

const state = {
  setup: null,
  setupBusy: false,
  setupActionError: "",
  // 用户显式进入/停留在全屏 Setup（冷启动未就绪、presentSetup 检查、Setup 内动作）。
  // 为 false 时，后台 setup 事件不得把非阻塞状态弹成全屏「检测安装与登录状态」页。
  setupPresentationRequested: false,
  setupCleanupPlanDigest: "",
  setupCleanupPaths: [],
  setupRecoveryAssessmentDigest: "",
  setupRecoveryPaths: [],
  setupReviewPlanDigest: "",
  setupReviewPlanChanged: false,
  codexAuthMethod: "",
  codexAuthFlow: "",
  codexInstallMethod: "",
  page: "scheduled",
  selectedProjectId: "all", // Product workspace selection.
  selectedState: "pending",
  acceptanceFeedbackOnly: false,
  selectedTaskId: "",
  selectedPlatformTaskId: "",
  platformTaskSelectionIntentEpoch: 0,
  platformTaskSelectionContextEpoch: 0,
  selectedFeedbackId: "",
  snapshot: emptySnapshot(),
  platform: emptyPlatformSnapshot(),
  platformWorkFilter: "",
  platformWorkFilters: defaultWorkFilters(),
  workQuery: { key: "", projection: null, loading: false, error: "" },
  workQueryOffset: 0,
  platformTaskAttachments: {},
  pendingTaskCommentResources: {},
  platformTaskAttachmentPreviews: {},
  taskAttachmentCacheEpoch: 0,
  taskAttachmentIdentityEpoch: 0,
  feedbackFilter: "",
  feedbackState: "all",
  feedbackSort: "newest",
  feedbackLinkRecoveries: {},
  feedbackConversations: {},
  feedbackSnapshotEpoch: 0,
  feedbackConversationRequestSequence: 0,
  feedbackImagePreviews: {},
  feedbackImageInputs: {},
  organizationScopeId: "",
  organizationScopeChosen: false,
  organizationSection: "overview",
  selectedOrganizationMemberId: "",
  selectedOrganizationProjectId: "",
  settings: defaultSettings(),
  productFeedback: defaultProductFeedbackStatus(),
  authentication: defaultAuthentication(),
  loginGate: false,
  authType: "email",
  verificationCooldown: 0,
  authBusy: { verification: false, login: false, logout: false },
  authFeedback: { message: "", error: false },
  taskFilter: "",
  refreshing: false,
  manualSyncing: false
};

let platformActionResolver = null;
let platformActionReturnFocus = null;
let platformActionBackgroundInert = false;
let settingsSection = "account";
let settingsGeneration = 0;
let settingsReturnFocus = null;
let platformActionSubmitter = null;
let activeMemberAddSheet = null;
let platformActionBusy = false;
let platformActionDisabledControls = new Map();

const els = Object.fromEntries(Array.from(document.querySelectorAll("[id]")).map((element) => [element.id, element]));
const networkSettingsForm = createNetworkSettingsForm({ api, document, onSaved: network => { if (network) state.settings.network = network; } });
const codexSettingsForm = createCodexSettingsForm({
  api,
  elements: {
    yoloCheckbox: els.codexYoloMode,
    yoloSaveButton: els.saveCodexPermissionsButton, yoloFeedback: els.codexPermissionsFeedback,
    contexts: {
      chat: {
        model: els.codexChatModel, effort: els.codexChatEffort,
        modelList: els.codexChatModelOptions, effortList: els.codexChatEffortOptions,
        saveButton: els.saveCodexChatButton, feedback: els.codexChatFeedback
      },
      automation: {
        model: els.codexAutomationModel, effort: els.codexAutomationEffort,
        modelList: els.codexAutomationModelOptions, effortList: els.codexAutomationEffortOptions,
        saveButton: els.saveCodexAutomationButton, feedback: els.codexAutomationFeedback
      }
    },
    refreshButton: els.refreshCodexModelsButton,
    feedback: els.codexSettingsFeedback, catalogFeedback: els.codexCatalogFeedback
  },
  onSaved: (settings, patch) => { state.settings = normalizeSettings(patch ? { ...state.settings, codex: { ...state.settings.codex, ...Object.fromEntries(Object.keys(patch.codex).map(key => [key, settings.codex[key]])) } } : settings); }
});
let refreshQueued = false;
let refreshRunning = false;
let refreshPending = false;
let automationRefreshQueued = false;
let chatRefreshTimer = null;
let chatRefreshPromise = null;
let chatRefreshRequested = false;
let chatRefreshQuiet = true;
let chatRefreshResetOwner = false;
let renderedChatProjectOptions = "";
let renderedChatSessionList = "";
let chatCodexModels = [];
let chatCodexCatalogPromise = null;
let toastTimer;
let verificationTimer;
let workFilterTimer;
const taskInspectorRenders = new WeakMap();
let autoChatTarget = null;
let taskChatOpenVersion = 0;
let autoChatListProject = "";
let chatAutoHistory = {owner:'',selected:'',runId:'',run:null};
let chatSessionsDesktopCollapsed = false;
let chatTaskPanelMode = "detail";
let chatTaskDetailOwner = "";
let chatTaskDetailStatus = "idle";
let chatTaskDetailError = "";
const activityRefreshQueue = createSingleFlightActivitySync({
  consume: (event) => refreshVisibleAutomationActivity(event),
  isEligible: (event) => activityEventOwnerIsVisible(event),
  shouldPause: () => state.refreshing,
  schedule: (callback, delay) => window.setTimeout(callback, delay),
  onError: (error) => showToast(error.message)
});
const taskAttachmentPreviewQueue = [];
let activeTaskAttachmentPreviews = 0;
const TASK_ATTACHMENT_PREVIEW_CONCURRENCY = 3;
const feedbackImagePreviewQueue = [];
// 检索状态按 feedback id 独立缓存（与快照对象解耦），AI 分诊失败退避走 triageGate。
const retrievalStore = createRetrievalStore();
const triageGate = createTriageGate();
let activeFeedbackImagePreviews = 0;
const FEEDBACK_IMAGE_PREVIEW_CONCURRENCY = 3;
const collapsedChatProjectIds = new Set();
const chatProjectLimits = new Map();
const pendingChatActivity = new Set();
let chatListMode = 'active';
let chatListSearch = '';
let chatListAccount = '';
let cancelChatSessionSwipe = () => {};
const workQueryState = createWorkQueryState({ cacheLimit: 12 });
const WORK_QUERY_WINDOW_SIZE = 80;
const chatStateCoordinator = createChatStateCoordinator({
  api,
  normalizeSnapshot: normalizeChatSnapshot,
  onDraftSession: (previous, owner) => globalThis.arcorbitChatFiles?.chats.adoptDraftSession(previous, owner),
  createRequestId: () => window.crypto?.randomUUID?.() || `chat-${Date.now()}-${Math.random().toString(16).slice(2)}`,
  setTimer: window.setTimeout.bind(window),
  clearTimer: window.clearTimeout.bind(window)
});
function productPageScope() { return productScope(state.platform, state.selectedProjectId, chatAccountScope()); }
function chatAccountProjectScope() { return productScope(state.platform, 'all', chatAccountScope()); }
function chatWorkspaceProjects() {
  return scopedChatProjects(chatState().snapshot.projects, state.platform, chatAccountProjectScope());
}
const chatScopeController = createChatScopeController({
  coordinator: chatStateCoordinator,
  getScope: chatAccountProjectScope,
  getProjects: chatWorkspaceProjects,
  defaults: () => state.settings.codex.chat,
  storage: localStorage,
  keepAuthorizedSessions: true,
  isCurrentSnapshot: chatSnapshotMatchesAccount
});
const productViews = new Map();
function productViewKey() {
  const project = sidebarWorkspace();
  return JSON.stringify([chatAccountScope(),state.selectedProjectId,project?.local_project_id || '']);
}
function switchProductView(id) {
  const fields = ['platformWorkFilter','platformWorkFilters','selectedState','workQueryOffset',
    'selectedPlatformTaskId','feedbackFilter','feedbackState','feedbackSort','selectedFeedbackId'];
  productViews.set(productViewKey(),{
    fields:structuredClone(Object.fromEntries(fields.map(k => [k,state[k]]))),
    work:els.platformWorkTable.scrollTop, feedback:els.ordinaryFeedbackTable.scrollTop
  });
  state.selectedProjectId = id;
  const view = productViews.get(productViewKey());
  Object.assign(state,view?.fields || {
    platformWorkFilter:'',platformWorkFilters:defaultWorkFilters(),selectedState:'pending',workQueryOffset:0,
    selectedPlatformTaskId:'',feedbackFilter:'',feedbackState:'all',feedbackSort:'newest',selectedFeedbackId:''
  });
  markPlatformTaskSelectionIntent();
  clearTimeout(workFilterTimer);
  state.workQuery = {key:'',projection:null,loading:false,error:''};
  state.restoreWorkScroll = view?.work || 0;
  state.restoreFeedbackScroll = view?.feedback || 0;
}
async function selectProductWorkspace(projectId, { skipProduct = false, navigating = false } = {}) {
  scheduledReferencedProject = null;
  projectId = String(projectId || 'all');
  if (state.selectedProjectId === projectId) return;
  productWorkspace.closeDetails(false);
  switchProductView(projectId);
  state.selectedTaskId = '';
  if (navigating) return;
  if (state.page === 'work') await refreshWorkQuery();
  else render();
  if (!skipProduct && ['product-detail', 'idea', 'idea-add'].includes(state.page)) await productSurface.scopeChanged();
}
let chatComposer;
const chatConversationSurface = createConversationSurface({
  element: els.chatTranscript,
  includeExecution: true,
  deferOffscreenLayout: true,
  jumpButton: els.chatJumpLatestButton,
  formatTime,
  onApproval: (message, decision) => runAction(async () => {
    if (!chatState().owner.session_id) return;
    await chatStateCoordinator.decideApproval(message.approval_request_id, decision);
    renderChat();
  }),
  onExternalLink: (url) => runAction(() => api.openWorkExternalLink(url)),
  performAction: runAction,
});
const productSurface = createProductSurface({
  api, normalizeChatSnapshot, formatTime, performAction: runAction,
  getPlatform: () => state.platform,
  getScope: productPageScope,
  isAuthenticated: () => state.authentication.authenticated,
  onCatalogChange: renderProductWorkspace,
  navigate: async (page, projectId, feedbackId) => {
    if (projectId && state.selectedProjectId !== String(projectId)) await selectProductWorkspace(projectId, { skipProduct: true });
    if (feedbackId) state.selectedFeedbackId = String(feedbackId);
    await showPage(page);
    if (["feedback", "organization", "command"].includes(page)) await refreshSnapshot();
    if (page === 'feedback' && feedbackId && state.selectedFeedbackId === String(feedbackId)) openProductFeedbackDetail(feedbackId);
  }
});
let scheduledReferencedProject = null;
const placeSidebar = createWorkspaceSidebar(document);
function stageKey(id) {
  return JSON.stringify(['arcorbit.stage', chatAccountScope(), String(id)]);
}
function restoredStage(id, fallback = 'scheduled') {
  try {
    const page = localStorage.getItem(stageKey(id));
    if (page && productStage(page) === page) return page;
  } catch {}
  return fallback;
}
const productWorkspace = createProductWorkspace({
  root: document.getElementById('productWorkspace'),
  getProjects: () => state.platform.projects,
  getOrganizations: productOrganizations,
  onDetail: () => {
    chatTaskPanelMode = 'product';
    renderChatTaskPanel();
    globalThis.arcorbitChatFiles.sync();
  },
  selectProject: id => runAction(async () => {
    if (scheduledReferencedProject?.id === id) return;
    ++taskChatOpenVersion;
    scheduledReferencedProject = null;
    const target = restoredStage(id);
    chatTaskPanelMode = 'product';
    await selectProductWorkspace(id, { navigating: true });
    if (state.selectedProjectId === String(id)) await showPage(target);
  }),
  getLocalIdeas: productSurface.localIdeas,
  openLocalIdea: productSurface.openLocalIdea,
  deleteLocalIdea: productSurface.deleteLocalIdea,
  newIdea: productSurface.startNew
});
const releaseSurface = createReleaseSurface({
  api, normalizeChatSnapshot, formatTime, performAction: runAction,
  openDetails: focus => productWorkspace.openDetails('release', '发布对话', focus),
  closeDetails: () => productWorkspace.closeDetails(false),
  navigateSetup: projectId => bindProjectWorkspace(findWorkspace(projectId)),
  navigateChat: async project => {
    if (!project?.local_project_id) throw new Error("请先关联本地工作区。");
    await globalThis.arcorbitChatFiles.chats.newPage(project.local_project_id, state.settings.codex.chat);
    showPage("chat");
  }
});
const engineeringSurface = createEngineeringSurface({root: document.getElementById('engineeringView'), api, navigate: showPage, chatButton: document.getElementById('chatSkillsButton')});
const scheduledTasksPage = createScheduledTasksPage({
  root: document.getElementById('scheduledTasksView'),
  command: (action, input) => api.scheduledTasks
    ? api.scheduledTasks(action, input)
    : Promise.resolve({ projects: [], plans: [], runs: [] }),
  getProjectIds: () => scheduledReferencedProject ? [scheduledReferencedProject.id] : productPageScope().projectIds,
  async openChat(target) {
    const inside = includesProject(chatAccountProjectScope(), target.project_id);
    const page = state.page;
    if (inside) await globalThis.arcorbitChatFiles.chats.openSession(target.session_id);
    else await chatScopeController.selectDirectSession(target.session_id, () => state.page === page);
    if (state.page !== page) return;
    if (chatState().owner.session_id !== target.session_id) throw new Error('无法打开原待办 Chat。');
    globalThis.arcorbitChatFiles?.showChat({ followOwner: !inside });
    setChatTaskPanel('detail');
    showPage('chat');
  }
});
const scheduledSourceButton = document.getElementById('scheduledSourceButton');
let scheduledSourceSession = '';
function updateScheduledSource(session) {
  const sessionId = session?.task_id && state.authentication.authenticated && api.scheduledTasks ? session.id : '';
  if (sessionId === scheduledSourceSession) return;
  scheduledSourceSession = sessionId;
  scheduledSourceButton.hidden = true;
  if (!sessionId) return;
  api.scheduledTasks('source', { session_id: sessionId }).then(source => {
    if (scheduledSourceSession === sessionId) scheduledSourceButton.hidden = !source;
  }).catch(() => {});
}
let scheduledNavigationEpoch = 0;
async function showScheduledPlan(planId) {
  const epoch = ++scheduledNavigationEpoch;
  const snapshot = await api.scheduledTasks('snapshot');
  if (epoch !== scheduledNavigationEpoch) return;
  const plan = snapshot.plans.find(item => item.id === planId);
  if (!plan) throw new Error('该计划不可访问。');
  const projectId = String(plan.definition.project_id);
  const project = snapshot.projects.find(item => String(item.id) === projectId);
  if (!project) throw new Error('该计划所属产品不可访问。');
  if (includesProject(chatAccountProjectScope(), projectId)) {
    await selectProductWorkspace(projectId, { skipProduct: true });
  } else {
    scheduledReferencedProject = { ...project, id: projectId };
  }
  if (epoch !== scheduledNavigationEpoch) return;
  showPage('scheduled');
  return scheduledTasksPage.open(planId, snapshot);
}
scheduledSourceButton.onclick = () => runAction(async () => {
  if (!els.chatSessionMenu.hidden) setChatSessionMenuOpen(false, { restoreFocus:true });
  const sessionId = selectedChatSession()?.id;
  const source = await api.scheduledTasks('source', { session_id: sessionId });
  if (!source || sessionId !== selectedChatSession()?.id) throw new Error('来源计划不可用。');
  await showScheduledPlan(source.plan_id);
});
document.getElementById('productWorkspace').addEventListener('click', event => {
  const retry = event.target.closest('[data-recover-feedback]');
  if (retry) {
    const {sourceProject:project,recoverFeedback:id,recoverAction:action} = retry.dataset;
    if (!includesProject(chatAccountProjectScope(),project) ||
        selectedChatSession()?.remote_project_id !== project) {
      return showToast('来源范围已变化，请重新打开反馈。');
    }
    const text = '请先核对反馈 #' + id + (action === 'feedback.convert' ?
      ' 是否已转待办。已关联时返回原待办，未关联才按上次内容重新转待办。' :
      ' 的沟通记录，确认上次回复是否送达。先不重发。');
    const input = els.chatInput;
    if (input.disabled || input.readOnly || input.value.trim()) return showToast('请先处理当前输入，原草稿已保留。');
    input.value = text;
    input.dispatchEvent(new Event('input',{bubbles:true}));
    input.focus();
    return;
  }
  const source = event.target.closest('[data-product-source]');
  if (!source) return;
  const {sourceProject:project,sourceId:id,productSource:kind} = source.dataset;
  void runAction(async () => {
    if (!includesProject(chatAccountProjectScope(),project)) throw Error('来源产品已不可访问。');
    if (kind === 'task') return openWorkTaskReference(workTaskReference({project_id:project,id}));
    await selectProductWorkspace(project,{navigating:true});
    const account = chatAccountScope();
    if (String(state.selectedProjectId) !== project) return;
    if (kind === 'idea') return showPage('idea');
    if (kind === 'release') {
      await showPage('release');
      return releaseSurface.openRun(project,id);
    }
    await showPage(kind === 'feedback' ? 'feedback' : 'command');
    const page = state.page;
    await refreshSnapshot();
    if (account !== chatAccountScope() || state.selectedProjectId !== project || state.page !== page) return;
    if (kind === 'feedback') {
      const item = findFeedback(id);
      if (String(item.project_id) !== project) throw Error('反馈来源已变化。');
      state.feedbackFilter = '';
      state.feedbackState = 'all';
      state.selectedFeedbackId = id;
      renderPlatformFeedback();
      openProductFeedbackDetail(id);
      return;
    }
    const match = item => String(item.project_id) === project && String(item.execution_id || item.history_id || item.id) === id;
    const history = state.snapshot.execution_history?.find(match);
    if (history) return openWorkbench('review',history.run_id,{historyId:history.history_id,task:state.snapshot.tasks.find(t=>String(t.id)===String(history.task_id))});
    const active = state.snapshot.active_executions?.find(match);
    if (!active) throw Error('执行记录不可用。');
    state.snapshot = await api.selectAutomationExecution(active.execution_id);
    renderCommandCenter();
  });
});
els.chatTranscript.addEventListener('click', event => {
  const button = event.target.closest('[data-scheduled-plan]');
  if (button) void runAction(() => showScheduledPlan(button.dataset.scheduledPlan));
  const publication = event.target.closest('[data-publication-run]');
  if (publication) void runAction(async () => {
    const {publicationProject,publicationRun} = publication.dataset;
    if (!includesProject(chatAccountProjectScope(), publicationProject)) throw new Error('该发布记录所属产品不可访问。');
    await selectProductWorkspace(publicationProject, { skipProduct: true });
    showPage('release');
    await releaseSurface.openRun(publicationProject,publicationRun);
  });
});

const chatInspectorAttention = { auto:0, consultation:0 };
function setChatInspectorAttention(kind,count) {
  if(chatInspectorAttention[kind]===count)return;
  chatInspectorAttention[kind]=count;
  const updateBadge=(id,value,label)=>{
    const badge=document.getElementById(id);
    badge.hidden=!value;
    badge.textContent=value>99?'99+':value||'';
    badge.parentElement.setAttribute('aria-label',value?`${label}，${value} 项待处理`:label);
  };
  updateBadge('chatAutoBadge',chatInspectorAttention.auto,'Auto 执行记录');
  updateBadge('chatConsultationBadge',chatInspectorAttention.consultation,'协同');
  updateBadge('chatDetailsBadge',chatInspectorAttention.auto+chatInspectorAttention.consultation,'展开右侧面板');
}
document.addEventListener('chat-details-reveal', () => {
  const kind=chatInspectorAttention.auto?'auto':chatInspectorAttention.consultation?'consultation':'';
  if(kind){chatTaskPanelMode='detail';renderChatTaskPanel();}
});
chatNativeSurface=createChatNativeSurface({api,coordinator:chatStateCoordinator,getProject:selectedChatProject,getSession:selectedChatSession,render:renderChat,performAction:runAction,closeList:()=>setChatSessionsOpen(false),onTaskOpened:()=>setChatTaskPanel("detail")});
chatWorkSurface=createChatWorkSurface({api,coordinator:chatStateCoordinator,getSession:selectedChatSession,getProject:selectedChatProject,sendAuto:()=>sendChat({start_auto:true}),onDecisionAttention:count=>setChatInspectorAttention('auto',count),onDetail:renderAutoChat,render:renderChat});
const automationDecisionReviews = createAutomationDecisionReviews({
  root: document.getElementById('automationDecisionReviews'), api,
  getScope: () => {
    if (state.page !== 'command' || state.acceptanceFeedbackOnly || !state.authentication.authenticated || !api.automationDecisionReviews) return null;
    const scope = productPageScope();
    return { projectIds: scope.projectIds, key: JSON.stringify([taskAttachmentIdentityKey(state), scope.key, scope.projectIds]) };
  },
  openChat: (task, isCurrent) => openWorkTaskChat(task, '', { existingOnly: true, isCurrent })
});
function chatAccountScope() {
  const base = state.settings.task_source?.base_url;
  const userId = state.platform.user?.id;
  return state.authentication.authenticated && userId && base ? `${base}:${userId}` : '';
}
function conversationExecutionIdentity() {
  return chatAccountScope() || (state.authentication.authenticated ? '' : 'local');
}
const chatSessionDecisions = createChatSessionDecisionStatus({
  api,
  getScope: () => {
    const account = chatAccountScope();
    if (!account || !api.automationDecisionReviews) return null;
    const projectIds = state.platform.projects.map(project => String(project.id)).sort();
    return projectIds.length ? { projectIds, key: JSON.stringify([account, projectIds]) } : null;
  },
  onChange: () => {
    renderChatSessionStatuses();
    conversationExecutions.render();
  },
});
let conversationRuntimeAccount = '';
const conversationExecutions = createConversationExecutionSurface({
  document, storage: localStorage, escapeHtml, runAction,
  loadChat: () => api.chatSnapshot({ session_id: '' }),
  getIdentity: conversationExecutionIdentity,
  getRuntime: () => conversationRuntimeAccount && conversationRuntimeAccount === chatAccountScope() ? state.snapshot : null,
  getDecisions: chatSessionDecisions.records,
  onSnapshot: (chat, runtime, decisions) => {
    productWorkspace.renderCounts(productExecutionCounts({
      sessions: chat && chatSnapshotMatchesAccount(chat) ? chat.sessions : [], runtime: runtime || {}, decisions,
      workspaces: state.platform.projects,
    }));
  },
  openChat: async (sessionId, projectId) => {
    const opening = ++taskChatOpenVersion;
    const scopeKey = chatAccountProjectScope().key;
    const identity = conversationExecutionIdentity();
    const isCurrent = () => opening === taskChatOpenVersion
      && scopeKey === chatAccountProjectScope().key && identity === conversationExecutionIdentity();
    await chatScopeController.selectDirectSession(sessionId, isCurrent);
    if (!isCurrent() || chatState().owner.project_id !== projectId || chatState().owner.session_id !== sessionId) return false;
    globalThis.arcorbitChatFiles?.showChat({ followOwner: true });
    chatTaskPanelMode = 'detail';
    showPage('chat');
    els.chatInput.focus();
    return true;
  },
});
const consultationSurface = createChatConsultationSurface({
  api, getSession: selectedChatSession,
  pane:document.getElementById('chatConsultationPanel'),
  onAttention:count=>setChatInspectorAttention('consultation',count),
  onListChange: () => { renderChatSessionStatuses(); conversationOverview.render(); },
  getAccount: chatAccountScope,
  openChat: async id => {
    await chatStateCoordinator.flushDraft();
    const target = await api.chatConsultationsOpen({ id });
    await globalThis.arcorbitChatFiles.chats.openSession(target.session_id);
    globalThis.arcorbitChatFiles.showChat();
    showPage('chat');
  },
  openTask: task => openWorkTaskReference(workTaskReference(task)),
  performAction: runAction,
});
let chatWorkspaceProjectSwitch = null;
async function selectChatWorkspaceProject(projectId) {
  if (chatWorkspaceProjectSwitch) return chatWorkspaceProjectSwitch;
  if (!chatWorkspaceProjects().some(project => project.id === projectId)) throw new Error('请选择当前范围内的项目。');
  if (projectId === selectedChatProject()?.id) return;
  chatWorkspaceProjectSwitch = globalThis.arcorbitChatFiles.chats.newPage(projectId, state.settings.codex.chat);
  try { await chatWorkspaceProjectSwitch; } finally { chatWorkspaceProjectSwitch = null; renderChat(); }
}
const openStages = new Map();
const isWorkspaceVisible = () => state.page === 'chat' || isProductWorkspacePage(state.page);
function toolProjectId() {
  return (isProductWorkspacePage(state.page) ? sidebarWorkspace()?.local_project_id : selectedChatProject()?.id) || '';
}
function toolOwner() {
  const id = toolProjectId();
  return {project_id:id, session_id:state.page === 'chat' ? selectedChatSession()?.id || '' : ''};
}
function toolProjects() {
  return chatWorkspaceProjects().filter(p => !sidebarWorkspace() || p.id === toolProjectId());
}
function stagePages() {
  const key = productViewKey();
  if (!openStages.has(key)) openStages.set(key, createProductPageTabs());
  return openStages.get(key);
}
const stageTitle = new Map([...document.querySelectorAll('#productWorkspaceStages [data-page]')]
  .map(button => [button.dataset.page,button.querySelector('strong').textContent]));
stageTitle.set('product-detail','产品详情');
function currentStage() {
  return productStage(state.page) || (state.page === 'product-detail' ? state.page : '');
}
function followCenter(mode) {
  if (!['files','git'].includes(chatTaskPanelMode)) chatTaskPanelMode = mode;
}
const workspaceTabs = {
  scoped:() => Boolean(sidebarWorkspace()),
  stage:currentStage,
  inChat:() => state.page === 'chat',
  pages() {
    const pages = stagePages();
    return pages.list().map(id => ({id, title:stageTitle.get(id), retained:pages.isPinned(id)}));
  },
  retain(id) {
    const pages = stagePages();
    const wasPinned = pages.isPinned(id);
    pages.togglePin(id);
    if (wasPinned && currentStage() !== id) return workspaceTabs.open(id);
    globalThis.arcorbitChatFiles.sync();
  },
  label(page) {
    const row = page.session && els.chatSessionList.querySelector('[data-chat-session-id="'+CSS.escape(page.session)+'"]');
    const status = (row || null)?.querySelector('.chat-session-statuses')?.textContent || '';
    return '◌ ' + page.title + (page.input?.draft ? ' ●' : '') + (status ? ' · '+status : '');
  },
  open(id) {
    followCenter('product');
    return showPage(id);
  },
  close(id, fileActive) {
    const pages = stagePages();
    pages.close(id);
    if (currentStage() !== id) return globalThis.arcorbitChatFiles.sync();
    const files = globalThis.arcorbitChatFiles;
    const target = files.chats.list().find(page => page.project === toolProjectId() && page.id === files.chats.current());
    if (target && !fileActive && !pages.fallback()) return workspaceTabs.activateChat();
    return showPage(pages.fallback() || 'scheduled', null, fileActive);
  },
  fallback:(keepFile=false) => showPage(stagePages().fallback() || restoredStage(state.selectedProjectId), null, keepFile),
  activateChat() {
    followCenter('detail');
    if (state.page !== 'chat' || autoChatTarget) showPage('chat');
    else renderChat();
  },
  async ensureChat(id) {
    if (!id || id !== toolProjectId()) throw Error('工作区已切换。');
    if (state.page === 'chat') return;
    if (!chatWorkspaceProjects().some(item => item.id === id) && chatState().owner.project_id !== id) {
      throw Error('请先打开此产品的已有对话或将产品加入当前工作集。');
    }
    if (chatState().owner.project_id !== id || !globalThis.arcorbitChatFiles.chats.current()) await createSidebarChat(id);
    else workspaceTabs.activateChat();
    if (state.page !== 'chat' || selectedChatProject()?.id !== id) throw Error('请先打开该产品的对话。');
  },
  reset:() => openStages.clear()
};
function recentConversation() {
  return chatState().snapshot.sessions.find(item => item.project_id === toolProjectId());
}
const workspacePanels = createWorkspacePanels({
  select:setChatTaskPanel,
  create:() => runAction(() => createSidebarChat(toolProjectId())),
  resume:() => runAction(async () => {
    const session = recentConversation();
    if (!session) return;
    await globalThis.arcorbitChatFiles.chats.openSession(session.id);
    if (session.project_id !== toolProjectId() || session.id !== selectedChatSession()?.id) return;
    globalThis.arcorbitChatFiles.showChat();
    workspaceTabs.activateChat();
  })
});
function overviewScope() {
  const session = selectedChatSession();
  return JSON.stringify([productViewKey(),toolProjectId(),session?.id,session?.task_id,globalThis.arcorbitChatFiles?.chats.current()]);
}
function overviewData() {
  const session = selectedChatSession();
  const task = session?.task_id && chatTaskDetailStatus==='ready' && !state.platform.errors?.some(item=>!item.project_id || String(item.project_id)===String(session.remote_project_id))
    ? state.platform.tasks.find(item=>String(item.id)===String(session.task_id) && String(item.project_id)===String(session.remote_project_id)) : null;
  return {
    session,task,taskError:chatTaskDetailError || (chatTaskDetailStatus==='ready'&&!task?'待办不可用，查看详情':''),
    meta:task && [STATE_LABELS[task.state] || task.state,formatPriority(task.priority),taskExecutorName(task)].filter(Boolean).join(' · '),
    attachments:task && state.platformTaskAttachments[String(task.id)]?.items?.length,
    canEdit:task && canManagePlatformTask(task),
    detail:chatWorkSurface?.getDetail(),error:chatWorkSurface?.getDetailError(),
    requests:consultationSurface?.requests() || [],requestError:consultationSurface?.error(),
    mode:chatTaskPanelMode,attention:chatInspectorAttention.auto
  };
}
function openOverviewDocument(kind,id) {
  if (kind==='retry') return chatWorkSurface.refresh();
  if (kind==='retryRequests') return consultationSurface?.refresh();
  if (kind==='decisions') return document.querySelector('#chatAutoDecisionSlot [data-decision-review]')?.click();
  if (kind==='handoff' || kind==='approval') {
    globalThis.arcorbitChatFiles.showChat();
    workspaceTabs.activateChat();
    productWorkspace.closeTools();
    if (window.innerWidth<=1100) document.dispatchEvent(new Event('chat-details-close'));
    if (kind==='approval') {
      requestAnimationFrame(()=>document.querySelector('#chatTranscript [data-conversation-approval]')?.scrollIntoView({block:'center'}));
    } else document.querySelector('#chatAutoControls [data-auto]')?.focus();
    return;
  }
  if (kind==='auto') renderChatAutoHistory();
  if (kind==='request') void consultationSurface?.openDocument(id);
  if (kind==='task') renderChatTaskPanel();
  productWorkspace.closeTools();
  if (window.innerWidth<=1100) document.dispatchEvent(new Event('chat-details-close'));
}
const conversationOverview = createConversationOverview({
  read:overviewData, scopeKey:overviewScope, phase:automationPhaseLabel, time:formatDateTime, select:setChatTaskPanel,
  create:button=>runAction(()=> {
    const project = state.platform.projects.find(p=>p.local_project_id===toolProjectId());
    if (!project) throw Error('请先选择当前产品。');
    return createTask(button,{project_id:project.id});
  }),
  edit:task=>task && runAction(()=>editTask(task.id)),
  onDocument:openOverviewDocument
});
workspaceTabs.documents=conversationOverview;
document.getElementById('chatSidebarGit').addEventListener('click',()=>toolProjectId() ? chatGitSurface.open(toolProjectId()) : setChatTaskPanel('git'));
document.getElementById('chatSidebarFiles').addEventListener('click', () => setChatTaskPanel('files'));
globalThis.arcorbitChatFiles=createChatFilesSurface({api,workspace:workspaceTabs,getProjects:toolProjects,selectProject:selectChatWorkspaceProject,coordinator:chatStateCoordinator,onChatChanged:()=>renderChat(),getChatTitle:()=>selectedChatSession()?.title||'新对话',newChat:()=>globalThis.arcorbitChatFiles.chats.newPage(selectedChatProject()?.id||'',state.settings.codex.chat),
  canOpenChatPage:({project,session})=>session
    ? chatState().snapshot.sessions.some(item=>item.id===session && item.project_id===project)
    : chatWorkspaceProjects().some(item=>item.id===project),
  setChatSuspended:value=>chatConversationSurface.setSuspended(value),
  getOwner:toolOwner,
  isVisible:isWorkspaceVisible,getPanel:()=>chatTaskPanelMode,setPanel:setChatTaskPanel,
  closeList:()=>{productWorkspace.closeTools();if(window.innerWidth<=1100)document.dispatchEvent(new document.defaultView.Event('chat-details-close'));},openList:()=>document.dispatchEvent(new document.defaultView.Event('chat-details-open')),notify:showToast,
  getGitState:projectId=>globalThis.arcorbitChatGit?.get(projectId),
  refreshGit:projectId=>globalThis.arcorbitChatGit?.get(projectId)?.workspace?globalThis.arcorbitChatGit.refresh(projectId):globalThis.arcorbitChatGit?.retry()});
globalThis.arcorbitChatGit = createChatGitState({ api,
  getContext: () => ({ active: isWorkspaceVisible(), scope: chatAccountProjectScope().key,
    project_ids: chatGitProjects().map(p => p.id), selected_project_id: toolProjectId() }),
  onChange: scheduleChatGitRender });
function chatGitProjects() {
  const projects = chatWorkspaceProjects();
  const current = isProductWorkspacePage(state.page)
    ? chatState().snapshot.projects.find(item => item.id === toolProjectId())
    : selectedChatSession() && selectedChatProject();
  return current && !projects.some(project => project.id === current.id) ? [...projects, current] : projects;
}
const chatGitSurface = createChatGitSurface({api,selectProject:selectChatWorkspaceProject,states:globalThis.arcorbitChatGit,host:document.getElementById('chatGitPanel'),getProjects:chatGitProjects,getPanel:()=>chatTaskPanelMode,setPanel:setChatTaskPanel,getProjectId:toolProjectId,openDocument:doc=>globalThis.arcorbitChatFiles.openDocument(doc),refreshDocument:()=>globalThis.arcorbitChatFiles.refreshDocument(),editFile:path=>globalThis.arcorbitChatFiles.openFile(path),newChat:createSidebarChat,addReference:ref=>globalThis.arcorbitChatFiles.addGitReference(ref)});
let chatGitRenderFrame = null;
function scheduleChatGitRender() {
  if (!isWorkspaceVisible() || chatGitRenderFrame !== null) return;
  chatGitRenderFrame = requestAnimationFrame(() => {
    chatGitRenderFrame = null;
    if (isWorkspaceVisible()) renderChatGitState();
  });
}
function renderChatGitState() {
  for (const button of els.chatSessionList.querySelectorAll('[data-chat-git-project]')) {
    const id=button.dataset.chatGitProject, summary=gitSummary(globalThis.arcorbitChatGit?.get(id));
    button.innerHTML=gitSummaryMarkup(summary);button.title=summary.meaning;
    button.classList.toggle('is-muted',Boolean(summary.muted));
    button.setAttribute('aria-label',`${chatWorkspaceProjects().find(p=>p.id===id)?.name||id} Git：${summary.meaning}`);
  }
  chatGitSurface.render();
}
initializeWindowControls({
  api,
  closeButton: els.windowCloseButton,
  minimizeButton: els.windowMinimizeButton,
  maximizeButton: els.windowMaximizeButton,
  dragRegion: els.windowDragRegion,
  onError: (error) => showToast(error.message || "窗口控制失败")
});

const stallDiagnostics = createStallDiagnostics({
  root: document.getElementById('stallDiagnostics'), api,
  projects: () => chatWorkspaceProjects(),
  selectedProject: () => defaultChatDraftProject()?.id || '',
  onAnalyze: async ({text}, projectId) => {
    if (!chatWorkspaceProjects().some(p=>p.id === projectId)) throw new Error('所选工作区已不可用，请重新选择');
    if (chatState().sending) throw new Error('当前消息正在发送，请稍后重试');
    chatScopeController.capture();
    await chatStateCoordinator.flushDraft();
    await globalThis.arcorbitChatFiles.chats.newPage(projectId, state.settings.codex.chat, {draft:text});
    globalThis.arcorbitChatFiles.showChat();
    chatScopeController.capture();
    closeSettings();
    showPage('chat');
    renderChat();
    await sendChat();
  }
});

function chatSnapshotMatchesAccount(snapshot) {
  const owner = snapshot.account_scope;
  return owner == null || Boolean(owner && owner === chatAccountScope());
}

function chatState() {
  const chat = chatStateCoordinator.getState();
  if (chatSnapshotMatchesAccount(chat.snapshot)) return chat;
  return { ...chat, snapshot:emptyChatSnapshot(), owner:{session_id:'',project_id:''}, draft:'',
    native_context:{capability:null,refs:[]}, error:'', retry_client_request_id:'', sending:false };
}

boot();

async function boot() {
  wireEvents();
  // Setup can finish while the initial IPC reads or platform refresh are still pending.
  let setupInitialized = false;
  api.onSetupEvent((readiness) => {
    state.setup = readiness;
    if (!setupInitialized) return;
    state.setupActionError = "";
    updateTaskCreationAutomation();
    if (state.setupPresentationRequested || isBlockingSetupStatus(readiness)) {
      state.setupPresentationRequested = true;
      renderSetup();
      return;
    }
    // 非阻塞（checking / codex-action-required 等）后台同步：不抢占 organization/Chat 等当前页
    if (readiness.status === "ready" && !readiness.first_install) {
      els.setupReadiness.classList.add("hidden");
      state.setupPresentationRequested = false;
      api.continueFromSetup().catch((error) => console.error("Setup continuation failed:", error));
    }
    render();
  });
  const [initialSetup, settings, authentication, productFeedback, chat] = await Promise.all([
    api.getSetupReadiness(), api.getSettings(), api.getAuthStatus(), api.getProductFeedbackStatus(), api.chatSnapshot({})
  ]);
  state.settings = normalizeSettings(settings);
  state.authentication = normalizeAuthentication(authentication);
  state.productFeedback = normalizeProductFeedbackStatus(productFeedback);
  await chatStateCoordinator.initialize(chat);
  const setup = state.setup ??= initialSetup;
  setupInitialized = true;
  state.setupPresentationRequested = Boolean(setup) && (setup.status !== "ready" || Boolean(setup.first_install));
  renderSetup();
  await refreshSnapshot();

  api.onProductFeedbackUnread((count) => {
    state.productFeedback.unread_count = Math.max(0, Math.trunc(Number(count) || 0));
    renderProductFeedbackTrigger();
  });
  api.refreshProductFeedbackUnread().then((result) => {
    if (Number.isFinite(Number(result?.unread_count))) {
      state.productFeedback.unread_count = Math.max(0, Math.trunc(Number(result.unread_count) || 0));
      renderProductFeedbackTrigger();
    }
  }).catch(() => {});
  api.onAutomationEvent(() => {
    scheduleAutomationRefresh();
    conversationExecutions.scheduleRefresh();
    if (state.page === "chat") { scheduleChatRefresh(); chatWorkSurface?.refresh(); }
  });
  api.onWorkSyncEvent((event) => {
    if (event?.type === 'consultation.changed') { consultationSurface?.receive(event); return; }
    if (event?.type === 'decision.changed') {
      void automationDecisionReviews.refresh();
      void chatSessionDecisions.sync(true);
      if (state.page === 'chat') {
        chatWorkSurface?.refresh();
      }
      return;
    }
    if (event?.type === 'work.changed' && state.page === 'command') void automationDecisionReviews.refresh();
    if (event?.type === 'work.changed' && state.page === 'chat' &&
      (!event.projectScoped || !event.projectIds?.length || event.projectIds.some(id => includesProject(chatAccountProjectScope(), id)))) {
      void chatSessionDecisions.sync(true);
    }
    if (event?.type === 'work.changed' && state.page === 'work'
      && state.snapshot.recent_completions?.some(item => item.task_state === 'completed'
        && (!event.projectScoped || !event.projectIds?.length || event.projectIds.some(id => String(id) === String(item.project_id))))) {
      scheduleAutomationRefresh();
    }
    if (event?.type === "work.error" && event.remote_committed === true) {
      showToast(event.message || "远端写入已成功，本地同步失败，请勿重复提交。");
    }
    if (applyWorkSyncHealth(state.snapshot, event)) {
      state.workSyncHealthVersion = (state.workSyncHealthVersion || 0) + 1;
      updateTaskCreationAutomation();
      renderNavigation(); renderGlobalStatus();
      if (state.page === 'command') renderCommandSyncSummary();
      return;
    }
    // 客服/客户在 feedback 详情页的新消息：命中当前打开的反馈时刷新会话并滚动到底，
    // 否则给出通知提醒（unread badge 由 snapshot 刷新更新）。
    if (event?.type === "feedback.message.created" && event?.feedback_id != null) {
      const eventFeedbackId = String(event.feedback_id);
      const viewingThisFeedback = productWorkspace.isDetailOpen('feedback') && String(state.selectedFeedbackId) === eventFeedbackId;
      if (viewingThisFeedback) {
        refreshFeedbackWorkspace({ quiet: true }).then(() => scrollFeedbackConversationToBottom()).catch((error) => console.error("feedback realtime refresh failed:", error));
        return;
      }
      const feedback = (state.platform.feedback_v1 || []).find((item) => String(item.id) === eventFeedbackId);
      const label = feedback?.title ? `「${feedback.title}」` : "反馈";
      const actor = event?.actor?.username ? `${event.actor.username} ` : "";
      showToast(`${actor}在${label}有新消息`);
    }
    if (state.page === "chat") {
      const projectId = String(selectedChatSession()?.remote_project_id || "");
      if (!projectId || !event?.projectScoped || !event.projectIds?.length
        || event.projectIds.some(id => String(id) === projectId)) {
        void chatNativeSurface?.refreshAfterWorkChange();
        chatWorkSurface?.refresh();
      }
    }
    scheduleRefresh();
  });
  api.onChatEvent((event) => {
    if (event?.type === 'chat.native.updated' && ['feedback','work','command'].includes(state.page)) scheduleRefresh();
    if (event?.type === "chat.draft.changed") return;
    if (event?.type === "chat.session.execution_changed") {
      conversationExecutions.scheduleRefresh();
      if (state.page === "chat") scheduleChatRefresh();
      return;
    }
    if (event?.type === "chat.conversation.updated" && (state.page !== "chat" || (event.session_id && event.session_id !== chatState().snapshot.selected_session_id))) return;
    if (event?.type === "chat.message.changed") {
      if (chatStateCoordinator.applyStreamEvent(event)) renderChat();
      return;
    }
    if (event?.type !== 'chat.conversation.updated') conversationExecutions.scheduleRefresh();
    if (state.page === "chat" && event.type !== "chat.conversation.updated") { void chatNativeSurface?.refresh(false); chatWorkSurface?.refresh(); }
    scheduleChatRefresh();
  });
  api.onEvent((event) => {
    if (event.type === "run.activity_changed") {
      scheduleActivityRefresh(event, 120);
      return;
    }
    if (["run.started", "run.finished", "run.command_result", "message.added"].includes(event.type)) {
      scheduleRefresh(0);
    }
  });
  window.setInterval(() => {
    const refresh = state.page === "work" ? refreshWorkQuery({ quiet: true }) : refreshSnapshot({ quiet: true });
    refresh.catch(() => {});
  }, 30_000);
  window.setInterval(() => {
    if (state.setup?.codex_setup?.operation?.started_at) renderCodexSetup();
    renderSyncStatusText();
    const cooldownLabel = syncCooldownLabel(state.snapshot);
    if (state.lastRenderedCooldownLabel !== cooldownLabel) renderGlobalStatus();
  }, 1_000);
}

function wireEvents() {
  els.workbenchSyncSettings.addEventListener('click', async () => {
    const button = els.workbenchSyncSettings;
    if (button.disabled) return;
    button.disabled = true;
    els.settingsSyncFeedback.textContent = '正在同步项目与事情…';
    try {
      await api.syncWork();
      await refreshSnapshot({ quiet: true, afterMutation: true });
      els.settingsSyncFeedback.textContent = '项目与事情已同步。';
      showToast('项目与事情已同步');
    } catch {
      els.settingsSyncFeedback.textContent = '同步失败，已保存的设置保留，请重试。';
    } finally { button.disabled = false; }
  });
  els.workbenchFeedbackSettings.addEventListener('click',()=>{els.closeSettingsButton.click();els.productFeedbackButton.click();});
  els.setupRetryButton.addEventListener("click", () => runAction(async () => {
    state.setupActionError = "";
    state.setupBusy = true;
    renderSetup();
    try {
      await checkSetupReadinessForSelection();
    } finally {
      state.setupBusy = false;
      renderSetup();
    }
  }));
  els.codexInstallButton.addEventListener("click", () => runAction(async () => {
    const method = els.codexInstallMethod.value || state.codexInstallMethod || "standalone";
    await runConfirmedCodexSetupAction("install", (input) => api.installCodex(input), { method });
  }));
  els.codexUpdateButton.addEventListener("click", () => runAction(async () => {
    await runConfirmedCodexSetupAction("update", (input) => api.updateCodex(input));
  }));
  els.codexMigrateButton.addEventListener("click", () => runAction(async () => {
    await runConfirmedCodexSetupAction("migrate", (input) => api.migrateCodexToStandalone(input));
  }));
  els.codexCheckUpdatesButton.addEventListener("click", () => runAction(async () => {
    await runCodexSetupAction(() => api.checkCodexUpdates());
  }));
  els.codexInstallMethod.addEventListener("change", () => {
    state.codexInstallMethod = els.codexInstallMethod.value;
  });
  els.codexAuthMethods.addEventListener("change", (event) => {
    state.codexAuthMethod = String(event.target?.value || "");
    state.codexAuthFlow = "";
    for (const input of els.codexChatgptFlows.querySelectorAll('input[type="radio"]')) input.checked = false;
    els.codexSecretInput.value = "";
    renderCodexSetup();
  });
  els.codexChatgptFlows.addEventListener("change", (event) => {
    state.codexAuthFlow = String(event.target?.value || "");
    renderCodexSetup();
  });
  els.codexSecretInput.addEventListener("input", () => renderCodexSetup());
  els.codexLoginButton.addEventListener("click", () => runAction(async () => {
    const method = state.codexAuthMethod;
    const flow = state.codexAuthFlow;
    if (["api-key", "access-token"].includes(method)) {
      const secret = els.codexSecretInput.value;
      els.codexSecretInput.value = "";
      await runConfirmedCodexSetupAction("login", (input) => api.loginCodexWithSecret({ ...input, secret }), { method, flow: "" });
      return;
    }
    await runConfirmedCodexSetupAction("login", (input) => api.loginCodex(input), { method, flow });
  }));
  els.codexLogoutButton.addEventListener("click", () => runAction(async () => {
    await runConfirmedCodexSetupAction("logout", (input) => api.logoutCodex(input));
  }));
  els.codexCancelButton.addEventListener("click", () => runAction(async () => {
    const operation = state.setup?.codex_setup?.operation;
    if (operation?.cancellable !== true || !operation.id) return;
    state.setup = await api.cancelCodexSetup({ operation_id: operation.id });
    renderSetup();
  }));
  els.setupRecoveryGuideButton.addEventListener("click", () => runAction(async () => {
    await navigator.clipboard.writeText(setupRecoveryGuide(state.setup));
    window.alert("恢复说明已复制。请按其中的路径与条件处理后重新检查。");
  }));
  els.setupApplyButton.addEventListener("click", () => runAction(async () => {
    state.setupActionError = "";
    state.setupBusy = true;
    renderSetup();
    try {
      state.setup = await api.applySetupPlan({ planDigest: state.setup?.plan?.digest, confirmed: els.setupReviewed.checked });
      els.setupReviewed.checked = false;
    } finally {
      state.setupBusy = false;
      renderSetup();
    }
  }));
  els.setupRecoverButton.addEventListener("click", () => runAction(async () => {
    const upgrade = state.setup?.source_upgrade;
    const action = upgrade?.can_backup_and_restore
      ? "backup-and-restore"
      : upgrade?.can_backup_and_overwrite_selected
        ? "backup-and-overwrite-selected"
        : upgrade?.can_backup_and_reinstall ? "backup-and-reinstall" : "";
    if (!action) return;
    const selectedPaths = action === "backup-and-overwrite-selected" ? [...state.setupRecoveryPaths] : [];
    if (action === "backup-and-overwrite-selected" && selectedPaths.length === 0) return;
    const selectedItems = (upgrade?.items || []).filter((item) => selectedPaths.includes(item.path));
    const confirmation = action === "backup-and-overwrite-selected"
      ? `将先完整备份以下 ${selectedItems.length} 个同名 skill，再使用当前 ArcOrbit 应用包中的内容覆盖：\n\n${selectedItems.map((item) => `${item.name}\n${item.path}\n当前 ${shortDigest(item.current_digest)} → 内置 ${shortDigest(item.incoming_digest)}`).join("\n\n")}\n\n备份位置：${upgrade.recovery_root}\n评估摘要：${upgrade.digest}\n\n未选择和无关内容不会改变。是否继续？`
      : action === "backup-and-reinstall"
        ? "将先完整备份当前冲突内容，再以当前 ArcOrbit 应用包中的内容为准重新安装，并建立新的受管理关系。是否继续？"
      : "将先把本地修改完整备份，再恢复受管理内容。恢复完成后如有新版迁移计划，仍需再次确认。";
    if (!window.confirm(confirmation)) return;
    state.setupActionError = "";
    state.setupBusy = true;
    renderSetup();
    try {
      state.setup = await api.recoverSetupUpgrade({ assessmentDigest: upgrade.digest, action, selectedPaths });
    } finally {
      state.setupBusy = false;
      renderSetup();
    }
  }));
  els.setupContinueButton.addEventListener("click", () => runAction(async () => {
    await api.continueFromSetup();
    state.setupPresentationRequested = false;
    els.setupReadiness.classList.add("hidden");
    await refreshSnapshot();
  }));
  els.setupExitButton.addEventListener("click", () => runAction(() => api.closeWindow()));
  els.setupReviewed.addEventListener("change", () => {
    if (els.setupReviewed.checked) state.setupReviewPlanChanged = false;
    renderSetupActions();
  });
  els.setupCleanupButton.addEventListener("click", () => {
    runAction(async () => {
      const selected = new Set(state.setupCleanupPaths);
      const paths = (state.setup?.plan?.cleanup || []).map((item) => item.path).filter((item) => selected.has(item));
      if (!paths.length) return;
      state.setupActionError = "";
      state.setupBusy = true;
      renderSetup();
      try {
        const removal = await api.planSetupRemoval(paths);
        if (!window.confirm(`将只移除以下 ${paths.length} 个 ArcForge 已证明的 managed-stale 路径：\n\n${paths.join("\n")}\n\n确认摘要：${removal.confirmationDigest}`)) return;
        state.setup = await api.removeManagedSetupPaths({ managedPaths: paths, confirmationDigest: removal.confirmationDigest });
        resetSetupCleanupSelection();
      } finally {
        state.setupBusy = false;
        renderSetup();
      }
    });
  });
  els.setupCleanupPanel.addEventListener("change", (event) => {
    if (event.target === els.setupCleanupSelectAll) {
      state.setupCleanupPaths = event.target.checked ? (state.setup?.plan?.cleanup || []).map((item) => item.path) : [];
      renderSetupCleanup();
      renderSetupActions();
      return;
    }
    const checkbox = event.target.closest("[data-setup-cleanup-path]");
    if (!checkbox) return;
    const item = state.setup?.plan?.cleanup?.[Number(checkbox.dataset.setupCleanupPath)];
    if (!item) return;
    const selected = new Set(state.setupCleanupPaths);
    if (checkbox.checked) selected.add(item.path);
    else selected.delete(item.path);
    state.setupCleanupPaths = [...selected];
    renderSetupCleanup();
    renderSetupActions();
  });
  els.setupConflictPanel.addEventListener("change", (event) => {
    const upgrade = state.setup?.source_upgrade;
    const eligible = (upgrade?.items || []).filter((item) => item.recovery_eligible);
    if (event.target.matches("[data-setup-recovery-all]")) {
      state.setupRecoveryPaths = event.target.checked ? eligible.map((item) => item.path) : [];
      renderSetup();
      return;
    }
    const checkbox = event.target.closest("[data-setup-recovery-path]");
    if (!checkbox) return;
    const item = upgrade?.items?.[Number(checkbox.dataset.setupRecoveryPath)];
    if (!item?.recovery_eligible) return;
    const selected = new Set(state.setupRecoveryPaths);
    if (checkbox.checked) selected.add(item.path);
    else selected.delete(item.path);
    state.setupRecoveryPaths = [...selected];
    renderSetup();
  });
  document.querySelectorAll("[data-page]").forEach(button => button.addEventListener("click", () => {
    if (button.closest('.workspace-stage-list') && state.page === 'chat' && !sidebarWorkspace()) {
      const product = state.platform.projects.find(p => p.local_project_id && p.local_project_id === toolProjectId());
      if (product) switchProductView(String(product.id));
    }
    showPage(button.dataset.page);
  }));
  installChatResize(document);
  document.getElementById('chatSessionsToggle').addEventListener('click', () => {
    setChatProjectMenuOpen(false);
    setChatSessionMenuOpen(false);
    setChatSessionsOpen(true, true);
  });
  document.getElementById('chatSessionsClose').addEventListener('click', () => setChatSessionsOpen(false, true));
  const chatSessionSearch = document.getElementById('chatSessionSearch');
  const chatListModes = [...document.querySelectorAll('[data-chat-list-mode]')];
  for (const button of chatListModes) button.addEventListener('click', () => {
    chatListMode = button.dataset.chatListMode;
    chatListModes.forEach(mode => mode.setAttribute('aria-pressed', String(mode === button)));
    chatSessionSearch.hidden = chatListMode !== 'all';
    renderChat();
  });
  for (const button of chatListModes) button.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? chatListModes[0]
      : event.key === 'End' ? chatListModes.at(-1) : chatListModes.find(mode => mode !== button);
    next.click();
    next.focus();
  });
  chatSessionSearch.addEventListener('input', () => {
    chatListSearch = chatSessionSearch.value;
    renderChat();
  });
  els.chatSessionList.addEventListener('click', event => {
    const button = event.target.closest('[data-chat-activity-id]');
    if (button) toggleChatActivity(button.dataset.chatActivityId);
  });
  cancelChatSessionSwipe = installChatSessionSwipe(els.chatSessionList, toggleChatActivity);
  document.addEventListener('chat-sessions-close', () => setChatSessionsOpen(false));
  window.matchMedia('(max-width: 760px)').addEventListener('change', () => setChatSessionsOpen(false));
  els.chatProjectMenuButton.addEventListener('click', () => setChatProjectMenuOpen(els.chatProjectMenu.hidden, { focus: 'selected' }));
  els.chatProjectMenuButton.addEventListener('keydown', (event) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    setChatProjectMenuOpen(true, { focus: ['ArrowUp', 'End'].includes(event.key) ? 'last' : 'first' });
  });
  els.chatProjectMenu.addEventListener('click', (event) => {
    const option = event.target.closest('[data-chat-project-option]');
    if (!option) return;
    runAction(async () => {
      const projectId = option.dataset.chatProjectOption;
      if (!chatWorkspaceProjects().some(project => project.id === projectId) || selectedChatSession()) return;
      setChatProjectMenuOpen(false, { restoreFocus: true });
      await globalThis.arcorbitChatFiles.chats.changeDraftWorkspace(projectId);
      chatScopeController.capture();
      renderChat();
      els.chatProjectMenuButton.focus({ preventScroll: true });
    });
  });
  els.chatProjectMenu.addEventListener('keydown', handleChatProjectMenuKeydown);
  els.chatSessionMenuButton.addEventListener('click', () => setChatSessionMenuOpen(els.chatSessionMenu.hidden, { focus: 'first' }));
  els.chatSessionMenuButton.addEventListener('keydown', (event) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    setChatSessionMenuOpen(true, { focus: ['ArrowUp', 'End'].includes(event.key) ? 'last' : 'first' });
  });
  els.chatSessionMenu.addEventListener('keydown', handleChatSessionMenuKeydown);
  document.addEventListener('click', (event) => {
    if (!els.chatProjectMenu.hidden && !event.target.closest?.('.chat-header-project')) setChatProjectMenuOpen(false);
    if (!els.chatSessionMenu.hidden && !event.target.closest?.('.chat-session-menu')) setChatSessionMenuOpen(false);
  });
  document.addEventListener('focusin', (event) => {
    if (!els.chatProjectMenu.hidden && !event.target.closest?.('.chat-header-project')) setChatProjectMenuOpen(false);
    if (!els.chatSessionMenu.hidden && !event.target.closest?.('.chat-session-menu')) setChatSessionMenuOpen(false);
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    if (!els.chatProjectMenu.hidden) {
      event.preventDefault();
      setChatProjectMenuOpen(false, { restoreFocus: true });
    } else if (!els.chatSessionMenu.hidden) {
      event.preventDefault();
      setChatSessionMenuOpen(false, { restoreFocus: true });
    } else if (document.body.classList.contains('chat-sessions-open')) {
      event.preventDefault();
      setChatSessionsOpen(false, true);
    }
  });
  els.newChatButton.addEventListener("click", () => runAction(async () => {
    await createSidebarChat(sidebarDraftProject()?.id);
  }));
  els.renameChatButton.addEventListener("click", () => runAction(async () => {
    const session = selectedChatSession();
    if (!session) return;
    setChatSessionMenuOpen(false);
    const title = window.prompt("重命名对话", session.title);
    if (title === null || !title.trim()) {
      els.chatSessionMenuButton.focus();
      return;
    }
    await chatStateCoordinator.renameCurrentSession(title.trim());
    renderChat();
    els.chatSessionMenuButton.focus();
  }));
  els.deleteChatButton.addEventListener("click", () => runAction(async () => {
    const session = selectedChatSession();
    if (!session) return;
    setChatSessionMenuOpen(false);
    if (!window.confirm(`删除“${session.title}”？活动回答会先安全停止。本操作只删除 ArcOrbit 本地会话与恢复记录。`)) {
      els.chatSessionMenuButton.focus();
      return;
    }
    await chatStateCoordinator.deleteCurrentSession();
    renderChat();
    els.chatInput.focus();
  }));
  chatComposer = createConversationComposer({
    input: els.chatInput, sendButton: els.chatSendButton, stopButton: els.chatStopButton, hint: els.chatComposerHint,
    onInput: text => { chatStateCoordinator.setDraft(text); globalThis.arcorbitChatFiles?.chats.capture(); renderChatComposer({ inputOnly: true }); },
    onSend: sendChat,
    onStop: async () => { if (selectedChatSession()) await chatStateCoordinator.interruptCurrentSession(); chatWorkSurface?.refresh(); renderChat(); },
    performAction: runAction
  });
  for (const input of [els.chatCodexModel, els.chatCodexEffort]) {
    input.addEventListener("focus", () => { void loadChatCodexCatalog(); });
    input.addEventListener("change", () => {
      updateChatCodexEffortOptions(input === els.chatCodexModel);
      persistChatComposerConfiguration();
    });
  }
  els.syncButton.addEventListener("click", () => runAction(syncAutomationNow));
  els.productFeedbackButton.addEventListener("click", () => runAction(openProductFeedback));
  els.automationEnabled.addEventListener("change", () => runAction(async () => {
    await api.setAutomationEnabled(els.automationEnabled.checked);
    await refreshSnapshot();
  }));
  els.queuePauseButton.addEventListener("click", () => runAction(async () => {
    await api.setQueuePaused(!state.snapshot.queue_paused);
    await refreshSnapshot();
  }));
  els.settingsButton.addEventListener("click", () => runAction(() => openSettings({ loginGate: false })));
  els.closeSettingsButton.addEventListener("click", closeSettings);
  els.settingsOverlay.addEventListener("keydown", event => {
    if (event.key !== "Tab" || state.loginGate) return;
    const focusable = [...els.settingsPanel.querySelectorAll('button, input, select, summary, [tabindex="0"]')].filter(node => !node.disabled && node.getClientRects().length);
    const first = focusable[0], last = focusable.at(-1);
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  });
  els.settingsOverlay.addEventListener("click", (event) => {
    if (event.target === els.settingsOverlay) closeSettings();
  });
  els.saveTaskSourceButton.addEventListener("click", () => saveSettingsSection("task_source"));
  document.querySelectorAll("[data-settings-tab]").forEach(button => button.addEventListener("click", () => selectSettingsSection(button.dataset.settingsTab)));
  els.taskSourceAuthMode.addEventListener("change", renderAuthMode);
  document.querySelectorAll("[data-auth-type]").forEach((button) => button.addEventListener("click", () => {
    state.authType = button.dataset.authType;
    renderAuthPanel();
  }));
  els.sendVerificationButton.addEventListener("click", () => runAction(sendVerification));
  els.loginButton.addEventListener("click", () => runAction(login));
  els.logoutButton.addEventListener("click", () => runAction(logout));
  els.viewPendingButton.addEventListener("click", () => openWorkState("pending"));
  els.acceptanceFeedbackOnlyButton.addEventListener("click", () => {
    state.acceptanceFeedbackOnly = !state.acceptanceFeedbackOnly;
    renderCommandCenter();
  });
  els.recoveryList.addEventListener("click", (event) => {
    const button = event.target.closest("[data-recovery-action]");
    if (!button || !els.recoveryList.contains(button)) return;
    runAction(() => resolveRecoveryAction(button));
  });
  els.backToCommandButton.addEventListener("click", () => showPage("command"));
  els.autoChatEvidence.ontoggle=renderAutoChat;
  els.autoChatBack.onclick=()=>showPage("command");
  els.autoChatResume.onclick = () => runAction(resumeAutoChatHistory);
  els.autoChatProject.onchange = () => {
    autoChatListProject = els.autoChatProject.value;
    renderAutoChat();
  };
  els.autoChatFilter.onchange=renderAutoChat;
  els.autoChatRows.onclick=event=>{
    const key=event.target.closest('[data-auto-chat-key]')?.dataset.autoChatKey;
    const item=executionItems(state.snapshot).find(row=>(row.execution_id || row.history_id)===key);
    if(item)runAction(()=>openAutoChat(item));
  };
  els.autoChatRecovery.onclick=event=>{
    const button=event.target.closest('[data-recovery-action]');
    if(button)runAction(()=>resolveRecoveryAction(button));
  };
  els.taskFilterInput.addEventListener("input", () => {
    state.taskFilter = els.taskFilterInput.value.trim().toLowerCase();
    renderTaskTable();
  });
  els.platformWorkFilter.addEventListener("input", () => {
    state.platformWorkFilter = els.platformWorkFilter.value.trim().toLowerCase();
    scheduleWorkFilterRefresh();
  });
  els.workStateSelect.addEventListener("change", () => openWorkState(els.workStateSelect.value));
  const selectWorkRow = (event) => {
    const row = event.target.closest("[data-platform-task-select]");
    if (row && els.platformWorkTable.contains(row)) {
      setPlatformTaskSelectionIntent(row.dataset.platformTaskSelect);
      els.platformWorkTable.querySelectorAll("[data-platform-task-select]").forEach((item) => {
        const selected = item === row;
        item.classList.toggle("selected", selected);
        item.setAttribute("aria-selected", String(selected));
      });
      openProductWorkDetail(state.selectedPlatformTaskId);
      return;
    }
    const pageButton = event.target.closest("[data-work-query-offset]");
    if (!pageButton || !els.platformWorkTable.contains(pageButton)) return;
    state.workQueryOffset = Math.max(0, Number(pageButton.dataset.workQueryOffset) || 0);
    setPlatformTaskSelectionIntent("");
    refreshWorkQuery().catch((error) => showToast(error.message));
  };
  els.platformWorkTable.addEventListener("click", selectWorkRow);
  els.ordinaryFeedbackTable.addEventListener("click", event => {
    const row = event.target.closest("[data-feedback-select]");
    if (row) openProductFeedbackDetail(row.dataset.feedbackSelect);
  });
  document.getElementById("automationDetailButton").onclick = () =>
    productWorkspace.openDetails('command', '运行与项目详情', () => document.getElementById("automationDetailButton"));
  els.currentRunPanel.addEventListener("click", event => {
    const execution = event.target.closest("[data-automation-execution]");
    if (!execution) return;
    runAction(async () => {
      state.snapshot = await api.selectAutomationExecution(execution.dataset.automationExecution);
      renderCommandCenter();
    });
  });
  [els.workCreatorFilter, els.workExecutorFilter, els.workTagFilter, els.workPriorityFilter, els.workStartDateFilter, els.workEndDateFilter].forEach((element) => element.addEventListener("change", () => {
    readWorkFiltersFromControls();
    renderWorkFilterSummaries();
    scheduleWorkFilterRefresh(0);
  }));
  document.querySelectorAll("[data-work-filter-menu]").forEach((menu) => menu.addEventListener("toggle", () => {
    if (!menu.open) return;
    document.querySelectorAll("[data-work-filter-menu]").forEach((other) => { if (other !== menu) other.open = false; });
    positionWorkFilterPopover(menu);
  }));
  window.addEventListener("resize", () => {
    document.querySelectorAll("[data-work-filter-menu][open]").forEach(positionWorkFilterPopover);
  });
  document.addEventListener("click", (event) => {
    if (event.target.closest("[data-work-filter-menu]")) return;
    document.querySelectorAll("[data-work-filter-menu][open]").forEach((menu) => { menu.open = false; });
  });
  els.resetWorkFiltersButton.addEventListener("click", () => {
    state.platformWorkFilter = "";
    state.platformWorkFilters = defaultWorkFilters();
    scheduleWorkFilterRefresh(0);
  });
  document.getElementById('globalRuntimeObjects').addEventListener('click', (event) => {
    const button = event.target.closest('[data-global-task]');
    if (!button) return;
    const opening = ++taskChatOpenVersion;
    const scopeKey = chatAccountProjectScope().key;
    const isCurrent = () => opening === taskChatOpenVersion
      && scopeKey === chatAccountProjectScope().key;
    void runAction(async () => {
      const projectId = button.dataset.globalProject;
      if (!projectId) throw new Error('该运行记录缺少产品归属，请在 Automation 中核对。');
      document.getElementById('globalRuntimeMenu').open = false;
      await openWorkTaskChat({ id: button.dataset.globalTask, project_id: projectId }, '', { direct: true, isCurrent });
    });
  });
  document.getElementById('globalOpenAutomation').addEventListener('click', () => { document.getElementById('globalRuntimeMenu').open=false; showPage('command'); });
  initializeGlobalTopbarMenus({document});
  els.createOrganizationButton.addEventListener("click", () => runAction(createOrganization));
  els.joinByCodeButton.addEventListener("click", () => runAction(joinByInvitationCode));
  els.organizationTabs.querySelectorAll("[data-organization-section]").forEach((button) => button.addEventListener("click", () => {
    state.organizationSection = button.dataset.organizationSection;
    renderOrganization();
  }));
  els.createTaskButton.addEventListener("click", () => runAction(() => createTask(els.createTaskButton)));
  els.globalCreateTaskButton.addEventListener("click", () => runAction(() => createTask(els.globalCreateTaskButton)));
  document.addEventListener("keydown", handlePlatformActionKeydown, true);
  els.createTagButton.addEventListener("click", () => runAction(createTag));
  els.openTaskReferenceButton.addEventListener("click", () => runAction(openWorkTaskReference));
  els.feedbackSearchInput.addEventListener("input", () => {
    state.feedbackFilter = els.feedbackSearchInput.value.trim().toLowerCase();
    renderPlatformFeedback();
  });
  els.feedbackStateFilter.addEventListener("change", () => {
    state.feedbackState = els.feedbackStateFilter.value;
    renderPlatformFeedback();
  });
  els.feedbackSortSelect.addEventListener("change", () => {
    state.feedbackSort = els.feedbackSortSelect.value;
    renderPlatformFeedback();
  });
  els.showArchivedExecutions?.addEventListener("change", renderExecutionHistory);
  els.feedbackRefreshButton.addEventListener("click", () => runAction(refreshFeedbackWorkspace));
  els.feedbackKnowledgeButton?.addEventListener("click", () => openKnowledgeBaseDialog());
  els.closePlatformActionButton.addEventListener("click", () => closePlatformAction(null));
  els.cancelPlatformActionButton.addEventListener("click", () => closePlatformAction(null));
  els.platformActionOverlay.addEventListener("click", (event) => {
    if (event.target === els.platformActionOverlay) closePlatformAction(null);
  });
  els.platformActionForm.addEventListener("submit", (event) => {
    event.preventDefault();
    if (platformActionSubmitter) {
      submitManagedPlatformAction();
      return;
    }
    closePlatformAction(serializePlatformAction());
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      closePlatformAction(null);
      closeSettings();
      if (state.page === "tasks") showPage("command");
    }
  });
}

// isBlockingSetupStatus 仅安装/迁移/冲突/阻塞类状态允许在非 Setup 入口抢占全屏。
function isBlockingSetupStatus(readiness) {
  if (!readiness) return false;
  if (readiness.first_install) return true;
  return ["needs-install", "drifted", "conflict", "blocked", "applying"].includes(readiness.status);
}

function renderSetup() {
  const setup = state.setup;
  if (!setup) return;
  const ready = setup.status === "ready";
  els.setupReadiness.classList.toggle("hidden", ready && !setup.first_install);
  if (ready && !setup.first_install) {
    state.setupPresentationRequested = false;
    api.continueFromSetup().catch((error) => console.error("Setup continuation failed:", error));
  }
  const labels = {
    checking: ["正在检查 Arckit 能力", "逐项验证安装包资源和本机目标。"],
    applying: ["正在准备完整能力", "正在准备技能来源，请保持应用打开。"],
    ready: ["Arckit 已准备完成", state.setup.catalog ? "内置技能目录已校验，项目旧副本已检查。场景技能可在 Engineering 中配置。" : "关键资源、skills drift 与 Codex discoverability 均已通过。"],
    "codex-action-required": ["需要恢复 Codex 环境", "完成安装或显式登录后会自动重新验证，无需重启 ArcOrbit。"],
    "needs-install": ["请确认技能安装或更新", "检查没有安装或更新文件。请查看来源、目标与变更清单，on-demand 技能也需要确认安装。"],
    drifted: ["发现 managed-stale 路径", "清理需要独立确认，普通安装不会隐式删除。"],
    conflict: ["需要选择冲突恢复方式", "每个阻塞目标都显示其所有权依据与当前可执行的恢复动作。"],
    blocked: ["Setup Readiness 被阻塞", setup.error?.message || "修复后重新检查。"]
  };
  const [title, lead] = setup.catalog && setup.migration?.pending?.length && setup.status === "ready"
    ? ["请确认旧技能清理清单", "检查不会删除文件。查看下方完整路径后确认删除，也可以暂不清理继续使用。"]
    : labels[setup.status] || labels.blocked;
  els.setupTitle.textContent = title;
  els.setupLead.textContent = lead;
  els.setupStatusPill.textContent = setup.status.toUpperCase();
  els.setupStatusPill.className = `health-badge ${ready ? "success" : ["blocked", "conflict"].includes(setup.status) ? "danger" : "warning"}`;
  els.setupChecks.innerHTML = (setup.checks || []).map((item) => `<div class="setup-check ${escapeHtml(item.status)}"><span>${item.status === "passed" ? "✓" : item.status === "failed" ? "!" : "…"}</span><div><strong>${escapeHtml(setupCheckLabel(item.id))}</strong><small>${escapeHtml(item.summary)}</small></div></div>`).join("") || `<div class="setup-check pending"><span>…</span><div><strong>准备检查</strong><small>等待 main process 返回状态</small></div></div>`;
  renderCodexSetup();
  els.setupDistribution.innerHTML = setup.catalog ? `<div class="fact-row"><small>内置技能版本</small><strong>${escapeHtml(shortDigest(setup.catalog.version))}</strong></div><div class="fact-row"><small>可配置技能</small><strong>${Number(setup.catalog.count)}</strong></div>` : setup.distribution ? [
    ["Runtime", setup.distribution.runtime_version], ["Release intent", setup.distribution.release_tag],
    ["ArcForge provider", setup.distribution.provider_version], ["Payload", shortDigest(setup.distribution.payload_digest)]
  ].map(([label, value]) => `<div class="fact-row"><small>${escapeHtml(label)}</small><strong>${escapeHtml(value)}</strong></div>`).join("") : `<p class="muted-copy">尚未读取 distribution lock。</p>`;
  const counts = setup.drift?.counts;
  els.setupCounts.innerHTML = counts ? `<div><strong>${Number(counts.missing || 0)}</strong><span>将新增</span></div><div><strong>${Number(counts.same || 0)}</strong><span>已一致</span></div><div><strong>${Number(counts.changed || 0)}</strong><span>changed</span></div><div><strong>${Number(counts.managed_stale || 0)}</strong><span>stale</span></div><div><strong>${Number(counts.uncertain || 0)}</strong><span>uncertain</span></div>` : "";
  renderSetupCleanup();
  renderSetupPlan();
  const setupError = setup.error || (state.setupActionError ? { code: "SETUP_ACTION_FAILED", stage: "setup-action", message: state.setupActionError } : null);
  els.setupErrorPanel.classList.toggle("hidden", !setupError);
  const writeSummary = setup.write_state === "not_started" ? "写入：未开始" : setup.write_state === "committed" ? "写入：已完成" : setup.write_state === "rolled_back" ? "写入：已回滚" : setup.write_state === "rollback_incomplete" ? "写入：回滚需人工检查" : "写入：进行中";
  els.setupErrorPanel.innerHTML = setupError ? `<strong>${escapeHtml(setupError.code)}</strong><p>${escapeHtml(setupError.message)}</p>${renderCodexOwnerBlockers(setupError)}<small>阶段：${escapeHtml(setupError.stage)} · ${writeSummary}</small>` : "";
  const upgradeItems = setup.source_upgrade?.items || [];
  syncSetupRecoverySelection(setup.source_upgrade);
  const conflicts = setup.drift?.conflicts || [];
  const selectableRecovery = Boolean(setup.source_upgrade?.can_backup_and_overwrite_selected && !setup.source_upgrade?.can_backup_and_restore);
  const selectedRecovery = new Set(state.setupRecoveryPaths);
  const eligibleRecovery = upgradeItems.filter((item) => item.recovery_eligible);
  const recoverySelectAll = selectableRecovery && eligibleRecovery.length
    ? `<label class="setup-cleanup-row"><input data-setup-recovery-all type="checkbox" ${selectedRecovery.size === eligibleRecovery.length ? "checked" : ""} ${state.setupBusy ? "disabled" : ""}><span><strong>全选可恢复项</strong><small>${selectedRecovery.size} / ${eligibleRecovery.length}；只选择 provider fresh assessment 证明安全的目标</small></span></label>`
    : "";
  els.setupConflictPanel.classList.toggle("hidden", upgradeItems.length === 0 && conflicts.length === 0 && !setup.recovery_backup);
  els.setupConflictPanel.innerHTML = upgradeItems.length
    ? `<h2>冲突与恢复分类</h2>${recoverySelectAll}${upgradeItems.map((item, index) => `<label class="setup-path-row">${selectableRecovery && item.recovery_eligible ? `<input data-setup-recovery-path="${index}" type="checkbox" ${selectedRecovery.has(item.path) ? "checked" : ""} ${state.setupBusy ? "disabled" : ""}>` : ""}<strong>${escapeHtml(item.diagnostic_code || upgradeDispositionLabel(item.disposition))} · ${escapeHtml(item.name)}</strong><code>${escapeHtml(item.path)}</code>${item.current_digest || item.incoming_digest ? `<small>当前 ${escapeHtml(shortDigest(item.current_digest))} · 内置 ${escapeHtml(shortDigest(item.incoming_digest))}</small>` : ""}<small>${escapeHtml(item.reason)}</small>${item.recovery_blocked_reason ? `<small>${escapeHtml(item.recovery_blocked_reason)}</small>` : ""}${item.files?.length ? `<ul>${item.files.map((file) => `<li><code>${escapeHtml(file.status)} · ${escapeHtml(file.path)}</code></li>`).join("")}</ul>` : ""}</label>`).join("")}`
    : conflicts.length
      ? `<h2>不会自动覆盖</h2>${conflicts.map((item) => `<div class="setup-path-row"><strong>${escapeHtml(item.skill)}</strong><code>${escapeHtml(item.path)}</code></div>`).join("")}`
      : setup.recovery_backup
        ? `<h2>本地修改已备份</h2><div class="setup-path-row"><code>${escapeHtml(setup.recovery_backup.path)}</code></div>`
        : "";
  renderSetupActions();
}

function renderCodexOwnerBlockers(error) {
  const owners = Array.isArray(error?.owners) ? error.owners : [];
  if (error?.code !== "CODEX_UPDATE_ACTIVE_TASKS" || owners.length === 0) return "";
  return `<ul class="codex-owner-blockers">${owners.map((owner) => {
    const kind = owner?.kind === "automation" ? "Automation" : owner?.kind === "chat" ? "Chat" : "Codex";
    return `<li><strong>${kind}</strong><code>${escapeHtml(owner?.id || "")}</code></li>`;
  }).join("")}</ul>`;
}

function codexOperationFeedback(operation) {
  const phaseLabels = {
    starting: "正在启动",
    downloading: "正在下载安装程序",
    executing: "正在执行",
    discovering: "正在重新发现 executable",
    "awaiting-device-auth": "正在等待设备验证",
    "rechecking-executable": "正在重新发现 executable",
    "rechecking-version": "正在复核 version",
    "rechecking-login-status": "正在复核 login status",
    "rechecking-readiness": "正在复核其它 readiness"
  };
  const startedAt = Date.parse(String(operation?.started_at || ""));
  const elapsedSeconds = Number.isFinite(startedAt) ? Math.max(0, Math.floor((Date.now() - startedAt) / 1_000)) : null;
  const elapsed = elapsedSeconds === null ? "" : ` · 已等待 ${elapsedSeconds} 秒`;
  return `${operation?.kind || "setup"} · ${phaseLabels[operation?.phase] || operation?.phase || "进行中"}${elapsed}`;
}

function renderCodexSetup() {
  const codex = state.setup?.codex_setup || {};
  const installation = codex.installation || {};
  const installations = Array.isArray(codex.installations) ? codex.installations : [];
  const update = codex.update || {};
  const installAdvice = Array.isArray(codex.install_advice) ? codex.install_advice : [];
  const authentication = codex.authentication || {};
  const capabilities = authentication.capabilities || {};
  const operating = Boolean(codex.operation) || state.setupBusy;
  const status = String(codex.status || "checking");
  els.codexSetupStatus.textContent = status.toUpperCase();
  els.codexSetupStatus.className = `health-badge ${status === "ready" ? "success" : codex.error ? "danger" : "warning"}`;
  els.codexSetupFacts.innerHTML = [
    ["Executable", installation.command || (status === "checking" ? "正在检测" : "未发现")],
    ["State", installation.state || "等待检测"],
    ["Owner", `${installation.owner || installation.provenance || "none"} · ${installation.owner_confidence || "unknown"}`],
    ["Version", installation.version || installation.version_summary || "等待检测"],
    ["Update", update.state || "unknown"],
    ["Latest", update.latest_version || "尚未确认"],
    ["Authentication", authentication.authenticated ? "已认证" : authentication.state || "等待检测"]
  ].map(([label, value]) => `<div><small>${escapeHtml(label)}</small><strong>${escapeHtml(value)}</strong></div>`).join("");

  els.codexInventory.innerHTML = installations.length > 1
    ? installations.map((item) => `<div class="codex-inventory-item"><strong>${item.active ? "当前 · " : ""}${escapeHtml(item.owner || item.provenance || "unknown")}</strong><span>${escapeHtml(item.version || item.state || "unknown")}</span><small>${escapeHtml(item.command || "")}${item.selection_reason ? ` · ${escapeHtml(item.selection_reason)}` : ""}</small></div>`).join("")
    : "";

  const installChoices = installAdvice.filter((item) => item.suitability !== "blocked");
  const selectedInstallMethod = installChoices.some((item) => item.method === state.codexInstallMethod)
    ? state.codexInstallMethod
    : installChoices.find((item) => item.suitability === "recommended")?.method || installChoices[0]?.method || "";
  state.codexInstallMethod = selectedInstallMethod;
  els.codexInstallMethod.innerHTML = installChoices.map((item) => `<option value="${escapeHtml(item.method)}"${item.method === selectedInstallMethod ? " selected" : ""}>${escapeHtml(item.method)} · ${escapeHtml(item.suitability)}</option>`).join("");
  els.codexInstallMethodRegion.classList.toggle("hidden", !installation.can_install || installChoices.length < 2);

  els.codexInstallButton.classList.toggle("hidden", !installation.can_install);
  els.codexUpdateButton.classList.toggle("hidden", !installation.can_update);
  els.codexCheckUpdatesButton.classList.toggle("hidden", !installation.available || installation.owner_confidence !== "proven" || !["standalone", "npm", "homebrew"].includes(installation.owner));
  els.codexMigrateButton.classList.toggle("hidden", !installation.can_migrate);
  els.codexMigrateButton.textContent = installation.owner === "standalone" ? "确认 standalone 管理" : "迁移到 standalone";
  const ownerBlocked = codex.error?.code === "CODEX_UPDATE_ACTIVE_TASKS";
  for (const button of [els.codexInstallButton, els.codexUpdateButton, els.codexCheckUpdatesButton, els.codexMigrateButton]) button.disabled = operating || ownerBlocked;
  els.codexInstallMethod.disabled = operating;

  const needsAuthentication = Boolean(installation.available && !authentication.authenticated);
  els.codexAuthPanel.classList.toggle("hidden", !needsAuthentication);
  els.codexAccessTokenOption.classList.toggle("hidden", !capabilities.access_token);
  els.codexDeviceFlowOption.classList.toggle("hidden", !capabilities.device_auth);
  if (!capabilities.access_token && state.codexAuthMethod === "access-token") clearCodexAuthSelection();
  if (!capabilities.device_auth && state.codexAuthFlow === "device") state.codexAuthFlow = "";
  const chatgpt = state.codexAuthMethod === "chatgpt";
  const secretMethod = ["api-key", "access-token"].includes(state.codexAuthMethod);
  els.codexChatgptFlows.classList.toggle("hidden", !chatgpt);
  els.codexSecretRegion.classList.toggle("hidden", !secretMethod);
  els.codexSecretLabel.textContent = state.codexAuthMethod === "access-token" ? "Enterprise Access Token" : "API Key";
  const choiceComplete = Boolean(state.codexAuthMethod)
    && (!chatgpt || Boolean(state.codexAuthFlow))
    && (!secretMethod || Boolean(els.codexSecretInput.value));
  els.codexLoginButton.disabled = operating || !choiceComplete;
  for (const input of els.codexAuthPanel.querySelectorAll("input")) input.disabled = operating;
  els.codexLogoutButton.classList.toggle("hidden", !authentication.authenticated);
  els.codexLogoutButton.disabled = operating;
  const cancellableOperation = codex.operation?.cancellable === true && Boolean(codex.operation?.id);
  els.codexCancelButton.classList.toggle("hidden", !cancellableOperation);
  els.codexCancelButton.disabled = !cancellableOperation;
  const deviceAuth = codex.operation?.device_auth || null;
  const deviceAuthFeedback = deviceAuth
    ? [
        deviceAuth.verification_url ? `请在浏览器打开 ${deviceAuth.verification_url}` : "请按 Codex 官方设备码流程打开验证页面",
        deviceAuth.user_code ? `并输入一次性代码 ${deviceAuth.user_code}` : "正在等待一次性代码"
      ].join("，")
    : "";
  const idleFeedback = update.state === "check-failed"
    ? update.error?.message || "更新检查失败；当前健康 Codex 仍可继续使用。"
    : authentication.authenticated
      ? "Codex 与 Workshop 认证保持独立；当前 Codex 状态已由 login status 复核。"
      : installation.available
        ? "请选择认证方式；所有选项默认未选。"
        : installAdvice.find((item) => item.method === selectedInstallMethod)?.reason || "安装与更新只调用 main process 固定 owner adapter。";
  els.codexSetupFeedback.textContent = codex.error?.message || (codex.operation
    ? [deviceAuthFeedback, codexOperationFeedback(codex.operation)].filter(Boolean).join("；")
    : idleFeedback);
}

function clearCodexAuthSelection() {
  state.codexAuthMethod = "";
  state.codexAuthFlow = "";
  els.codexSecretInput.value = "";
  for (const input of els.codexAuthPanel.querySelectorAll('input[type="radio"]')) input.checked = false;
}

async function runCodexSetupAction(action) {
  state.setupActionError = "";
  state.setupBusy = true;
  renderSetup();
  try {
    state.setup = await action();
    if (state.setup?.codex_setup?.status === "ready") clearCodexAuthSelection();
  } finally {
    state.setupBusy = false;
    renderSetup();
  }
}

async function runConfirmedCodexSetupAction(action, operation, intent = {}) {
  const confirmation = await api.confirmCodexSetup({ action, ...intent });
  if (!confirmation?.confirmed || !confirmation.confirmation_id) return;
  await runCodexSetupAction(() => operation({ ...intent, confirmation_id: confirmation.confirmation_id }));
}

function renderSetupPlan() {
  const plan = state.setup?.plan;
  syncSetupCleanupSelection(plan);
  syncSetupReview(plan);
  els.setupPlanSummary.classList.toggle("hidden", !plan);
  els.setupPlanDetails.classList.toggle("hidden", !plan);
  els.setupReviewRegion.classList.toggle("hidden", !state.setup?.can_apply || !plan);
  if (state.setup?.catalog) {
    const { catalog, migration, installation } = state.setup;
    els.setupPlanSummaryBody.innerHTML = `<div class="setup-plan-summary-row"><strong>内置技能存储</strong><code>${escapeHtml(catalog.path)}</code></div><div class="setup-plan-summary-row"><strong>场景配置</strong><span>Chat / Automation 独立配置，共 ${catalog.count} 个内置技能；项目不再安装技能副本。</span></div>`;
    const pending = migration?.pending?.length || 0;
    const installing = state.setup.plan?.operation === 'install';
    const installationHtml = installation ? `<section><h3>安装与更新清单（含 on-demand）</h3>${installation.items.map(item => `<p><strong>${escapeHtml(item.skill)} · ${({install:'待安装',update:'待更新','replace-source':'待确认切换来源并替换',same:'无需变更',adopt:'待登记',conflict:'冲突'})[item.status] || escapeHtml(item.status)}</strong>${item.sourceSelection ? `<br>原来源：<code>${escapeHtml(item.sourceSelection.currentSourcePath || '未记录路径')}</code><br>来源标识：<code>${escapeHtml(item.sourceSelection.currentSourceKey)}</code> → <code>${escapeHtml(item.sourceSelection.incomingSourceKey)}</code><br>来源内容冲突，无法自动选择；确认安装将选择上述新来源，替换用户 catalog 中的共享副本，其他使用此技能的场景也会受到影响。` : ''}<br>类型：${escapeHtml(item.mode)}<br>来源：<code>${escapeHtml(item.sourcePath)}</code><br>目标：<code>${escapeHtml(item.path)}</code><br>内容版本：${escapeHtml(item.currentDigest?.slice(0,12) || '未安装')} → ${escapeHtml(item.incomingDigest?.slice(0,12) || '')}</p>`).join('')}${(installation.assets || []).map(item => `<p><strong>共享资源 ${escapeHtml(item.name)} · ${escapeHtml(item.status)}</strong><br>目标：<code>${escapeHtml(item.path)}</code></p>`).join('')}</section>` : '';
    els.setupPlanDetails.open = installing || pending > 0 || Boolean(migration?.removed?.length);
    els.setupPlanDetails.querySelector('summary').textContent = '技能变更完整清单';
    els.setupPlan.innerHTML = `${state.setup.last_action === 'install' ? '<p>安装与更新已完成并验证。旧目录尚未清理。</p>' : ''}${installationHtml}${installing ? '<p>本次仅确认安装与更新。旧副本清理需要安装验证完成后单独确认。</p>' : ''}<p>待确认删除 ${pending} 项，已清理 ${migration?.removed?.length || 0} 项，保留 ${migration?.preserved?.length || 0} 项。只有点击确认删除才会移除文件；删除不创建备份。</p>${['pending', 'removed', 'preserved', 'errors'].map(kind => `<details${kind === 'pending' ? ' open' : ''}><summary>${({pending:'待确认删除（完整路径）',removed:'已清理',preserved:'已保留',errors:'失败'})[kind]}</summary>${(migration?.[kind] || []).map(item => `<p><code>${escapeHtml(item.path)}</code><br>${escapeHtml(item.reason || item.message)}</p>`).join('') || '<p>无</p>'}</details>`).join('')}`;
    return;
  }
  if (!plan) {
    els.setupPlanSummaryBody.innerHTML = "";
    els.setupPlan.innerHTML = "";
    return;
  }
  const groups = Object.groupBy ? Object.groupBy(plan.items, (item) => item.mode || "unclassified") : plan.items.reduce((result, item) => ((result[item.mode || "unclassified"] ||= []).push(item), result), {});
  const availability = plan.availability;
  const counts = state.setup?.drift?.counts || {};
  const projectRootItems = plan.project_roots?.length
    ? plan.project_roots.map((projectRoot) => `<code>${escapeHtml(projectRoot)}</code>`).join("")
    : `<span>尚未绑定可写 Product Workspace 项目</span>`;
  const userBoundary = plan.scope === "project"
    ? plan.cleanup_included_in_upgrade
      ? `不会安装新的用户级 skill；仅按当前 plan 迁移或收束 ${Number(plan.cleanup?.length || 0)} 个旧 managed target`
      : "无；只写入绑定的 Product Workspace 项目，不安装到 Codex 用户级 skill 目录"
    : "以当前 plan 显示的目标为准";
  const changeSummary = `新增 ${Number(counts.missing || 0)} · 已一致 ${Number(counts.same || 0)} · changed ${Number(counts.changed || 0)} · managed-stale ${Number(counts.managed_stale || 0)} · uncertain ${Number(counts.uncertain || 0)}`;
  els.setupPlanSummaryBody.innerHTML = `<div class="setup-plan-summary-row"><strong>项目绝对目标</strong><span class="setup-plan-summary-targets">${projectRootItems}</span></div><div class="setup-plan-summary-row"><strong>Codex 用户级写入</strong><span>${escapeHtml(userBoundary)}</span></div><div class="setup-plan-summary-row"><strong>变更分类</strong><span>${escapeHtml(changeSummary)}</span></div>`;
  const availabilityHtml = availability ? `<p class="setup-digest">Arckit skills <strong>${availability.arckit_total}</strong> · user-ambient ${availability.user_ambient} · user-on-demand ${availability.user_on_demand} · project-ambient 延后 ${availability.project_ambient_deferred} · shared assets ${availability.shared_assets} · ArcForge loader ${availability.arcforge_loader_targets}</p>` : "";
  const projectRoots = plan.project_roots?.length ? `<section class="setup-plan-group"><h3>Product Workspace projects · ${plan.project_roots.length}</h3>${plan.project_roots.map((projectRoot) => `<div class="setup-skill-row"><strong>项目目标</strong><code>${escapeHtml(projectRoot)}</code></div>`).join("")}</section>` : "";
  const groupHtml = Object.entries(groups).map(([mode, items]) => `<section class="setup-plan-group"><h3>${escapeHtml(mode)} · ${items.length}</h3>${items.map((item) => `<div class="setup-skill-row"><strong>${escapeHtml(item.skill)}</strong>${item.destinations.map((destination) => `<code>${escapeHtml(destination.path)}</code>`).join("")}</div>`).join("")}</section>`).join("");
  const sharedAssets = plan.shared_assets?.length ? `<section class="setup-plan-group"><h3>shared assets · ${plan.shared_assets.length}</h3>${plan.shared_assets.map((item) => `<div class="setup-skill-row"><strong>${escapeHtml(item.name)}</strong>${item.destinations.map((destination) => `<code>${escapeHtml(destination.path)}</code>`).join("")}</div>`).join("")}</section>` : "";
  const loaderTargets = plan.loader_targets?.length ? `<section class="setup-plan-group"><h3>on-demand loader · ${plan.loader_targets.length}</h3>${plan.loader_targets.map((item) => `<div class="setup-skill-row"><strong>${escapeHtml(item.agent)} · ${escapeHtml(item.status)}</strong><code>${escapeHtml(item.path)}</code></div>`).join("")}</section>` : "";
  const cleanupItems = plan.cleanup?.map((item) => `<div class="setup-skill-row"><strong>${escapeHtml(item.skill)}</strong><code>${escapeHtml(item.path)}</code></div>`).join("") || "";
  const cleanup = plan.cleanup?.length ? `<section class="setup-plan-group warning"><h3>managed-stale · ${plan.cleanup.length}</h3>${cleanupItems}<p>${plan.cleanup_included_in_upgrade ? "这些 relationship-proven 旧目标已包含在本次迁移确认中。" : "清理选择与确认位于页面主区；这里仅保留计划依据。"}</p></section>` : "";
  const deferred = plan.deferred_project_skills?.length ? `<section class="setup-plan-group"><h3>project-ambient · 延后</h3><p>${plan.deferred_project_skills.map(escapeHtml).join("、")}</p></section>` : "";
  els.setupPlan.innerHTML = `${availabilityHtml}<p class="setup-digest">Plan digest <code>${escapeHtml(plan.digest)}</code></p>${projectRoots}${groupHtml}${sharedAssets}${loaderTargets}${cleanup}${deferred}`;
}

function renderSetupCleanup() {
  const plan = state.setup?.plan;
  syncSetupCleanupSelection(plan);
  const cleanup = plan?.cleanup || [];
  const visible = state.setup?.status === "drifted" && cleanup.length > 0 && !plan.cleanup_included_in_upgrade;
  els.setupCleanupPanel.classList.toggle("hidden", !visible);
  if (!visible) {
    els.setupCleanupList.innerHTML = "";
    els.setupCleanupCount.textContent = "0 / 0";
    els.setupCleanupSelectAll.checked = false;
    els.setupCleanupSelectAll.indeterminate = false;
    return;
  }
  const allowed = new Set(cleanup.map((item) => item.path));
  state.setupCleanupPaths = state.setupCleanupPaths.filter((item) => allowed.has(item));
  const selected = new Set(state.setupCleanupPaths);
  els.setupCleanupList.innerHTML = cleanup.map((item, index) => `<label class="setup-cleanup-row"><input data-setup-cleanup-path="${index}" type="checkbox" ${selected.has(item.path) ? "checked" : ""} ${state.setupBusy ? "disabled" : ""}><span><strong>${escapeHtml(item.skill)}</strong><code>${escapeHtml(item.path)}</code><small>${escapeHtml(item.reason || "relationship-proven managed-stale")}</small></span></label>`).join("");
  els.setupCleanupCount.textContent = `${selected.size} / ${cleanup.length}`;
  els.setupCleanupSelectAll.checked = selected.size === cleanup.length;
  els.setupCleanupSelectAll.indeterminate = selected.size > 0 && selected.size < cleanup.length;
  els.setupCleanupSelectAll.disabled = state.setupBusy;
}

function renderSetupActions() {
  const setup = state.setup || {};
  const applying = state.setupBusy || ["checking", "applying"].includes(setup.status);
  els.setupRetryButton.disabled = applying;
  els.setupRetryButton.classList.toggle("hidden", setup.status === "ready" && !setup.migration?.pending?.length && !setup.error);
  els.setupApplyButton.classList.toggle("hidden", !setup.can_apply);
  els.setupApplyButton.textContent = setup.catalog ? setup.plan?.operation === "install" ? "确认安装与更新" : `确认删除清单中的 ${setup.migration?.pending?.length || 0} 项` : setup.source_upgrade?.can_proceed ? "修复缺失并迁移" : "安装并继续";
  els.setupApplyButton.disabled = applying || !els.setupReviewed.checked;
  els.setupReviewed.disabled = applying;
  const reviewed = els.setupReviewed.checked;
  els.setupReviewHint.textContent = state.setupReviewPlanChanged
    ? "安装计划已更新，请重新确认上方写入目标与变更摘要。"
    : reviewed
      ? "已确认当前写入边界；可以安装并继续。"
      : "请先确认上方写入目标与变更摘要；无需展开完整安装明细。";
  els.setupReviewLabel.querySelector('span').textContent = setup.catalog ? setup.plan?.operation === "install" ? "我已查看来源和目标，同意本次安装与更新" : "我已查看完整清单，同意删除且不创建备份" : "我已查看写入目标与变更摘要";
  if (setup.catalog && setup.plan?.operation === "install") els.setupReviewHint.textContent = "确认只执行安装与更新，不会同时清理旧项目目录。";
  else if (setup.catalog) els.setupReviewHint.textContent = state.setupReviewPlanChanged
    ? "清理清单已变化，请重新查看并确认。"
    : reviewed ? "点击确认删除后才会执行；执行前会重新核对清单。" : "请先查看左侧完整路径，再勾选确认；也可以暂不清理。";
  els.setupReviewHint.classList.toggle("is-confirmed", reviewed);
  els.setupRecoverButton.classList.toggle("hidden", !setup.can_recover);
  els.setupRecoverButton.textContent = setup.source_upgrade?.can_backup_and_restore
    ? "备份修改并恢复"
    : setup.source_upgrade?.can_backup_and_overwrite_selected
      ? `备份并使用当前应用包覆盖所选同名 skill（${state.setupRecoveryPaths.length}）`
      : "备份并按当前应用包重装";
  els.setupRecoverButton.disabled = applying || Boolean(setup.source_upgrade?.can_backup_and_overwrite_selected && !setup.source_upgrade?.can_backup_and_restore && state.setupRecoveryPaths.length === 0);
  const cleanupAvailable = setup.status === "drifted" && setup.plan?.cleanup?.length > 0 && !setup.plan.cleanup_included_in_upgrade;
  els.setupCleanupButton.classList.toggle("hidden", !cleanupAvailable);
  els.setupCleanupButton.textContent = `确认并清理所选（${state.setupCleanupPaths.length}）`;
  els.setupCleanupButton.disabled = applying || state.setupCleanupPaths.length === 0;
  els.setupRecoveryGuideButton.classList.toggle("hidden", !(["conflict", "blocked"].includes(setup.status) && !setup.can_recover));
  els.setupRecoveryGuideButton.disabled = applying;
  els.setupContinueButton.classList.toggle("hidden", setup.status !== "ready");
  els.setupContinueButton.disabled = applying;
  els.setupContinueButton.textContent = setup.migration?.pending?.length ? "暂不清理，继续使用" : "继续使用 ArcOrbit";
  els.setupExitButton.textContent = setup.source_upgrade && !setup.source_upgrade.can_proceed ? "保留当前内容并退出" : "退出应用";
  els.setupExitButton.disabled = setup.status === "applying";
}

function setupRecoveryGuide(setup = {}) {
  const targets = (setup.source_upgrade?.items || setup.drift?.conflicts || [])
    .map((item) => `${item.diagnostic_code || item.disposition || item.status || "conflict"}: ${item.name || item.skill || "unknown"}\n  ${item.path}${item.current_digest || item.incoming_digest ? `\n  current=${item.current_digest || "unknown"}\n  bundled=${item.incoming_digest || "unknown"}` : ""}${item.reason ? `\n  ${item.reason}` : ""}`)
    .join("\n");
  const error = setup.error ? `${setup.error.code}: ${setup.error.message}` : "No setup error code.";
  return [
    "ArcOrbit Setup Readiness recovery guide",
    error,
    targets || "No target paths were reported.",
    "Resolve the reported permission, resource, or ownership condition without deleting unrelated skills, then return to ArcOrbit and choose 重新检查。",
    "If bundled resources are damaged, reinstall the current ArcOrbit application package before rechecking."
  ].join("\n\n");
}

function upgradeDispositionLabel(value) {
  return ({
    "managed-repair": "可修复的 managed 缺失",
    "managed-migration": "Provider managed 迁移",
    "local-content-conflict": "本地内容已修改",
    "unverified-managed": "旧关系缺少内容证据",
    "unmanaged-conflict": "未托管冲突"
  })[value] || value;
}

function setupCheckLabel(id) { return ({source:"内置技能目录",migration:"旧项目技能清理",resources:"受信安装资源",provider:"ArcForge provider",skills:"Arckit skills",codex:"Codex discoverability"})[id] || id; }
function shortDigest(value) { return value ? `${value.slice(0, 10)}…${value.slice(-8)}` : "--"; }

async function refreshSnapshot({ quiet = false, surface = "all", afterMutation = false, renderCurrentPage = true } = {}) {
  if (state.refreshing) {
    if (!afterMutation) return;
    // A snapshot already in flight may predate the confirmed mutation.
    await state.snapshotRefreshPromise;
    return refreshSnapshot({ quiet, surface, afterMutation, renderCurrentPage });
  }
  let finishRefresh;
  state.snapshotRefreshPromise = new Promise((resolve) => { finishRefresh = resolve; });
  const workSurface = surface === "work";
  state.refreshing = true;
  if (!quiet) renderSyncing(true);
  try {
    let [snapshot, platform, authentication] = await Promise.all([
      workSurface ? Promise.resolve(state.snapshot) : api.automationSnapshot({
        project_id: "all",
        state: state.page === "tasks" ? state.selectedState : ""
      }),
      api.platformSnapshot({
        sections: workSurface ? ["tasks"] : ["overview", "organizations", "members", "tasks", "feedback"],
        task_filters: state.page === "work" ? platformTaskFilters() : {},
        // 内部工作台不显示已解决的反馈
        feedback_filters: { show_resolved: false }
      }),
      workSurface ? Promise.resolve(state.authentication) : api.getAuthStatus()
    ]);
    platform ||= emptyPlatformSnapshot();
    if (workSurface) platform = mergeWorkPlatformSnapshot(state.platform, platform);
    authentication = normalizeAuthentication(authentication);
    const identityChanged = taskAttachmentIdentityKey({ platform: state.platform, authentication: state.authentication })
      !== taskAttachmentIdentityKey({ platform, authentication });
    if (identityChanged) scheduledReferencedProject = null;
    if (identityChanged || !platform.projects.some(project => String(project.id) === state.selectedProjectId)) state.selectedProjectId = "all";
    invalidateTaskAttachmentCaches(state, { clearPending: identityChanged });
    state.snapshot = snapshot;
    // 检索结果由 retrievalStore 按 feedback id 独立缓存，
    // 快照刷新替换 platform 对象不再丢失/闪烁（旧版把 retrieval 挂在对象上做拷贝保留）。
    state.platform = platform;
    if (!workSurface) state.feedbackSnapshotEpoch += 1;
    const scopeIds = new Set((state.platform.organization_scopes || []).map((item) => String(item.id)));
    if ((!state.organizationScopeChosen && scopeIds.size > 0) || !state.organizationScopeId || (state.organizationScopeId !== "personal" && !scopeIds.has(state.organizationScopeId))) {
      state.organizationScopeId = String(state.platform.organization_scopes?.[0]?.id || "personal");
      state.organizationSection = state.organizationScopeId === "personal" ? "projects" : "overview";
    }
    state.authentication = authentication;
    if (identityChanged && (state.page === 'chat' || isProductWorkspacePage(state.page))) void refreshChat({ quiet:true, resetOwner:true }).catch(() => {});
    if (!workSurface) {
      const account = chatAccountScope();
      conversationRuntimeAccount = account && String(snapshot.user?.id) === String(platform.user?.id) ? account : '';
    }
    taskCreationSourceReadFailed = false;
    updateTaskCreationAutomation({ refreshSetup: !workSurface });
    const visibleTasks = state.snapshot.tasks.filter(scopedTaskFilter);
    if (state.selectedTaskId && !visibleTasks.some((task) => String(task.id) === state.selectedTaskId)) {
      state.selectedTaskId = visibleTasks[0]?.id || "";
    }
    if (!state.selectedTaskId && visibleTasks.length > 0) {
      state.selectedTaskId = visibleTasks[0].id;
    }

    if (!renderCurrentPage) renderCommandBar();
    else if (workSurface && state.page === "work") renderWorkSurface();
    else render();
    routeAuthentication();
  } catch (error) {
    taskCreationSourceReadFailed = true;
    updateTaskCreationAutomation();
    throw error;
  } finally {
    state.refreshing = false;
    finishRefresh();
    renderSyncing(false);
  }
}

async function refreshWorkQuery({ quiet = false } = {}) {
  const healthVersion = state.workSyncHealthVersion || 0;
  const input = currentWorkQueryInput();
  const request = workQueryState.begin(input);
  state.workQuery = {
    key: request.key,
    projection: request.cached || emptyWorkQueryProjection(request.key, request.query),
    loading: true,
    error: ""
  };
  if (state.page === "work") renderWorkSurface();
  try {
    const projection = await api.platformWorkQuery({ query_key: request.key, ...request.query });
    const result = workQueryState.accept(request, projection);
    if (!result.accepted) throw new Error("Work 查询返回了不匹配的 query key。");
    if (!result.current) return projection;
    state.workQuery = { key: request.key, projection, loading: false, error: "" };
    if (healthVersion === (state.workSyncHealthVersion || 0)) {
      state.snapshot = { ...state.snapshot, synced_at: projection.synced_at, realtime: projection.realtime, errors: projection.errors || [] };
    }
    if (state.page === "work") {
      renderWorkSurface();
      if (state.restoreWorkScroll != null) {
        els.platformWorkTable.scrollTop = state.restoreWorkScroll;
        state.restoreWorkScroll = null;
      }
    }
    return projection;
  } catch (error) {
    if (workQueryState.isCurrent(request)) {
      state.workQuery = {
        key: request.key,
        projection: request.cached || emptyWorkQueryProjection(request.key, request.query),
        loading: false,
        error: String(error?.message || "Work 查询失败")
      };
      if (state.page === "work") renderWorkSurface();
    }
    throw error;
  }
}

function mergeWorkPlatformSnapshot(current, incoming) {
  const previousWorkspaces = new Map((current.product_workspaces || []).map((workspace) => [String(workspace.id), workspace]));
  const productWorkspaces = (incoming.product_workspaces || []).map((workspace) => {
    const previous = previousWorkspaces.get(String(workspace.id)) || {};
    return {
      ...previous,
      ...workspace,
      members: previous.members || [],
      feedback_v1: previous.feedback_v1 || [],
      feedback_count: previous.feedback_count ?? workspace.feedback_count ?? 0,
      feedback_management: previous.feedback_management || workspace.feedback_management
    };
  });
  const retainedErrors = (current.errors || []).filter((item) => !["tasks", "task_counts", "tags"].includes(item.section));
  return {
    ...current,
    generated_at: incoming.generated_at,
    source_status: incoming.source_status,
    user: incoming.user,
    ui_preferences: incoming.ui_preferences,
    projects: incoming.projects,
    product_workspaces: productWorkspaces,
    tasks: incoming.tasks,
    task_trees: incoming.task_trees,
    tags: incoming.tags,
    task_replacements: incoming.task_replacements || [],
    automation: incoming.automation,
    errors: [...retainedErrors, ...(incoming.errors || [])]
  };
}

function scheduleRefresh(delay = 80) {
  if (refreshQueued) {
    if (refreshRunning) refreshPending = true;
    return;
  }
  refreshQueued = true;
  window.setTimeout(async () => {
    refreshRunning = true;
    try {
      if (state.page === "work") await refreshWorkQuery({ quiet: true });
      else await refreshSnapshot({ quiet: true, afterMutation: state.page === "chat" });
    } catch (error) {
      showToast(error.message);
    } finally {
      refreshRunning = false;
      refreshQueued = false;
      if (refreshPending) {
        refreshPending = false;
        scheduleRefresh(0);
      }
    }
  }, delay);
}

function scheduleAutomationRefresh(delay = 80) {
  if (automationRefreshQueued) return;
  automationRefreshQueued = true;
  window.setTimeout(async () => {
    automationRefreshQueued = false;
    if (state.refreshing) {
      scheduleAutomationRefresh(delay);
      return;
    }
    await refreshSnapshot({ quiet: true }).catch((error) => showToast(error.message));
  }, delay);
}

function scheduleActivityRefresh(event, delay = 120) {
  activityRefreshQueue.enqueue(event, delay);
}

function activityRunIsVisible(runId) {
  return Boolean(runId && visibleAutomationRun()?.id===runId);
}

async function refreshVisibleAutomationActivity(runId) {
  const event = typeof runId === "object" && runId ? runId : { runId };
  if (!activityEventOwnerIsVisible(event)) return;
  const page = state.page;
  const visibleRun = visibleAutomationRun();
  let nextRun = applyRunActivityPatch(visibleRun, event.patch);
  if (!nextRun) {
    const snapshot = await api.runActivitySnapshot(event.runId);
    if (state.page !== page || !activityEventOwnerIsVisible(event)) return;
    if (!snapshot?.run || !activityOwnerMatchesRun(snapshot.owner, visibleAutomationRun())) return;
    nextRun = snapshot.run;
  }
  if (state.page !== page || !activityEventOwnerIsVisible(event)) return;
  adoptVisibleAutomationRun(nextRun);
  if(page==='chat'){renderAutoChat();return;}
  renderCurrentRun((state.snapshot.blocked_pending_tasks || []).filter(scopedTaskFilter));
}

function visibleAutomationRun() {
  if(state.page==='chat'){
    if(autoChatTarget)return autoChatTarget.run;
    if(conversationOverview.active()?.kind==='auto'&&chatAutoHistory.owner===chatTaskOwner())return chatAutoHistory.run;
  }
  return state.page==='command'?state.snapshot.active_run:null;
}

function activityEventOwnerIsVisible(event) {
  if (!event?.runId) return false;
  const run = visibleAutomationRun();
  return String(run?.id || "") === String(event.runId) && activityOwnerMatchesRun(event.owner, run);
}

function adoptVisibleAutomationRun(run) {
  if (String(state.snapshot.active_run?.id || "") === String(run?.id || "")) {
    state.snapshot = { ...state.snapshot, active_run: run };
  }
  if (autoChatTarget && autoChatTarget.run_id===run.id) {
    autoChatTarget.run = run;
  }
  if(!autoChatTarget&&state.page==='chat'&&chatAutoHistory.runId===run.id)chatAutoHistory.run=run;
}

function scheduleWorkFilterRefresh(delay = 280) {
  window.clearTimeout(workFilterTimer);
  workFilterTimer = window.setTimeout(() => {
    setPlatformTaskSelectionIntent("");
    state.workQueryOffset = 0;
    refreshWorkQuery().catch((error) => showToast(error.message));
  }, delay);
}

function dateInputValue(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 10);
}

function selectedValues(element) {
  return [...element.querySelectorAll('input[type="checkbox"]:checked')].map((input) => input.value).filter(Boolean);
}

function readWorkFiltersFromControls() {
  state.platformWorkFilters = {
    creator_ids: selectedValues(els.workCreatorFilter),
    executor_ids: selectedValues(els.workExecutorFilter),
    tag_ids: selectedValues(els.workTagFilter),
    priorities: selectedValues(els.workPriorityFilter),
    start_time: els.workStartDateFilter.value,
    end_time: els.workEndDateFilter.value
  };
}

function platformTaskFilters() {
  return {
    tree: true,
    states: [state.selectedState],
    search_key: state.platformWorkFilter,
    ...state.platformWorkFilters
  };
}

function currentWorkQueryInput() {
  return {
    project_id: state.selectedProjectId,
    state: state.selectedState,
    search_key: state.platformWorkFilter,
    filters: state.platformWorkFilters,
    offset: state.workQueryOffset,
    limit: WORK_QUERY_WINDOW_SIZE
  };
}

function emptyWorkQueryProjection(key = "", query = normalizeWorkQuery({})) {
  return {
    schema_version: "arcorbit-work-query/v1",
    query_key: key || workQueryKey(query),
    generated_at: "",
    source_status: "loading",
    projects: [],
    product_workspaces: [],
    tasks: [],
    task_trees: [],
    tags: [],
    window: { offset: query.offset || 0, limit: query.limit || WORK_QUERY_WINDOW_SIZE, returned: 0, total: 0, has_more: false },
    errors: []
  };
}

async function refreshChat({ quiet = false, resetOwner = false } = {}) {
  chatRefreshRequested = true;
  chatRefreshQuiet = chatRefreshQuiet && quiet;
  chatRefreshResetOwner = chatRefreshResetOwner || resetOwner;
  if (chatRefreshPromise) return chatRefreshPromise;
  chatRefreshPromise = (async () => {
    let result = null;
    while (chatRefreshRequested) {
      const nextQuiet = chatRefreshQuiet;
      const nextResetOwner = chatRefreshResetOwner;
      chatRefreshRequested = false;
      chatRefreshQuiet = true;
      chatRefreshResetOwner = false;
      if (!nextQuiet) renderChat();
      try {
        result = await chatStateCoordinator.refresh({ quiet: nextQuiet, resetOwner: nextResetOwner });
        await chatScopeController.reconcile();
      } finally {
        renderChat();
      }
    }
    return result;
  })();
  try {
    return await chatRefreshPromise;
  } finally {
    chatRefreshPromise = null;
    if (chatRefreshRequested) scheduleChatRefresh(0);
  }
}

function scheduleChatRefresh(delay = 32) {
  if (chatRefreshTimer !== null) return;
  chatRefreshTimer = window.setTimeout(() => {
    chatRefreshTimer = null;
    refreshChat({ quiet: true }).catch(() => {});
  }, delay);
}

function selectedChatSession() {
  const chat = chatState();
  return chat.snapshot.sessions.find(item => item.id === chat.owner.session_id) || null;
}

function selectedChatProject() {
  const chat = chatState();
  const projects = chat.owner.session_id ? chat.snapshot.projects : chatWorkspaceProjects();
  return projects.find(p=>p.id===chat.owner.project_id) || null;
}
function defaultChatDraftProject() {
  const projects = chatWorkspaceProjects();
  return projects.find(project => project.id === chatState().owner.project_id) || projects[0] || null;
}

function renderChatSession(item, selectedSessionId) {
  const id = escapeHtml(item.id);
  const action = item.active ? '移出活跃' : '加入活跃';
  return `<div class="chat-session-row" data-swipe-target="${item.active ? 'inactive' : 'active'}"><span class="chat-session-swipe-hint" aria-hidden="true"><span>${item.active ? '非活跃' : '活跃'}</span></span><div class="chat-session-front"><button class="chat-session ${item.id === selectedSessionId ? "is-active" : ""}" data-chat-session-id="${id}" type="button"><strong>${escapeHtml(item.title)}</strong><span class="chat-session-statuses" aria-hidden="true"></span></button><button class="chat-project-add" type="button" data-chat-activity-id="${id}" aria-label="${action}：${escapeHtml(item.title)}" title="${action}">${item.active ? '−' : '＋'}</button></div></div>`;
}

function toggleChatActivity(id) {
  if (pendingChatActivity.has(id)) return;
  const session = chatState().snapshot.sessions.find(item => item.id === id);
  if (!session) return;
  pendingChatActivity.add(id);
  return runAction(async () => {
    try {
      await api.setChatActivity({ session_id: id, active: !session.active });
      await refreshChat({ quiet: true });
    } finally {
      pendingChatActivity.delete(id);
    }
  });
}

function renderChatSessionStatuses() {
  const sessions = chatState().snapshot.sessions;
  const runtime = chatAccountScope() && String(state.snapshot.user?.id) === String(state.platform.user?.id)
    ? state.snapshot : null;
  const statuses = chatSessionStatuses(sessions, {
    runtime,
    decisions: chatSessionDecisions.records(),
    consultations: consultationSurface?.requests(),
  });
  for (const row of els.chatSessionList.querySelectorAll('[data-chat-session-id]')) {
    const states = statuses.get(row.dataset.chatSessionId);
    if (!states) continue;
    const group = row.querySelector('.chat-session-statuses');
    const key = states.map(({ key }) => key).join(' ');
    if (group.dataset.statuses === key) continue;
    group.dataset.statuses = key;
    group.innerHTML = states.map(({ key, label }) => `<span class="chat-session-status ${key}">${label}</span>`).join('');
    const label = [row.querySelector('strong').textContent, ...states.map(({ description }) => description)].join(' · ');
    row.title = label;
    row.setAttribute('aria-label', label);
  }
}

function chatListProjectKey(id) {
  return JSON.stringify([chatAccountScope(), chatListMode, chatListMode === 'all' && Boolean(chatListSearch.trim()), id]);
}

function sidebarWorkspace() {
  const id = String(state.selectedProjectId || 'all');
  if (id === 'all') return null;
  return state.platform.projects.find(p => String(p.id) === id) || { id };
}
async function createSidebarChat(projectId) {
  if (!projectId || !chatWorkspaceProjects().some(p => p.id === projectId)) return;
  const opening = ++taskChatOpenVersion;
  const account = chatAccountScope();
  setChatSessionMenuOpen(false);
  chatScopeController.capture();
  await globalThis.arcorbitChatFiles.chats.newPage(projectId, state.settings.codex.chat);
  if (opening !== taskChatOpenVersion || account !== chatAccountScope() || chatState().owner.project_id !== projectId) return;
  globalThis.arcorbitChatFiles.showChat();
  chatScopeController.capture();
  chatTaskPanelMode = 'detail';
  if (isProductWorkspacePage(state.page)) showPage('chat');
  setChatSessionsOpen(false);
  renderChat();
  els.chatInput.focus();
}
function sidebarDraftProject() {
  const workspace = sidebarWorkspace();
  return workspace ? chatWorkspaceProjects().find(p => p.id === workspace.local_project_id) : defaultChatDraftProject();
}
function renderChatSessionGroups(chat) {
  const available = new Set(chatWorkspaceProjects().map(project => project.id));
  const sessionProjects = new Set(chat.snapshot.sessions.map(session => session.project_id));
  const projects = chat.snapshot.projects.filter(project => available.has(project.id) || sessionProjects.has(project.id));
  const unboundProjects = new Map(state.platform.projects
    .filter(project => !available.has(String(project.local_project_id || project.id)))
    .map(project => [`remote:${project.id}`, project]));
  for (const [id, project] of unboundProjects) projects.push({ id, name: project.name });
  const workspace = sidebarWorkspace();
  const allowed = id => !workspace || id === workspace.local_project_id || id === 'remote:' + workspace.id;
  const groups = chatSessionListGroups({
    sessions: chat.snapshot.sessions.filter(s => allowed(s.project_id)),
    projects: projects.filter(p => allowed(p.id)), mode: chatListMode, search: chatListSearch
  });
  return groups.map(group => {
    const key = chatListProjectKey(group.project_id);
    const visibility = chatSessionVisibility(group, {
      collapsed: collapsedChatProjectIds.has(key),
      limit: chatProjectLimits.get(key) || CHAT_SESSION_PREVIEW_LIMIT
    });
    const id = escapeHtml(group.project_id);
    const history = !visibility.collapsed && visibility.hidden_count
      ? `<button class="chat-history-toggle" data-chat-history-project-id="${id}" type="button">查看更多（剩余 ${visibility.hidden_count} 个）</button>` : "";
    const canCreate = available.has(group.project_id);
    const unbound = unboundProjects.get(group.project_id);
    const headingActions = canCreate ? `${gitSummaryButton(group.project_id,group.project_name)}<button class="chat-project-add" type="button" data-chat-new-project-id="${id}" aria-label="在 ${escapeHtml(group.project_name)} 新建对话">＋</button>` : '';
    const rows = group.sessions.length ? visibility.sessions.map(item => renderChatSession(item, chat.owner.session_id)).join("")
      : canCreate ? `<button class="chat-session" data-chat-new-project-id="${id}" type="button" aria-label="在 ${escapeHtml(group.project_name)} 新建对话"><strong>＋ 新建对话</strong></button>`
        : unbound ? `<button class="chat-session" data-chat-bind-project-id="${escapeHtml(unbound.id)}" type="button"><strong>绑定本地目录</strong></button>` : '';
    return `<section class="chat-project-group" data-chat-project-group="${id}"><div class="chat-project-heading"><button type="button" class="chat-project-group-head" data-chat-project-toggle="${id}" aria-expanded="${!visibility.collapsed}"><span aria-hidden="true">${visibility.collapsed ? "▸" : "▾"}</span><strong>${escapeHtml(group.project_name)}</strong><span>${group.sessions.length}</span></button>${headingActions}</div><div class="chat-project-sessions" ${visibility.collapsed ? "hidden" : ""}>${rows}</div>${history}</section>`;
  }).join("");
}

function renderWorkspaceSessions(chat) {
  els.newChatButton.disabled = !sidebarDraftProject();
  const sessionList = renderChatSessionGroups(chat) || `<div class="chat-empty-list">${chatListMode === 'active' ? '暂无活跃会话' : chatListSearch.trim() ? '没有匹配的会话' : '还没有对话'}</div>`;
  if (sessionList !== renderedChatSessionList) {
    const listScroll = els.chatSessionList.scrollTop;
    const focused = els.chatSessionList.contains(document.activeElement) ? document.activeElement : null;
    const focusedProject = focused?.closest('[data-chat-project-group]')?.dataset.chatProjectGroup;
    const focusedAction = focused && ['chatSessionId','chatActivityId','chatGitProject','chatHistoryProjectId','chatProjectToggle','chatNewProjectId','chatBindProjectId'].find(key => focused.dataset[key]);
    const focusedId = focusedAction && focused.dataset[focusedAction];
    const previousGroup = focused?.closest('[data-chat-project-group]');
    const rowIndex = [...(previousGroup?.querySelectorAll('.chat-session-row') || [])].indexOf(focused?.closest('.chat-session-row'));
    cancelChatSessionSwipe();
    els.chatSessionList.innerHTML = sessionList;
    els.chatSessionList.scrollTop = listScroll;
    if (focusedId) {
      const buttons = [...els.chatSessionList.querySelectorAll('button')];
      const projectButton = buttons.find(button => button.dataset.chatProjectToggle === focusedProject);
      const nextRows = projectButton?.closest('[data-chat-project-group]')?.querySelectorAll('.chat-session-row');
      const sibling = rowIndex < 0 || !nextRows?.length ? null : nextRows[Math.min(rowIndex, nextRows.length - 1)];
      const fallback = sibling?.querySelector(focusedAction === 'chatActivityId' ? '[data-chat-activity-id]' : '[data-chat-session-id]');
      (buttons.find(button => button.dataset[focusedAction] === focusedId) || fallback || projectButton
        || document.querySelector('[data-chat-list-mode][aria-pressed="true"]'))?.focus({ preventScroll: true });
    }
    renderedChatSessionList = sessionList;
    els.chatSessionList.querySelectorAll("[data-chat-session-id]").forEach((button) => button.addEventListener("click", () => runAction(async () => {
      setChatSessionMenuOpen(false);
      chatScopeController.capture();
      const opening = ++taskChatOpenVersion;
      const account = chatAccountScope();
      await globalThis.arcorbitChatFiles.chats.openSession(button.dataset.chatSessionId);
      if (opening !== taskChatOpenVersion || account !== chatAccountScope()
          || selectedChatSession()?.id !== button.dataset.chatSessionId) return;
      globalThis.arcorbitChatFiles.showChat({ followOwner: true });
      chatScopeController.capture();
      chatTaskPanelMode = 'detail';
      if (isProductWorkspacePage(state.page)) showPage('chat');
      setChatSessionsOpen(false);
      els.chatInput.focus();
      renderChat();
      if (selectedChatSession()?.id === button.dataset.chatSessionId) conversationExecutions.markViewed(button.dataset.chatSessionId);
    })));
    els.chatSessionList.querySelectorAll("[data-chat-new-project-id]").forEach(button => button.addEventListener("click", () => runAction(async () => {
      await createSidebarChat(button.dataset.chatNewProjectId);
    })));
    els.chatSessionList.querySelectorAll("[data-chat-bind-project-id]").forEach(button =>
      button.addEventListener("click", () => runAction(() => openChatWorkspaceSetup(button.dataset.chatBindProjectId))));
    els.chatSessionList.querySelectorAll("[data-chat-git-project]").forEach(button => button.addEventListener("click", () => runAction(async () => {
      const id = button.dataset.chatGitProject;
      if (id !== toolProjectId()) {
        const product = state.platform.projects.find(p => p.local_project_id === id);
        if (!product) throw Error('请先选择已绑定的产品。');
        await selectProductWorkspace(String(product.id), {navigating:true});
        await showPage(restoredStage(product.id));
        if (toolProjectId() !== id) return;
      }
      chatGitSurface.open(id);
    })));
    els.chatSessionList.querySelectorAll("[data-chat-project-toggle]").forEach(button => button.addEventListener("click", () => {
      const id = chatListProjectKey(button.dataset.chatProjectToggle);
      if (collapsedChatProjectIds.has(id)) collapsedChatProjectIds.delete(id);
      else { collapsedChatProjectIds.add(id); chatProjectLimits.delete(id); }
      renderChat();
    }));
    els.chatSessionList.querySelectorAll("[data-chat-history-project-id]").forEach((button) => button.addEventListener("click", () => {
      const projectId = chatListProjectKey(button.dataset.chatHistoryProjectId);
      chatProjectLimits.set(projectId, (chatProjectLimits.get(projectId) || CHAT_SESSION_PREVIEW_LIMIT) + CHAT_SESSION_PREVIEW_LIMIT);
      renderedChatSessionList = "";
      renderChat();
    }));
  }
  renderChatSessionStatuses();
}

function renderChat() {
  void chatSessionDecisions.sync();
  consultationSurface?.render();
  if(autoChatTarget)renderAutoChat();
  if (!els.chatTranscript) return;
  const account = chatAccountScope();
  if (chatListAccount !== account) {
    chatListAccount = account;
    chatListMode = 'active';
    chatListSearch = '';
    const search = document.getElementById('chatSessionSearch');
    search.value = '';
    search.hidden = true;
    document.querySelectorAll('[data-chat-list-mode]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.chatListMode === 'active')));
  }
  renderChatTaskPanel();
  globalThis.arcorbitChatFiles?.sync();
  void globalThis.arcorbitChatGit?.sync();
  const chat = chatState();
  const session = selectedChatSession();
  updateScheduledSource(session);
  const project = selectedChatProject();
  const bindableRemoteProjects = state.platform.projects;
  const projectOptions = chatWorkspaceProjects().length
    ? chatWorkspaceProjects().map((item) => `<button type="button" role="option" data-chat-project-option="${escapeHtml(item.id)}" aria-selected="${item.id === project?.id}" title="${escapeHtml(item.name)}"><span class="chat-project-check" aria-hidden="true">${item.id === project?.id ? "✓" : ""}</span><span class="chat-project-label">${escapeHtml(item.name)}</span></button>`).join("")
    : `<p>暂无可用项目</p>`;
  if (projectOptions !== renderedChatProjectOptions) {
    els.chatProjectMenu.innerHTML = projectOptions;
    renderedChatProjectOptions = projectOptions;
  }
  const projectLabel = project?.name || (session?.project_id ? `${session.project_id} · 不可用` : "选择项目");
  els.chatWorkspaceFixedLabel.textContent = projectLabel;
  els.chatWorkspaceLabel.title = `固定项目：${projectLabel}`;
  els.chatWorkspaceLabel.setAttribute('aria-label', `固定项目：${projectLabel}`);
  els.chatWorkspaceLabel.hidden = !session;
  els.chatProjectMenuLabel.textContent = projectLabel;
  els.chatProjectMenuButton.title = `选择项目：${projectLabel}`;
  els.chatProjectMenuButton.setAttribute('aria-label', `选择项目：${projectLabel}`);
  els.chatProjectMenuButton.hidden = Boolean(session);
  els.chatProjectMenuButton.disabled = chatWorkspaceProjects().length === 0;
  renderWorkspaceSessions(chat);
  // Update status groups in place so a background refresh cannot replace a pressed entry.
  renderChatGitState();
  els.chatTitle.textContent = session?.title || "新对话";
  els.chatTitle.title = els.chatTitle.textContent;
  els.chatTranscript.setAttribute("aria-busy", String(chat.refreshing));
  els.chatSessionMenuButton.hidden = !session;
  if (session) setChatProjectMenuOpen(false);
  else setChatSessionMenuOpen(false);
  els.chatErrorHost.innerHTML = chat.error || session?.error
    ? `<div class="chat-error" role="alert"><span>${escapeHtml(chat.error || session.error)}</span>${session?.status === "failed" ? `<button class="secondary-button" data-chat-retry-last type="button">编辑后重试</button>` : ""}</div>`
    : "";
  chatConversationSurface.render({
    contextId: session?.id || "chat-draft",
    messages: session ? chat.snapshot.messages : [],
    emptyHtml: session
      ? `<div class="chat-empty"><strong>开始这段对话</strong><p>向 Codex 提问，或说明希望它在 ${escapeHtml(project?.name || "当前项目")} 中完成什么。</p></div>`
      : `<div class="chat-empty"><strong>${project ? "开始新的自由对话" : "需要本地工作区"}</strong><p>${project ? "提问、讨论或一起完成工作。你可以随时停止回答，稍后继续。" : "选择 Workshop Project 和对应本地目录后返回当前草稿。"}</p>${project ? "" : bindableRemoteProjects.length ? `<button class="primary-button" data-chat-add-workspace type="button">选择项目并绑定本地目录</button>` : `<button class="secondary-button" data-chat-copy-workspace-handoff type="button">复制项目连接说明</button>`}</div>`,
  });
  els.chatErrorHost.querySelector("[data-chat-retry-last]")?.addEventListener("click", () => {
    chatStateCoordinator.prepareRetry();
    renderChatComposer();
    els.chatInput.focus();
  });
  els.chatTranscript.querySelector("[data-chat-add-workspace]")?.addEventListener("click", () => runAction(openChatWorkspaceSetup));
  els.chatTranscript.querySelector("[data-chat-copy-workspace-handoff]")?.addEventListener("click", () => runAction(async () => {
    await navigator.clipboard.writeText("Chat 需要一个已绑定本地目录的 Product Workspace。当前账户没有可访问的 Workshop Project；请先加入或创建项目，再为自己选择本地目录。");
    showToast("项目连接说明已复制；聊天草稿保持不变。");
  }));
  renderChatComposer();
}

async function openChatWorkspaceSetup(projectId = "") {
  const projects = state.platform.projects.map((project) => ({ value: project.id, label: project.name }));
  if (!projects.length) throw new Error("当前账户没有可访问的远端项目；请先加入或创建 Workshop Project。");
  await openPlatformAction({
    title: "让 Chat 进入一个本地项目",
    lead: "选择远端项目后再选择它对应的本地目录。绑定期间保留当前 Chat 草稿；失败不会清空选择或草稿。",
    confirmLabel: "选择目录并绑定",
    fields: [
      platformField("project_id", "远端项目", { type: "select", required: true, value: projectId, options: projects }),
      platformField("boundary", "不会连带修改", { value: "组织、成员、任务和 Automation 授权", readonly: true })
    ],
    onSubmit: async (values) => {
      const localProject = await api.pickProject();
      if (!localProject) return { keepOpen: true };
      await bindAutomationWorkspace(values.project_id, localProject.id);
      await refreshChat({ quiet: true, resetOwner: true });
      showToast("已绑定本地目录；聊天草稿已保留");
      return { close: true };
    }
  });
}

function renderChatComposer({ inputOnly = false } = {}) {
  const chat = chatState();
  const session = selectedChatSession();
  const project = selectedChatProject();
  const active = isChatActive(session?.status);
  if (!inputOnly) {
    const configuration = normalizeCodexExecutionSettings(chat.configuration, state.settings.codex.chat);
    setChatSelectOptions(els.chatCodexModel, chatCodexModels.map(item => ({ value: item.model, label: item.displayName || item.model })), configuration.model);
    updateChatCodexEffortOptions(false, configuration.reasoning_effort);
    els.chatCodexModel.disabled = els.chatCodexEffort.disabled = !project;
  }
  chatComposer?.render({draft:chat.draft,hasContext:Boolean(chat.native_context?.capability || chat.native_context?.refs?.length),available:Boolean(project),active,allowSupplement:session?.execution?.mode === "automation",sending:chat.sending,
    stopping:session?.status === "interrupting",waiting:session?.status === "waiting_approval",
    placeholder:project ? "向 Codex 提问或说明希望它在当前项目中完成什么…" : "先配置本地 Product Workspace…"});
  if (!inputOnly) { chatNativeSurface?.render(); chatWorkSurface?.render(); }
}

function setDatalistOptions(list, values) {
  list.replaceChildren(...values.map(({ value, label = value }) => {
    const option = document.createElement("option");
    option.value = value;
    option.label = label;
    return option;
  }));
}

function setChatSelectOptions(select, values, current) {
  const options = [...values];
  if (current && !options.some(item => item.value === current)) options.unshift({ value: current, label: current });
  const signature = JSON.stringify(options);
  if (select.dataset.options !== signature) {
    setDatalistOptions(select, options);
    select.dataset.options = signature;
  }
  select.value = current || options[0]?.value || "";
}

function updateChatCodexEffortOptions(modelChanged = false, current = els.chatCodexEffort.value) {
  const selected = chatCodexModels.find(item => item.model === els.chatCodexModel.value);
  const efforts = selected?.reasoningEfforts || [];
  if (modelChanged && efforts.length && !efforts.includes(current)) current = efforts.includes("medium") ? "medium" : efforts[0];
  setChatSelectOptions(els.chatCodexEffort, efforts.map(value => ({ value })), current);
}

async function loadChatCodexCatalog() {
  if (chatCodexCatalogPromise) return chatCodexCatalogPromise;
  chatCodexCatalogPromise = api.listCodexModels().then(result => {
    chatCodexModels = result?.status === "available" && Array.isArray(result.models) ? result.models : [];
    renderChatComposer();
  }).catch(() => {
    chatCodexModels = [];
    renderChatComposer();
  }).finally(() => { chatCodexCatalogPromise = null; });
  return chatCodexCatalogPromise;
}

function readChatComposerConfiguration() {
  const configuration = {
    model: els.chatCodexModel.value,
    reasoning_effort: els.chatCodexEffort.value
  };
  validateCodexExecutionSettingsPatch(configuration);
  return normalizeCodexExecutionSettings(configuration);
}

function persistChatComposerConfiguration() {
  try {
    const configuration = readChatComposerConfiguration();
    els.chatCodexModel.setAttribute("aria-invalid", "false");
    els.chatCodexEffort.setAttribute("aria-invalid", "false");
    chatStateCoordinator.setConfiguration(configuration);
  } catch {
    els.chatCodexModel.setAttribute("aria-invalid", String(!els.chatCodexModel.value.trim()));
    els.chatCodexEffort.setAttribute("aria-invalid", String(!els.chatCodexEffort.value.trim()));
  }
}

async function sendChat(options) {
  if(autoChatTarget && (selectedChatSession()?.id!==autoChatTarget.session_id || String(selectedChatSession()?.task_id)!==String(autoChatTarget.task_id))) throw Error("任务会话已变化，请重新选择执行。");
  if (!selectedChatProject()) throw new Error("请先选择当前范围内的本地工作区。");
  try {
    chatStateCoordinator.setConfiguration(readChatComposerConfiguration());
    renderChatComposer();
    await chatStateCoordinator.send(options);
  } finally {
    renderChat();
  }
}

function isChatActive(status) {
  return ["starting", "running", "waiting_approval", "interrupting"].includes(status);
}

function render() {
  updateTaskCreationAutomation();
  dismissStaleMemberAddSheet();
  renderPageVisibility();
  renderNavigation();
  renderCommandBar();
  // Hidden workspaces are rendered when navigated to, using the latest state.
  if (state.page === 'chat') renderChat();
  if (state.page === 'organization') renderOrganization();
  if (state.page === 'work') { renderSyncStatusText(); renderPlatformWork(); }
  if (state.page === 'feedback') renderPlatformFeedback();
  if (state.page === 'command') renderCommandCenter();
  if (state.page === 'tasks') renderTaskBrowser();


}

function renderWorkSurface() {
  renderPageVisibility();
  renderNavigation();
  renderCommandBar();
  renderSyncStatusText();
  renderPlatformWork();
}

let renderedWorkspaceSurface = "";
function chatSessionMenuItems() {
  return [...els.chatSessionMenu.querySelectorAll('[role="menuitem"]:not(:disabled):not([hidden])')];
}

function chatProjectMenuItems() {
  return [...els.chatProjectMenu.querySelectorAll('[role="option"]:not(:disabled)')];
}

function setChatProjectMenuOpen(open, { focus = '', restoreFocus = false } = {}) {
  const visible = Boolean(open && !selectedChatSession() && !els.chatProjectMenuButton.hidden && !els.chatProjectMenuButton.disabled);
  if (visible) setChatSessionMenuOpen(false);
  els.chatProjectMenu.hidden = !visible;
  els.chatProjectMenuButton.setAttribute('aria-expanded', String(visible));
  if (visible && focus) {
    const items = chatProjectMenuItems();
    const selected = items.find(item => item.getAttribute('aria-selected') === 'true');
    (focus === 'last' ? items.at(-1) : focus === 'first' ? items[0] : selected || items[0])?.focus({ preventScroll: true });
  } else if (!visible && restoreFocus && !els.chatProjectMenuButton.hidden) {
    els.chatProjectMenuButton.focus({ preventScroll: true });
  }
}

function handleChatProjectMenuKeydown(event) {
  const items = chatProjectMenuItems();
  if (!items.length) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    setChatProjectMenuOpen(false, { restoreFocus: true });
    return;
  }
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const current = Math.max(0, items.indexOf(document.activeElement));
  const next = event.key === 'Home' ? 0
    : event.key === 'End' ? items.length - 1
      : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
  items[next]?.focus({ preventScroll: true });
}

function setChatSessionMenuOpen(open, { focus = '', restoreFocus = false } = {}) {
  const visible = Boolean(open && selectedChatSession());
  if (visible) setChatProjectMenuOpen(false);
  els.chatSessionMenu.hidden = !visible;
  els.chatSessionMenuButton.setAttribute('aria-expanded', String(visible));
  if (visible && focus) {
    const items = chatSessionMenuItems();
    (focus === 'last' ? items.at(-1) : items[0])?.focus();
  } else if (!visible && restoreFocus && !els.chatSessionMenuButton.hidden) {
    els.chatSessionMenuButton.focus({ preventScroll: true });
  }
}

function handleChatSessionMenuKeydown(event) {
  const items = chatSessionMenuItems();
  if (!items.length) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    event.stopPropagation();
    setChatSessionMenuOpen(false, { restoreFocus: true });
    return;
  }
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const current = Math.max(0, items.indexOf(document.activeElement));
  const next = event.key === 'Home' ? 0
    : event.key === 'End' ? items.length - 1
      : (current + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
  items[next]?.focus();
}

function setChatSessionsOpen(open, restoreFocus = false) {
  const narrow = window.matchMedia('(max-width: 760px)').matches;
  const visible = Boolean(open && state.page === 'chat');
  if (!narrow && (restoreFocus || visible)) chatSessionsDesktopCollapsed=!visible;
  if (visible && narrow) document.dispatchEvent(new Event('chat-details-close'));
  const expanded=narrow?visible:!chatSessionsDesktopCollapsed;
  if (!expanded) cancelChatSessionSwipe();
  document.body.classList.toggle('chat-sessions-collapsed', !expanded);
  document.body.classList.toggle('chat-sessions-open', visible&&narrow);
  document.getElementById('chatSessionsToggle').setAttribute('aria-expanded', String(expanded));
  document.querySelector('#chatView .chat-main').inert = visible && narrow;
  if (visible) document.getElementById('chatSessionsClose').focus();
  else if (restoreFocus) document.getElementById('chatSessionsToggle').focus();
}
function renderPageVisibility() {
  void globalThis.arcorbitChatGit?.sync();
  if(state.page!=='chat')chatConversationSurface.setSuspended(true);
  document.body.classList.toggle('chat-active', state.page === 'chat');
  const workspaceSurface = state.page === 'chat' ? 'chat' : 'legacy';
  if (workspaceSurface !== renderedWorkspaceSurface) {
    renderedWorkspaceSurface = workspaceSurface;
    void api.setWorkspaceSurface?.(workspaceSurface);
  }
  engineeringSurface.show(state.page === 'engineering', state.page === 'chat');
  const schedulingScope = scheduledReferencedProject?.id || productPageScope().key;
  scheduledTasksPage.show(state.page === 'scheduled', schedulingScope);
  if(state.page==='operations')renderOperationsScope();
  releaseSurface.show({active:state.page === "release", projectId:state.selectedProjectId});
  const viewPage = state.page === 'idea-add' ? 'idea' : state.page;
  document.querySelectorAll("[data-page-view]").forEach((view) => view.classList.toggle("is-active", view.dataset.pageView === viewPage));
  if (!['idea', 'idea-add', 'product-detail'].includes(state.page)) productSurface.hide();
  if(state.page==='chat')chatConversationSurface.setSuspended(Boolean(globalThis.arcorbitChatFiles?.fileActive()));
  const workspaceActive = isProductWorkspacePage(state.page);
  placeSidebar(state.page === 'chat');
  renderProductWorkspace();
  if (workspaceActive) {
    const stage = currentStage();
    stagePages().open(stage);
    renderChatTaskPanel();
  }
  globalThis.arcorbitChatFiles?.sync();
  if (workspaceActive) { void chatSessionDecisions.sync(); renderWorkspaceSessions(chatState()); }
  if (workspaceActive) void productSurface.loadSidebar().catch(() => {});
  document.querySelectorAll("#legacyPagesMenu [data-page]").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.page === (workspaceActive || state.page === "chat" ? "product" : state.page));
  });
  document.querySelectorAll("#productWorkspaceStages [data-page]").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.page === productStage(state.page));
  });
}

function renderProductWorkspace() {
  const stage = productStage(state.page);
  if (stage && !scheduledReferencedProject && chatAccountScope()) {
    try { localStorage.setItem(stageKey(state.selectedProjectId), stage); } catch {}
  }
  productWorkspace.render(state.page, scheduledReferencedProject?.id || state.selectedProjectId, scheduledReferencedProject, productPageScope().key);
}

function renderNavigation() {
  consultationSurface?.render();
  const snapshot = state.snapshot;
  els.organizationNavCount.textContent = String((state.platform.organization_scopes || []).length);
  els.workNavCount.textContent = String(state.platform.tasks.filter((task) => !task.terminal && platformItemMatchesSelectedProject(task)).length);
  els.automationNavCount.textContent = String(snapshot.queue.filter(scopedTaskFilter).length + (snapshot.active_executions || []).length);
  els.feedbackQueueNavCount.textContent = String((state.platform.feedback_v1 || []).filter(platformItemMatchesSelectedProject).length);
  const accountName = currentWorkshopUserName();
  els.accountName.textContent = accountName;
  els.settingsButton.setAttribute('aria-label', accountName + ' · 账户与设置');
  els.accountAvatar.textContent = accountName.slice(0, 1).toUpperCase() || "W";

}

function renderGlobalStatus() {
  const summary=syncSummary(state.snapshot,state.platform,{authenticated:state.authentication.authenticated,syncing:state.manualSyncing});
  const cooldown = syncCooldownLabel(state.snapshot);
  state.lastRenderedCooldownLabel = cooldown;
  const cooling = cooldown.startsWith('限流冷却中');
  const tone = summary.label === '未登录' ? 'neutral' : summary.busy ? 'busy' : cooling ? 'warning' : summary.errors.length ? 'error' : summary.time ? 'success' : 'neutral';
  const headline = cooling && !summary.busy && summary.label !== '未登录' ? '等待重试' : summary.label;
  const description = {neutral: summary.label === '未登录' ? '登录后即可同步工作空间数据' : '首次同步完成后将在这里显示结果', busy: '正在获取最新数据，请稍候', warning: '请求暂时受限，冷却结束后可重试', error: '部分数据未更新，请查看下方详情', success: '工作空间数据已完成同步'}[tone];
  const statusIcon = {success:'✓', busy:'↻', warning:'!', error:'!', neutral:'−'}[tone];
  document.getElementById('globalSyncDetails').innerHTML = `
    <div class="sync-overview" data-tone="${tone}"><span class="sync-overview-icon" aria-hidden="true">${statusIcon}</span><div><strong>${escapeHtml(headline)}</strong><p>${escapeHtml(description)}</p></div></div>
    <dl class="sync-facts"><div><dt>最近更新</dt><dd>${escapeHtml(summary.time ? formatDateTime(summary.time) : '尚未同步')}</dd></div><div><dt>实时连接</dt><dd>${escapeHtml(realtimeStatusLabel(state.snapshot.realtime).replace(/^实时/, ''))}</dd></div><div><dt>请求状态</dt><dd>${escapeHtml(cooldown === '无请求冷却' ? '正常' : cooldown)}</dd></div></dl>
    ${summary.errors.length ? `<section class="sync-issues"><h4>需要关注 <span>${summary.errors.length}</span></h4><ul>${summary.errors.map(error => `<li>${escapeHtml(error)}</li>`).join('')}</ul></section>` : ''}`;
  const snap=state.snapshot, runs=snap.active_executions||[], count=runs.length, queue=(snap.queue||[]).length, attention=(snap.attention_items||[]).length+(snap.recovery_items||[]).length;
  const indicator = document.getElementById('globalRuntimeSummary');
  Object.assign(indicator.dataset, {
    sync: headline, syncError: String(Boolean(summary.errors.length || cooling)),
    recovery: String(Boolean(snap.recovery_items?.length)),
    attention: String(attention), active: String(Boolean(count || summary.busy || queue))
  });
  els.automationEnabled.checked = Boolean(snap.enabled);
  document.getElementById('globalRuntimeSummaryText').textContent=attention?`运行 · ${attention} 项待处理`:count?`运行中 ${count}`:queue?`排队 ${queue}`:'运行空闲';
  document.getElementById('globalRuntimeDetails').textContent=`执行 ${count} · 排队 ${queue} · 待处理 ${attention}`;
  document.getElementById('globalRuntimeObjects').innerHTML=[...runs,...snap.attention_items||[],...snap.recovery_items||[],...snap.queue||[]].filter((item,index,items)=>{const id=String(item.task_id||item.id||'');return id&&items.findIndex(other=>String(other.task_id||other.id||'')===id)===index;}).map(item=>`<button type="button" class="secondary-button" data-global-task="${escapeHtml(item.task_id||item.id)}" data-global-project="${escapeHtml(item.project_id||item.source_project_id||'')}">${escapeHtml(projectName(item.project_id||item.source_project_id))} · ${escapeHtml(taskDisplayTitle(item.task_title||item.title||item.content,item.task_id||item.id))}</button>`).join('');
  els.queuePauseButton.textContent=snap.queue_paused?'继续领取':'暂停领取';
  els.queuePauseButton.disabled=!snap.enabled;
  void chatSessionDecisions.sync();
  conversationExecutions.render();
}

function renderCommandBar() {
  const project = isProductWorkspacePage(state.page) ? scheduledReferencedProject || currentProject() : null;
  const organizationScope = currentOrganizationScope();
  const organizationCapabilityPage = ["organization", "engineering"].includes(state.page);
  els.scopeTitle.textContent = state.page === 'engineering' ? '本机全局配置' : organizationCapabilityPage
    ? organizationScope?.name || "个人项目"
    : project?.name || "全部项目";
  els.pageTitle.textContent = {
    chat: "Chat", scheduled: "定时任务", "product-detail": "产品详情", "idea-add": "添加 Idea", idea: "Idea", organization: "Organization", engineering: "Engineering",
    work: "Work", feedback: "Feedback", command: "Automation", release: "Release", operations: "Operations",
    tasks: STATE_LABELS[state.selectedState]
  }[state.page] || "ArcOrbit";
  els.automationEnabled.checked = Boolean(state.snapshot.enabled);
  els.automationEnabled.disabled = !state.authentication.authenticated;
  renderGlobalStatus();
  renderProductFeedbackTrigger();
}

function renderProductFeedbackTrigger() {
  const count = state.authentication.authenticated && state.productFeedback.configured
    ? Math.max(0, Math.trunc(Number(state.productFeedback.unread_count) || 0))
    : 0;
  els.productFeedbackUnreadBadge.textContent = count > 99 ? "99+" : String(count);
  els.productFeedbackUnreadBadge.classList.toggle("hidden", count === 0);
  els.productFeedbackUnreadBadge.setAttribute("aria-label", `${count} 条未读反馈`);
}

function renderOperationsScope() {
  const names=(state.platform.projects||[]).filter(p=>includesProject(productPageScope(),p.id)).map(p=>p.name);
  document.getElementById('operationsScope').textContent=names.length?`当前范围：${names.join('、')}`:'当前账户没有可见项目';
  document.getElementById('operationsEmpty').textContent=names.length?'当前范围尚无已接入的运营记录。运营能力处于规划阶段。':'加入或创建项目后，可在这里查看运营记录。';
}

async function performGuidanceAction(guidance, { task = guidance.task, workspace = guidance.workspace } = {}) {
  switch (guidance.action_id) {
    case "open_auth":
      await openSettings({ loginGate: true });
      return;
    case "open_recovery": case "open_attention": {
      const items=guidance.action_id==="open_recovery"?state.snapshot.recovery_items:state.snapshot.attention_items;
      return openAutoChat(guidance.item || items.find(item=>task ? String(item.task_id)===String(task.id) : scopedTaskFilter(item)));
    }

    case "review_completion": openWorkGuidanceTask(task, "completed"); return;
    case "open_organization": showPage("organization"); return;
    case "bind_workspace": await bindProjectWorkspace(workspace); return;
    case "check_setup": await checkSetupReadinessForSelection(workspace?.local_project_id, {
      presentSetup: !["organization", "chat"].includes(state.page)
    }); return;
    case "enable_project":
      await api.setProjectParticipation(workspace.id, true);
      await refreshSnapshot({ quiet: true, afterMutation: true });
      showToast("已允许此项目自动领取");
      return;
    case "review_task": openWorkGuidanceTask(task, "pending_review"); return;
    case "create_for_arcorbit": await createTaskForArcOrbit(workspace?.id); return;
    case "enable_automation":
      if (!window.confirm("开始自动执行只开启全局新任务领取；不会修改任务状态、项目授权或停止当前运行。继续吗？")) return;
      await api.setAutomationEnabled(true);
      await refreshSnapshot();
      return;
    case "resume_queue":
      await api.setQueuePaused(false);
      await refreshSnapshot();
      return;
    case "view_automation": showPage("command"); return;
    case "retry_refresh": await refreshSnapshot(); return;
    case "edit_assignee": await editTask(task.id, { focusField: "executor_id" }); return;
    case "confirm_review":
      await executeManagedAction("task.update", { task_id: task.id, state: "pending", expected_state: "pending_review" }, "任务已确认为待处理；正在重新计算执行资格");
      return;
    case "copy_handoff":
      await navigator.clipboard.writeText(`${workspace?.name || task?.project_name || "当前项目"}\n${guidance.title}\n${guidance.reason}\n责任角色：Project owner / admin`);
      showToast("处理说明已复制；ArcOrbit 未发送外部消息。");
      return;
    default: return;
  }
}

function openWorkGuidanceTask(task, targetState = task?.state || "pending") {
  if (task?.project_id) state.selectedProjectId = String(task.project_id);
  if (task?.id) setPlatformTaskSelectionIntent(task.id);
  state.selectedState = targetState;
  state.platformWorkFilter = "";
  state.platformWorkFilters = defaultWorkFilters();
  state.workQueryOffset = 0;
  showPage("work");
  if (task?.id) openProductWorkDetail(task.id);
}

async function bindProjectWorkspace(workspace, { surface = "inline" } = {}) {
  if (!workspace?.id) throw new Error("未找到要绑定的远端项目。");
  const localProject = await api.pickProject();
  if (!localProject) return;
  await bindAutomationWorkspace(workspace.id, localProject.id, {
    surface,
    successMessage: `${workspace.name || "项目"}已绑定本地目录`
  });
}

async function bindAutomationWorkspace(remoteProjectId, localProjectId, { surface = "inline", successMessage = "" } = {}) {
  await api.bindAutomationProject(remoteProjectId, localProjectId);
  // 写入成功即反馈；setup 检查与快照刷新静默进行，不把过程细节甩给用户。
  if (successMessage) showToast(successMessage);
  let setupError = null;
  if (localProjectId) {
    try {
      // 本地目录绑定是个人工作区设置：默认原位检查，不弹全屏 Setup/登录检测页。
      // 仅显式 surface === "setup" 才呈现全屏（与 organization/Chat 原位语义一致）。
      await checkSetupReadinessForSelection(localProjectId, { presentSetup: surface === "setup" });
    } catch (error) {
      setupError = error;
    }
  }
  await refreshSnapshot({ quiet: true, afterMutation: true });
  if (state.page === "organization") renderOrganization();
  if (setupError) throw setupError;
}

async function createTaskForArcOrbit(defaultProjectId = "") {
  const projects = workspaceOptions().filter((project) => !defaultProjectId || String(project.value) === String(defaultProjectId));
  if (!projects.length) throw new Error("当前没有可由你创建待处理任务的产品。");
  const initialProjectId = defaultProjectId || projects[0].value;
  const currentUserId = projectCurrentUserExecutorId(initialProjectId);
  if (!currentUserId) {
    throw new Error("无法确认当前用户在所选产品中的执行人身份，请刷新项目后重试。");
  }
  await openPlatformAction({
    title: "创建并交给 ArcOrbit",
    lead: "这是明确的自动执行意图：执行人固定为当前用户，状态固定为待处理。普通 Work 创建仍默认待评审。",
    confirmLabel: "创建并进入待处理",
    fields: [
      platformField("project_id", "产品", { type: "select", required: true, value: initialProjectId, options: projects }),
      platformField("content", "待办内容", { type: "textarea", required: true }),
      platformField("executor", "执行人", { value: executorLabel(currentWorkshopUserName(), currentUserId, currentUserId), readonly: true }),
      platformField("task_state", "状态", { value: "待处理 · 进入 Automation 候选", readonly: true }),
      platformField("priority", "优先级", { type: "select", value: "", options: taskPriorityOptions() })
    ],
    onSubmit: async (values) => {
      const executorId = projectCurrentUserExecutorId(values.project_id);
      if (!executorId) throw new Error("无法确认当前用户在所选产品中的执行人身份，请刷新项目后重试。");
      const input = { project_id: values.project_id, content: values.content, state: "pending", executor_id: executorId };
      if (values.priority !== "") input.priority = values.priority;
      await executeManagedAction("task.create", input, "待处理任务已创建；正在重新计算下一步", { tolerateRefreshFailure: true });
      return { close: true };
    }
  });
}

function renderOrganization() {
  dismissStaleMemberAddSheet();
  const scopes = state.platform.organization_scopes || [];
  const scope = currentOrganizationScope();
  const personal = state.organizationScopeId === "personal" || !scope;
  const personalProjects = state.platform.personal_projects || [];
  els.organizationScopeList.innerHTML = [
    `<button class="organization-scope-item ${personal ? "is-active" : ""}" data-organization-scope="personal" type="button"><span><strong>个人项目</strong><small>个人与外部参与</small></span><em>${personalProjects.length}</em></button>`,
    ...scopes.map((item) => `<button class="organization-scope-item ${String(item.id) === state.organizationScopeId ? "is-active" : ""}" data-organization-scope="${escapeHtml(item.id)}" type="button"><span><strong>${escapeHtml(item.name)}</strong><small>${escapeHtml(item.current_user_role || "只读")} · ${item.project_visibility === "all_projects" ? "全部项目" : "我参与的项目"}</small></span><em>${item.projects.length}</em></button>`)
  ].join("");
  els.organizationScopeList.querySelectorAll("[data-organization-scope]").forEach((button) => button.addEventListener("click", () => {
    state.organizationScopeId = button.dataset.organizationScope;
    state.organizationScopeChosen = true;
    state.organizationSection = state.organizationScopeId === "personal" ? "projects" : "overview";
    state.selectedOrganizationMemberId = "";
    state.selectedOrganizationProjectId = "";
    renderOrganization();
    renderCommandBar();
  }));
  els.organizationTabs.querySelectorAll("[data-organization-section]").forEach((button) => {
    const disabled = personal && button.dataset.organizationSection !== "projects";
    button.disabled = disabled;
    button.classList.toggle("is-active", button.dataset.organizationSection === state.organizationSection);
  });
  if (personal && state.organizationSection !== "projects") state.organizationSection = "projects";

  els.organizationEyebrow.textContent = personal ? "PERSONAL PROJECTS" : `ORGANIZATION · ${(scope.current_user_role || "READ ONLY").toUpperCase()}`;
  els.organizationHeading.textContent = personal ? "个人项目" : scope.name;
  els.organizationSummary.textContent = personal
    ? `${personalProjects.length} 个无组织或外部参与项目。`
    : `${scope.members.length} 位成员 · ${scope.projects.length} 个${scope.project_visibility === "all_projects" ? "组织项目" : "我参与的项目"}${scope.degraded ? " · 部分数据降级" : ""}`;
  const canManageOrganization = !personal && ["owner", "admin"].includes(scope.current_user_role);
  els.organizationScopeActions.innerHTML = personal
    ? `<button data-project-create type="button" class="primary-button">创建个人项目</button>`
    : `${canManageOrganization ? `<button data-organization-edit="${escapeHtml(scope.id)}" type="button" class="secondary-button">编辑组织</button><button data-organization-invite="${escapeHtml(scope.id)}" type="button" class="primary-button">生成组织邀请</button>` : ""}${scope.current_user_role === "owner" ? `<button data-organization-delete="${escapeHtml(scope.id)}" type="button" class="text-button danger-action">删除组织</button>` : ""}<button data-project-create type="button" class="secondary-button">创建组织项目</button>`;

  if (personal || state.organizationSection === "projects") renderOrganizationProjects(scope, personalProjects);
  else if (state.organizationSection === "members") renderOrganizationMembers(scope);
  else renderOrganizationOverview(scope);
  wireOrganizationActions();
}

function renderOrganizationOverview(scope) {
  const members = scope.members || [];
  const projects = scope.projects || [];
  const projectMembers = state.platform.project_members || [];
  const notice = scope.project_visibility === "all_projects"
    ? "你可以查看组织全部项目。"
    : "当前仅显示你参与的项目；组织全部项目只对 owner/admin 开放。";
  const matrix = projects.length && members.length ? `<div class="organization-matrix-wrap"><table class="data-table organization-matrix"><thead><tr><th>成员</th>${projects.map((project) => `<th><button data-organization-project-open="${escapeHtml(project.id)}" type="button">${escapeHtml(project.name)}</button></th>`).join("")}</tr></thead><tbody>${members.map((member) => `<tr><td><button data-organization-member-open="${escapeHtml(member.id)}" type="button"><strong>${escapeHtml(member.username)}</strong><small>${escapeHtml(member.role)}${member.is_me ? " · 我" : ""}</small></button></td>${projects.map((project) => { const relation = projectMembers.find((item) => String(item.project_id) === String(project.id) && String(item.user_id) === String(member.user_id)); return `<td>${relation ? `<strong>${escapeHtml(relation.role)}</strong><small>${escapeHtml(relation.duty || "未填写职责")}</small>` : "—"}</td>`; }).join("")}</tr>`).join("")}</tbody></table></div>` : `<div class="empty-state">当前范围还没有可组成关系矩阵的成员与项目。</div>`;
  els.organizationContent.innerHTML = `<div class="metric-grid organization-metrics">${metric("组织成员", members.length, "Workshop OrganizationMember", "healthy")}${metric("可见项目", projects.length, scope.project_visibility === "all_projects" ? "组织全部项目" : "我参与的项目", "")}${metric("当前角色", scope.current_user_role || "只读", notice, "")}</div><div class="capability-notice"><strong>${scope.project_visibility === "all_projects" ? "完整治理范围" : "有限项目范围"}</strong><span>${escapeHtml(notice)}</span></div><section class="panel-card"><div class="section-title-row"><div><span class="section-icon">▦</span><div><h2>成员参与全貌</h2><p>只读关系矩阵；不能在单元格中直接添加成员</p></div></div></div>${matrix}</section>`;
}

function renderOrganizationMembers(scope) {
  const members = [...(scope.members || [])].sort((left, right) => Number(right.is_me) - Number(left.is_me) || left.username.localeCompare(right.username, "zh-CN"));
  const selected = members.find((member) => String(member.id) === state.selectedOrganizationMemberId) || members[0];
  if (selected) state.selectedOrganizationMemberId = String(selected.id);
  const relations = selected ? (state.platform.project_members || []).filter((item) => String(item.user_id) === String(selected.user_id) && scope.projects.some((project) => String(project.id) === String(item.project_id))) : [];
  const canChangeRole = (member) => scope.current_user_role === "owner" && member.role !== "owner";
  const canRemove = (member) => member.is_me || (["owner", "admin"].includes(scope.current_user_role) && member.role !== "owner");
  els.organizationContent.innerHTML = `<div class="organization-detail-grid"><section class="panel-card"><div class="section-title-row"><div><span class="section-icon">◎</span><div><h2>组织成员</h2><p>先管理组织身份，再查看已有项目关系</p></div></div></div>${members.length ? `<div class="member-directory">${members.map((member) => `<button class="member-directory-row ${String(member.id) === String(selected?.id) ? "is-active" : ""}" data-organization-member-open="${escapeHtml(member.id)}" type="button"><span><strong>${escapeHtml(member.username)}${member.is_me ? " · 我" : ""}</strong><small>${escapeHtml(member.role)} · ${(state.platform.project_members || []).filter((item) => String(item.user_id) === String(member.user_id) && scope.projects.some((project) => String(project.id) === String(item.project_id))).length} 个项目</small></span><em>查看 →</em></button>`).join("")}</div>` : `<div class="empty-state">尚无组织成员。</div>`}</section><aside class="inspector-card organization-inspector">${selected ? `<p class="eyebrow">MEMBER</p><h2>${escapeHtml(selected.username)}</h2><p>${escapeHtml(selected.role)}${selected.is_me ? " · 当前用户" : ""}</p><div class="row-actions">${canChangeRole(selected) ? `<button data-organization-member-edit="${escapeHtml(selected.id)}" data-member-organization="${escapeHtml(scope.id)}" type="button">调整组织角色</button>` : ""}${canRemove(selected) ? `<button class="danger-action" data-organization-member-delete="${escapeHtml(selected.id)}" data-member-organization="${escapeHtml(scope.id)}" type="button">${selected.is_me ? "退出组织" : "移除成员"}</button>` : ""}</div><h3>已有项目关系</h3>${relations.length ? `<div class="compact-list">${relations.map((relation) => `<button class="compact-row" data-organization-project-open="${escapeHtml(relation.project_id)}" type="button"><span><strong>${escapeHtml(relation.project_name)}</strong><small>${escapeHtml(relation.role)} · ${escapeHtml(relation.duty || "未填写职责")}${relation.is_external ? " · 外部成员" : ""}</small></span><em>查看项目 →</em></button>`).join("")}</div>` : `<div class="empty-state compact">在当前可见范围内没有项目关系。</div>`}<div class="capability-notice"><strong>为何这里没有项目邀请？</strong><span>项目邀请是通用凭证，不绑定当前成员。请进入明确的项目详情生成，再由对方自行使用邀请码加入。</span></div>` : `<div class="empty-state">选择一位成员查看详情。</div>`}</aside></div>`;
}

function renderOrganizationProjects(scope, personalProjects) {
  const personal = !scope;
  const projects = personal ? personalProjects : scope.projects || [];
  const selected = projects.find((project) => String(project.id) === state.selectedOrganizationProjectId) || projects[0];
  if (selected) state.selectedOrganizationProjectId = String(selected.id);
  const members = selected ? (state.platform.project_members || []).filter((member) => String(member.project_id) === String(selected.id)) : [];
  const canManage = selected && ["owner", "admin"].includes(selected.current_user_role);
  const selectedScopeLabel = personal ? (selected?.external_participation ? "外部参与" : "个人项目") : scope?.name || "";
  els.organizationContent.innerHTML = `${!personal && scope.project_visibility !== "all_projects" ? `<div class="capability-notice"><strong>当前显示你参与的项目</strong><span>组织全部项目仅 owner/admin 可见。</span></div>` : ""}<div class="organization-detail-grid"><section class="panel-card"><div class="section-title-row"><div><span class="section-icon">▦</span><div><h2>${personal ? "个人与外部参与项目" : "组织项目"}</h2></div></div><button data-project-create type="button">创建项目</button></div>${projects.length ? `<div class="project-directory">${projects.map((project) => `<button class="project-directory-row ${String(project.id) === String(selected?.id) ? "is-active" : ""}" data-organization-project-open="${escapeHtml(project.id)}" type="button"><span class="product-identity"><i>${escapeHtml(project.name.slice(0, 1).toUpperCase())}</i><span><strong>${escapeHtml(project.name)}</strong><small>${escapeHtml(project.current_user_role || "只读")} · ${project.local_project_path ? "本地已绑定" : "仅远端"}</small></span></span><span class="product-facts"><em>${project.participating ? "Automation 已授权" : "Automation 未授权"}</em></span></button>`).join("")}</div>` : `<div class="empty-state">当前范围没有可见项目。</div>`}</section><aside class="inspector-card organization-inspector">${selected ? `<p class="eyebrow">PROJECT · ${escapeHtml(selected.current_user_role || "READ ONLY")}</p><h2>${escapeHtml(selected.name)}</h2><div class="inspector-binding-block" data-binding-block="repository"><h3>代码仓库</h3><div class="project-connection-list"><span><strong>Git 地址</strong><small>${escapeHtml(selected.git_url || "未设置 Git 地址")}</small></span><span><strong>本地目录</strong><small>${escapeHtml(selected.local_project_path || "尚未绑定")}</small></span></div>${organizationProjectGuidance(selected, canManage)}</div><div class="inspector-binding-block" data-binding-block="knowledge"><h3>知识库</h3><div class="project-connection-list"><span><strong>外部数据连接器</strong><small>本期预留 · 后续对接三方知识库平台</small></span></div></div><div class="project-connection-list"><span><strong>组织归属</strong><small>${escapeHtml(selectedScopeLabel)} · 创建后不可在 ArcOrbit 迁移</small></span><span><strong>Automation</strong><small>${selected.participating ? "已授权自动领取" : "未授权自动领取"}</small></span></div><div class="row-actions project-detail-actions">${canManage ? `<button data-product-edit="${escapeHtml(selected.id)}" type="button">编辑事实</button><button data-product-invite="${escapeHtml(selected.id)}" type="button">生成项目邀请</button>` : ""}${selected.current_user_role === "owner" ? `<button class="danger-action" data-product-delete="${escapeHtml(selected.id)}" type="button">删除项目</button>` : ""}</div><h3>项目成员 · ${members.length}</h3>${canManage && !personal ? `<button data-project-member-add="${escapeHtml(selected.id)}" type="button">从组织添加成员</button>` : ""}${members.length ? `<div class="compact-list">${members.map((member) => { const canEdit = selected.current_user_role === "owner" && member.role !== "owner"; const canRemove = member.is_me || (["owner", "admin"].includes(selected.current_user_role) && member.role !== "owner"); return `<div class="compact-row"><span><strong>${escapeHtml(member.username)}${member.is_me ? " · 我" : ""}</strong><small>${escapeHtml(member.role)} · ${escapeHtml(member.duty || "未填写职责")}${member.is_external ? " · 外部" : ""}</small></span><span class="row-actions">${canEdit ? `<button data-project-member-edit="${escapeHtml(member.id)}" data-member-project="${escapeHtml(selected.id)}" type="button">角色/职责</button>` : ""}${canRemove ? `<button class="danger-action" data-project-member-delete="${escapeHtml(member.id)}" data-member-project="${escapeHtml(selected.id)}" type="button">${member.is_me ? "退出" : "移除"}</button>` : ""}</span></div>`; }).join("")}</div>` : `<div class="empty-state compact">尚无可显示成员。</div>`}` : `<div class="empty-state">选择一个项目查看详情。</div>`}</aside></div>`;
}

function organizationProjectGuidance(project, canManage) {
  if (!project.local_project_path && !project.local_project_id) return `<div class="inline-guidance"><strong>本地连接未完成</strong><p>绑定目录是当前设备上的个人工作区设置，会启用 Chat 和本地 Automation；不会修改项目成员或授权领取。</p><button class="primary-button" data-organization-bind-workspace="${escapeHtml(project.id)}" type="button">选择本地目录</button></div>`;
  if (!project.participating) return `<div class="inline-guidance"><strong>项目尚未允许自动领取</strong><p>项目目录已绑定；授权只扩大该项目候选范围。</p>${canManage ? `<button class="primary-button" data-organization-enable-project="${escapeHtml(project.id)}" type="button">允许此项目</button>` : `<small>责任角色：Project owner / admin。当前角色 ${escapeHtml(project.current_user_role || "只读")} 无法完成此动作。</small><button class="secondary-button" data-organization-copy-handoff="${escapeHtml(project.id)}" type="button">复制处理说明</button>`}</div>`;
  return `<div class="inline-guidance is-ready"><strong>项目连接已准备</strong><p>本地目录和项目授权已就绪。</p></div>`;
}

function dismissStaleMemberAddSheet() {
  if (activeMemberAddSheet && !activeMemberAddSheet.isCurrent()) { activeMemberAddSheet.close(); activeMemberAddSheet = null; }
}

function wireOrganizationActions() {
  els.organizationContent.querySelectorAll("[data-project-member-add]").forEach((button) => button.addEventListener("click", () => {
    const project = state.platform.projects.find((item) => String(item.id) === button.dataset.projectMemberAdd);
    if (!project) return;
    const accountId = String(state.platform.user?.id || "");
    const scopeId = state.organizationScopeId;
    const isCurrent = () => state.page === "organization" && state.organizationScopeId === scopeId && String(state.platform.user?.id || "") === accountId && state.selectedOrganizationProjectId === String(project.id);
    activeMemberAddSheet?.close();
    const organization = state.platform.organizations.find((item) => String(item.id) === String(project.organization_id));
    const close = openMemberAddSheet({ project, organization, accountId, isCurrent, execute: (command, input) => api.executePlatformAction(command, input), refresh: async (current) => {
      if (state.refreshing) await state.snapshotRefreshPromise;
      if (!current()) return;
      const snapshot = await api.platformSnapshot({ sections: ["organizations", "members"] });
      if (!current()) return;
      if (String(snapshot.user?.id || "") !== accountId || (snapshot.errors || []).some((error) => ["projects", "organization_projects", "organization_members", "project_members", "members"].includes(error.section))) throw new Error("项目成员刷新失败");
      state.platform = { ...state.platform, projects: snapshot.projects, organization_scopes: snapshot.organization_scopes, organization_members: snapshot.organization_members, project_members: snapshot.project_members };
      renderOrganization();
    } });
    activeMemberAddSheet = { close, isCurrent };
  }));
  els.organizationContent.querySelectorAll("[data-organization-member-open]").forEach((button) => button.addEventListener("click", () => { state.selectedOrganizationMemberId = button.dataset.organizationMemberOpen; state.organizationSection = "members"; renderOrganization(); }));
  els.organizationContent.querySelectorAll("[data-organization-project-open]").forEach((button) => button.addEventListener("click", () => { state.selectedOrganizationProjectId = button.dataset.organizationProjectOpen; state.organizationSection = "projects"; renderOrganization(); }));
  document.querySelectorAll("[data-project-create]").forEach((button) => button.onclick = () => runAction(createProduct));
  els.organizationScopeActions.querySelectorAll("[data-organization-edit]").forEach((button) => button.addEventListener("click", () => runAction(() => editOrganization(button.dataset.organizationEdit))));
  els.organizationScopeActions.querySelectorAll("[data-organization-invite]").forEach((button) => button.addEventListener("click", () => runAction(() => inviteOrganization(button.dataset.organizationInvite))));
  els.organizationScopeActions.querySelectorAll("[data-organization-delete]").forEach((button) => button.addEventListener("click", () => runAction(() => deleteOrganization(button.dataset.organizationDelete))));
  els.organizationContent.querySelectorAll("[data-product-edit]").forEach((button) => button.addEventListener("click", () => runAction(() => editProduct(button.dataset.productEdit))));
  els.organizationContent.querySelectorAll("[data-product-invite]").forEach((button) => button.addEventListener("click", () => runAction(() => inviteProject(button.dataset.productInvite))));
  els.organizationContent.querySelectorAll("[data-product-delete]").forEach((button) => button.addEventListener("click", () => runAction(() => deleteProduct(button.dataset.productDelete))));
  els.organizationContent.querySelectorAll("[data-organization-bind-workspace]").forEach((button) => button.addEventListener("click", () => runAction(() => bindProjectWorkspace(findWorkspace(button.dataset.organizationBindWorkspace), { surface: "organization" }))));
  els.organizationContent.querySelectorAll("[data-organization-enable-project]").forEach((button) => button.addEventListener("click", () => runAction(async () => {
    await api.setProjectParticipation(button.dataset.organizationEnableProject, true);
    await refreshSnapshot({ quiet: true, afterMutation: true });
    showToast("已允许此项目自动领取");
  })));
  els.organizationContent.querySelectorAll("[data-organization-copy-handoff]").forEach((button) => button.addEventListener("click", () => runAction(() => performGuidanceAction({ action_id: "copy_handoff", title: "完成项目连接准备", reason: "需要绑定本地目录或允许项目自动领取。", workspace: findWorkspace(button.dataset.organizationCopyHandoff) }))));
  els.organizationContent.querySelectorAll("[data-organization-member-edit]").forEach((button) => button.addEventListener("click", () => runAction(() => editOrganizationMember(button.dataset.organizationMemberEdit, button.dataset.memberOrganization))));
  els.organizationContent.querySelectorAll("[data-organization-member-delete]").forEach((button) => button.addEventListener("click", () => runAction(() => deleteOrganizationMember(button.dataset.organizationMemberDelete, button.dataset.memberOrganization))));
  els.organizationContent.querySelectorAll("[data-project-member-edit]").forEach((button) => button.addEventListener("click", () => runAction(() => editProjectMember(button.dataset.projectMemberEdit, button.dataset.memberProject))));
  els.organizationContent.querySelectorAll("[data-project-member-delete]").forEach((button) => button.addEventListener("click", () => runAction(() => deleteProjectMember(button.dataset.projectMemberDelete, button.dataset.memberProject))));
}

function renderPlatformWork() {
  els.platformWorkFilter.value = state.platformWorkFilter;
  renderWorkFilterControls();
  const projection = state.workQuery.projection || emptyWorkQueryProjection();
  const scopedTasks = (projection.tasks || []).filter(platformItemMatchesSelectedProject);
  const stateCounts = workStateCounts(projection);
  els.workStateFilters.innerHTML = TASK_STATES.map((taskState) => `<button class="work-state-filter ${state.selectedState === taskState ? "is-active" : ""}" data-work-state="${taskState}" type="button" aria-label="${STATE_LABELS[taskState]}，${stateCounts[taskState]} 项" aria-pressed="${state.selectedState === taskState}"><span>${STATE_ICONS[taskState]}</span><strong>${STATE_LABELS[taskState]}</strong><em aria-hidden="true">${stateCounts[taskState]}</em></button>`).join("");
  els.workStateSelect.innerHTML = TASK_STATES.map((taskState) => `<option value="${taskState}" ${state.selectedState === taskState ? "selected" : ""}>${STATE_LABELS[taskState]} · ${stateCounts[taskState]}</option>`).join("");
  const treeSummaries = (projection.task_trees || []).filter(platformItemMatchesSelectedProject);
  const matchedTotal = treeSummaries.reduce((sum, item) => sum + Number(item.matched_total || 0), 0);
  const completedTotal = treeSummaries.reduce((sum, item) => sum + Number(item.total || 0), 0);
  const hasTreeSummary = treeSummaries.length > 0;
  const queryStatus = state.workQuery.loading ? " · 本地查询中" : state.workQuery.error ? " · 本地查询失败，保留匹配结果" : "";
  els.workStateSummary.textContent = `${currentProject()?.name || "全部项目"} · 命中 ${hasTreeSummary ? matchedTotal : stateCounts[state.selectedState]} / 补全树 ${hasTreeSummary ? completedTotal : projection.window?.total || scopedTasks.length} · ${STATE_LABELS[state.selectedState]} ${stateCounts[state.selectedState]} 项${queryStatus}`;
  els.workStateFilters.querySelectorAll("[data-work-state]").forEach((button) => button.addEventListener("click", () => openWorkState(button.dataset.workState)));
  const stateTasks = scopedTasks.filter((task) => task.state === state.selectedState);
  const tasks = scopedTasks.some((task) => Number.isInteger(task.tree_depth)) ? scopedTasks : rankTasks(stateTasks);
  if (!state.workQuery.loading && !tasks.some((task) => String(task.id) === String(state.selectedPlatformTaskId))) state.selectedPlatformTaskId = String(tasks[0]?.id || "");
  const selectedTask = tasks.find((task) => String(task.id) === String(state.selectedPlatformTaskId)) || null;
  const table = tasks.length ? `<table class="data-table platform-work-table"><colgroup><col style="width:90px"><col><col style="width:130px"><col style="width:92px"><col style="width:72px"><col style="width:100px"></colgroup><thead><tr><th>待办</th><th>内容</th><th>产品</th><th>状态</th><th>优先级</th><th>执行人</th></tr></thead><tbody>${tasks.map((task) => { const depth = Math.max(0, Number(task.tree_depth || 0)); const lineageOnly = task.state !== state.selectedState || task.tree_matched === false; const rowContext = [lineageOnly ? "用于补全层级" : "", task.tags ? `标签：${Array.isArray(task.tags) ? task.tags.join(" · ") : task.tags}` : ""].filter(Boolean).join(" · "); return `<tr class="${String(task.id) === state.selectedPlatformTaskId ? "selected" : ""} ${lineageOnly ? "tree-lineage" : ""}" data-platform-task-select="${escapeHtml(task.id)}"><td class="queue-number">${escapeHtml(task.id)}</td><td class="task-title-cell" style="--task-tree-depth:${depth}" title="${escapeHtml(rowContext)}"><span class="task-tree-title">${depth ? "↳ " : ""}${escapeHtml(displayTaskTitle(task))}</span></td><td>${escapeHtml(task.project_name)}</td><td><span class="status-pill ${escapeHtml(task.state)}">${escapeHtml(STATE_LABELS[task.state] || task.state)}</span></td><td>${escapeHtml(formatPriority(task.priority))}</td><td>${escapeHtml(taskExecutorName(task))}</td></tr>`; }).join("")}</tbody></table>` : `<div class="empty-state">${state.workQuery.loading ? "正在载入与当前查询匹配的待办…" : state.workQuery.error ? `加载失败：${escapeHtml(state.workQuery.error)}` : "当前范围或筛选条件下没有待办。"}</div>`;
  const windowInfo = projection.window || { offset: 0, returned: tasks.length, total: tasks.length, has_more: false };
  const previousOffset = Math.max(0, Number(windowInfo.offset || 0) - WORK_QUERY_WINDOW_SIZE);
  const nextOffset = Number(windowInfo.offset || 0) + Number(windowInfo.returned || 0);
  const pager = Number(windowInfo.total || 0) > 0 ? `<div class="work-query-pager"><span>显示 ${Number(windowInfo.offset || 0) + 1}–${Number(windowInfo.offset || 0) + Number(windowInfo.returned || 0)} / ${Number(windowInfo.total || 0)}</span><div><button type="button" data-work-query-offset="${previousOffset}" ${Number(windowInfo.offset || 0) === 0 ? "disabled" : ""}>上一页</button><button type="button" data-work-query-offset="${nextOffset}" ${windowInfo.has_more ? "" : "disabled"}>下一页</button></div></div>` : "";
  const tableMarkup = `${table}${pager}`;
  if (els.platformWorkTable._renderedMarkup !== tableMarkup) {
    const { scrollTop } = els.platformWorkTable;
    const focusedId = els.platformWorkTable.contains(document.activeElement) ? document.activeElement.dataset.platformTaskSelect : '';
    els.platformWorkTable.innerHTML = tableMarkup;
    els.platformWorkTable._renderedMarkup = tableMarkup;
    els.platformWorkTable.scrollTop = scrollTop;
    if (focusedId) [...els.platformWorkTable.querySelectorAll("[data-platform-task-select]")]
      .find(row => row.dataset.platformTaskSelect === focusedId)?.focus({ preventScroll: true });
  }
  els.platformWorkTable.querySelectorAll("[data-platform-task-select]:not([tabindex])").forEach((row) => wireSelectableRow(row, {
    selected: String(row.dataset.platformTaskSelect) === String(state.selectedPlatformTaskId)
  }));
  renderPlatformWorkInspector(selectedTask);
}

function workStateCounts(projection) {
  const workspaces = (projection.product_workspaces || []).filter(platformItemMatchesSelectedProject);
  return Object.fromEntries(TASK_STATES.map((taskState) => [
    taskState,
    workspaces.reduce((sum, workspace) => sum + Number(workspace.task_counts?.[taskState] || 0), 0)
  ]));
}

function renderWorkFilterControls() {
  const selectedProjectIds = new Set(productPageScope().projectIds);
  const members = (state.platform.members || []).filter((item) => selectedProjectIds.has(String(item.project_id)));
  const uniqueMembers = [...new Map(members.map((item) => [String(item.user_id), item])).values()];
  const memberOptions = uniqueMembers.map((item) => ({ value: item.user_id, label: memberName(item) }));
  const queryTags = state.workQuery.projection?.tags || [];
  const tags = (queryTags.length > 0 ? queryTags : state.platform.tags || []).filter((item) => selectedProjectIds.has(String(item.project_id)));
  setMultiSelectOptions(els.workCreatorFilter, memberOptions, state.platformWorkFilters.creator_ids);
  setMultiSelectOptions(els.workExecutorFilter, uniqueMembers.map((item) => ({ value: item.user_id, label: executorMemberName(item) })), state.platformWorkFilters.executor_ids);
  setMultiSelectOptions(els.workTagFilter, tags.map((item) => ({ value: item.id, label: `${item.project_name || "产品"} · ${parseWorkshopTag(item.name).displayName}` })), state.platformWorkFilters.tag_ids);
  setMultiSelectOptions(els.workPriorityFilter, [
    { value: "0", label: "最高" }, { value: "1", label: "高" }, { value: "2", label: "中" }, { value: "3", label: "低" }
  ], state.platformWorkFilters.priorities);
  els.workStartDateFilter.value = state.platformWorkFilters.start_time;
  els.workEndDateFilter.value = state.platformWorkFilters.end_time;
  renderWorkFilterSummaries();
}

function positionWorkFilterPopover(menu) {
  if (!menu?.open) return;
  window.requestAnimationFrame(() => {
    if (!menu.open) return;
    const trigger = menu.querySelector("summary");
    const popover = menu.querySelector(".work-filter-popover");
    if (!trigger || !popover) return;
    const viewportMargin = 12;
    const triggerGap = 5;
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const triggerRect = trigger.getBoundingClientRect();
    const popoverRect = popover.getBoundingClientRect();
    const width = Math.min(popoverRect.width, Math.max(0, viewportWidth - (viewportMargin * 2)));
    const maxLeft = Math.max(viewportMargin, viewportWidth - viewportMargin - width);
    const left = Math.min(maxLeft, Math.max(viewportMargin, triggerRect.right - width));
    const preferredHeight = Math.min(popover.scrollHeight, 520);
    const availableBelow = Math.max(0, viewportHeight - triggerRect.bottom - triggerGap - viewportMargin);
    const availableAbove = Math.max(0, triggerRect.top - triggerGap - viewportMargin);
    const placeAbove = availableBelow < Math.min(preferredHeight, 260) && availableAbove > availableBelow;
    const availableHeight = Math.max(80, placeAbove ? availableAbove : availableBelow);
    const renderedHeight = Math.min(preferredHeight, availableHeight);
    const top = placeAbove
      ? Math.max(viewportMargin, triggerRect.top - triggerGap - renderedHeight)
      : Math.min(viewportHeight - viewportMargin - renderedHeight, triggerRect.bottom + triggerGap);
    popover.style.setProperty("--work-filter-popover-left", `${left}px`);
    popover.style.setProperty("--work-filter-popover-top", `${Math.max(viewportMargin, top)}px`);
    popover.style.setProperty("--work-filter-popover-max-height", `${availableHeight}px`);
  });
}

function setMultiSelectOptions(element, options, selectedValues) {
  const selected = new Set((selectedValues || []).map(String));
  element.innerHTML = options.length
    ? options.map((option) => `<label class="work-filter-option"><input type="checkbox" value="${escapeHtml(option.value)}" ${selected.has(String(option.value)) ? "checked" : ""}><span>${escapeHtml(option.label)}</span></label>`).join("")
    : `<span class="work-filter-empty">当前范围没有可选项</span>`;
}

function renderWorkFilterSummaries() {
  const selectedCount = [els.workCreatorFilter, els.workExecutorFilter, els.workTagFilter, els.workPriorityFilter]
    .reduce((total, element) => total + element.querySelectorAll('input[type="checkbox"]:checked').length, 0);
  const dateCount = Number(Boolean(els.workStartDateFilter.value)) + Number(Boolean(els.workEndDateFilter.value));
  const total = selectedCount + dateCount;
  els.workFilterSummary.textContent = total ? `${total} 项` : "全部";
}

function workInspectorRuntimeContext(taskId) {
  const activeExecutions = (state.snapshot.active_executions || []).filter((execution) => String(execution.task_id) === String(taskId));
  const completion = (state.snapshot.recent_completions || []).find((item) => String(item.task_id) === String(taskId)) || null;
  return { activeExecutions, completion };
}

function workInspectorRuntimeSummary(taskId) {
  const { activeExecutions, completion } = workInspectorRuntimeContext(taskId);
  if (activeExecutions.length > 1) return `${activeExecutions.length} 个活动 Runtime · 需要恢复`;
  if (activeExecutions.length === 1) {
    const execution = activeExecutions[0];
    const runtimeRef = execution.run_id || execution.case_id || execution.execution_id;
    return runtimeRef
      ? `${runtimeRef} · ${automationPhaseLabel(execution.phase)}`
      : `正在启动 · ${automationPhaseLabel(execution.phase)}`;
  }
  return completion?.run_id ? `${completion.run_id} · 已完成` : "未关联";
}

function workInspectorRuntimeNavigation(task, automationTask, workspace) {
  const { activeExecutions } = workInspectorRuntimeContext(task.id);
  const workspaceValid = Boolean(automationTask?.local_project_path || workspace?.local_project_path);
  return activeExecutions.length === 1 && workspaceValid
    ? { destination: "runtime", execution: activeExecutions[0] }
    : { destination: "recovery", execution: null };
}

async function openWorkTaskChat(task, initialDraft = "", { existingOnly = false, direct = false, isCurrent = () => true } = {}) {
  const matchesProject = item => String(item.id) === String(task.project_id);
  const workspace = state.platform.product_workspaces.find(matchesProject)
    || (direct && state.platform.projects.find(matchesProject));
  if (!workspace?.local_project_id) throw new Error("请先为该待办所属项目绑定本地工作区，再打开 Chat。");
  await chatStateCoordinator.flushDraft();
  if (!isCurrent()) return;
  const result = await api.chatNativeOpen({ project_id: workspace.local_project_id, task_id: String(task.id),
    ...(existingOnly ? { existing_only: true, remote_project_id: String(task.project_id) } : {}) });
  if (!isCurrent()) return;
  if (direct) await chatScopeController.selectDirectSession(result.session_id, isCurrent);
  else await globalThis.arcorbitChatFiles.chats.openSession(result.session_id);
  if (!isCurrent()) return;
  if(initialDraft) {const prior=chatState().draft;chatStateCoordinator.setDraft(prior ? `${prior}\n\n${initialDraft}` : initialDraft);await chatStateCoordinator.flushDraft();}
  if (direct) globalThis.arcorbitChatFiles?.showChat({ followOwner: true });
  else if (existingOnly) globalThis.arcorbitChatFiles?.showChat();
  chatTaskPanelMode = 'detail';
  showPage('chat');
  if (!direct) setChatSessionsOpen(true);
}

function setChatTaskPanel(mode) {
  if (isProductWorkspacePage(state.page)) {
    if (mode === 'product') productWorkspace.restoreDetail();
    else {
      productWorkspace.suspendDetail();
      productWorkspace.showTools();
    }
  }
  chatTaskPanelMode = mode === "sessions" ? "detail" : mode;
  if (state.page === "chat") document.dispatchEvent(new document.defaultView.Event("chat-details-open"));
  renderChatTaskPanel();
  globalThis.arcorbitChatFiles?.sync();
}

function chatTaskOwner() {
  const session = selectedChatSession();
  return session?.task_id ? JSON.stringify([session.id, session.project_id, session.remote_project_id, session.task_id]) : '';
}

async function refreshChatTaskDetail() {
  const owner = chatTaskOwner();
  if (!owner || !isWorkspaceVisible() || chatState().owner.project_id !== toolProjectId()) return;
  if (owner === chatTaskDetailOwner && chatTaskDetailStatus === 'loading') return;
  chatTaskDetailOwner = owner;
  chatTaskDetailStatus = 'loading';
  chatTaskDetailError = '';
  renderChatTaskPanel();
  try {
    await refreshSnapshot({ quiet: true, afterMutation: true });
    if (owner !== chatTaskOwner() || owner !== chatTaskDetailOwner) return;
    chatTaskDetailStatus = 'ready';
  } catch (error) {
    if (owner !== chatTaskOwner() || owner !== chatTaskDetailOwner) return;
    chatTaskDetailStatus = 'error';
    chatTaskDetailError = error.message;
  }
  renderChatTaskPanel();
}

function renderChatTaskPanel() {
  const host = document.getElementById('chatTaskInspector');
  const detail = chatTaskPanelMode === 'detail', files = chatTaskPanelMode === 'files', git = chatTaskPanelMode === 'git';
  conversationOverview.render();
  const panel = document.getElementById('chatDetailsPanel');
  panel.classList.toggle('is-scoped',Boolean(sidebarWorkspace()));
  const linked = state.page === 'chat' || Boolean(toolProjectId() && toolProjectId() === chatState().owner.project_id && globalThis.arcorbitChatFiles?.chats.current());
  workspacePanels({product:isProductWorkspacePage(state.page), mode:chatTaskPanelMode,
    bound:Boolean(toolProjectId()),canCreate:toolProjects().some(p => p.id === toolProjectId()),
    linked,recent:Boolean(recentConversation()),title:linked ? selectedChatSession()?.title || '新对话' : ''});
  panel.classList.toggle('is-task-detail', detail);
  panel.classList.toggle('is-files', files);
  panel.classList.toggle('is-git', git);
  chatGitSurface.render();
  for(const [name,active] of [['Files',files],['Git',git]]){
    document.getElementById('chatSidebar'+name).setAttribute('aria-pressed', String(active));
  }
  els.chatSessionList.hidden = false;
  els.newChatButton.hidden = false;
  host.hidden = conversationOverview.active()?.kind !== "task";
  const owner = chatTaskOwner();
  if (owner !== chatTaskDetailOwner) {
    chatTaskDetailOwner = owner;
    chatTaskDetailStatus = 'idle';
    updateTaskInspector(host, '', '<div class="empty-state">正在读取待办详情…</div>');
    if (owner && linked) void refreshChatTaskDetail();
  }
  if (!linked || (!detail && host.hidden)) return;
  if (owner && chatTaskDetailStatus === 'idle') void refreshChatTaskDetail();
  const session = selectedChatSession();
  if (!owner) {
    updateTaskInspector(host, '', '<div class="empty-state">当前会话尚未关联待办。</div>');
    return;
  }
  if (chatTaskDetailStatus === 'idle' || chatTaskDetailStatus === 'loading') return;
  const task = state.platform.tasks.find(item => String(item.id) === String(session.task_id) && String(item.project_id) === String(session.remote_project_id));
  const errors = (state.platform.errors || []).filter(item => !item.project_id || String(item.project_id) === String(session.remote_project_id));
  const error = chatTaskDetailError || errors.map(item => item.message).filter(Boolean).join('；');
  if (error || !task) {
    updateTaskInspector(host, '', `<div class="empty-state" role="status">${escapeHtml(error || '待办不存在或已无权访问。')}<button type="button" class="secondary-button" data-chat-task-retry>重试读取</button></div>`);
    host.querySelector('[data-chat-task-retry]').onclick = () => void refreshChatTaskDetail();
    return;
  }
  renderTaskDetail(task, host);
  chatWorkSurface?.paintSidebars();
}

function refreshTaskInspectors(taskId) {
  if (state.page === 'work' && String(state.selectedPlatformTaskId) === String(taskId)) {
    const task = (state.workQuery.projection?.tasks || state.platform.tasks).find(item => String(item.id) === String(taskId));
    renderPlatformWorkInspector(task);
  }
  if (isWorkspaceVisible() && String(selectedChatSession()?.task_id) === String(taskId)) renderChatTaskPanel();
}

function openProductWorkDetail(taskId) {
  const id = String(taskId);
  productWorkspace.openDetails('work', '待办详情', () =>
    [...els.platformWorkTable.querySelectorAll('[data-platform-task-select]')].find(row => row.dataset.platformTaskSelect === id)
  );
  renderPlatformWorkInspector(findPlatformTask(id));
}

function renderPlatformWorkInspector(task) {
  if (productWorkspace.isDetailOpen('work')) renderTaskDetail(task, els.platformWorkInspector);
}

function renderTaskDetail(task, host) {
  if (!task) {
    updateTaskInspector(host, "", `<div class="empty-state">选择待办查看详情与允许操作。</div>`);
    return;
  }
  const workspace = state.platform.product_workspaces.find((item) => String(item.id) === String(task.project_id));
  const automationTask = state.snapshot.tasks.find((item) => String(item.id) === String(task.id)) || null;
  const feedbackItems = automationTask?.acceptance_feedback_items || [];
  const canManage = canManagePlatformTask(task);
  const eligibilityGuidance = deriveWorkEligibilityGuidance({
    task,
    workspace,
    automationTask,
    currentUserId: projectCurrentUserExecutorId(task.project_id),
    canManageTask: canManage,
    errors: state.platform.errors
  });
  const inspectorActions = workInspectorActions(task, automationTask, workspace, canManage);
  const replacement = (state.platform.task_replacements || []).find((item) => (
    String(item.source_task_id) === String(task.id) || String(item.target_task_id) === String(task.id)
  ));
  const replacementRecovery = replacement
    ? `<div class="feedback-link-recovery task-replacement-recovery"><span><strong>目标待办 ${escapeHtml(replacement.target_task_id)} 已创建，源待办 ${escapeHtml(replacement.source_task_id)} 尚未删除</strong><small>${escapeHtml(replacement.error || "可以安全重试删除源待办，或明确保留两条待办。重试不会再次创建目标待办。")}</small></span><span class="task-replacement-recovery-actions"><button class="primary-button" data-task-replacement-retry="${escapeHtml(replacement.id)}" type="button">重试删除源待办</button><button class="secondary-button" data-task-replacement-keep="${escapeHtml(replacement.id)}" type="button">保留两者</button></span></div>`
    : "";
  const acceptanceFeedback = automationTask?.state === "completed" ? `<section class="acceptance-feedback-panel"><div class="section-title-row"><div><h3>验收问题与进展</h3><p>${feedbackItems.length} 项验收问题</p></div></div><div class="acceptance-feedback-list">${feedbackItems.length ? feedbackItems.map((item) => `<button class="acceptance-feedback-item" data-work-task-feedback="${escapeHtml(item.feedback_id)}" type="button"><span><strong>${escapeHtml(item.original_feedback)}</strong><small>${escapeHtml(item.feedback_id)} · ${escapeHtml(item.progress)}</small></span><span class="status-pill ${feedbackTone(item.status)}">${escapeHtml(item.status)}</span></button>`).join("") : `<div class="empty-state compact">尚未发现验收问题。</div>`}</div><label class="acceptance-feedback-composer"><span>提出验收问题</span><textarea id="workAcceptanceFeedbackInput" rows="3" placeholder="描述验收中发现的问题…"></textarea><small>待办保持已完成；问题进入 Automation 独立队列并复用同一 Agent 对话。</small><button id="submitWorkAcceptanceFeedbackButton" class="primary-button" type="button">提出验收问题</button></label></section>` : automationTask?.state === "accepted" ? `<section class="acceptance-feedback-panel acceptance-clear"><div class="section-title-row"><div><h3>验收通过</h3><p>当前没有待处理的验收问题</p></div></div><div class="empty-state compact">该待办已验收，不再接受新的验收问题。</div></section>` : "";
  const inChat=host===els.chatTaskInspector;
  const inspectorHtml = `<section class="work-inspector-section work-inspector-identity"><div class="work-inspector-identity-row"><div class="work-inspector-identity-copy"><h2>待办 ${escapeHtml(task.id)}</h2><p class="work-inspector-identity-product">${escapeHtml(task.project_name || projectName(task.project_id))}</p></div><span class="status-pill ${escapeHtml(task.state)}">${escapeHtml(STATE_LABELS[task.state] || task.state)}</span></div>${replacementRecovery}${renderInlineGuidance(eligibilityGuidance)}${inspectorActions.length ? `<div class="task-actions platform-work-state-actions">${inspectorActions.map((action) => `<button class="${action.primary ? "primary-button" : "secondary-button"}" data-work-task-action="${action.id}" type="button">${action.label}</button>`).join("")}</div>` : ""}</section><section class="work-inspector-section work-inspector-content"><div class="work-inspector-section-heading"><h3>内容</h3></div><article class="task-markdown-detail">${renderRestrictedMarkdown(task.content)}</article>${inChat?'<div data-chat-brief-history hidden></div>':''}</section><section class="work-inspector-section work-inspector-properties"><div class="work-inspector-section-heading"><h3>属性</h3></div><div class="work-inspector-facts">${factRows([
    ["待办标识", task.id],
    ["创建人", taskCreatorName(task)],
    ["执行人", taskExecutorName(task)],
    ["优先级", formatPriority(task.priority)],
    ["标签", taskTagNames(task), { wide: true }],
    ["父待办", task.father_id || "无"],
    ["创建时间", formatDateTime(task.created_at)],
    ["更新时间", formatDateTime(task.updated_at)],
    ["完成时间", task.completion_at ? formatDateTime(task.completion_at) : "未完成"],
    ["本地工作区", automationTask?.local_project_path || workspace?.local_path || "未绑定", { wide: true }],
    ["自动执行资格", automationTask ? (automationTask.eligible ? `队列第 ${automationTask.queue_position} 项` : automationTask.eligibility_reason || "不适用于当前状态") : "不在当前用户 Automation 范围", { wide: true }],
    ["关联 Runtime", workInspectorRuntimeSummary(task.id), { wide: true }]
  ])}</div></section><section class="work-inspector-section work-inspector-collaboration"><div class="work-inspector-section-heading"><h3>协作</h3></div><div class="task-actions platform-work-management"><button class="secondary-button" data-work-inspector-chat="${escapeHtml(task.id)}" type="button">打开 Chat</button><button class="secondary-button" data-work-inspector-copy-reference="${escapeHtml(task.id)}" type="button">复制任务引用</button>${canManage ? `<button class="secondary-button" data-work-inspector-edit="${escapeHtml(task.id)}" type="button">编辑</button><button class="secondary-button" data-work-inspector-subtask="${escapeHtml(task.id)}" type="button">创建子待办</button><button class="secondary-button" data-work-inspector-reparent="${escapeHtml(task.id)}" type="button">调整父待办</button>` : ""}<button class="secondary-button" data-work-inspector-attachment="${escapeHtml(task.id)}" type="button">管理附件</button>${canManage ? `<button class="secondary-button danger-action" data-work-inspector-delete="${escapeHtml(task.id)}" type="button">删除</button>` : ""}</div>${taskAttachmentPanel(task)}</section>${acceptanceFeedback}`;
  const hasUpdates = updateTaskInspector(host, String(task.id), inspectorHtml +
    (inChat ? '' : '<section class="task-consultation-links" data-task-consultations hidden></section>'));
  if(!inChat)consultationSurface?.mountTaskLinks(host.querySelector('[data-task-consultations]'), task);
  if (!hasUpdates) {
    if (!state.platformTaskAttachments[String(task.id)]) loadTaskAttachments(task.id);
    else loadMissingTaskAttachmentPreviews(task);
    return;
  }
  host.querySelector("[data-work-inspector-chat]")?.addEventListener("click", () => runAction(() => openWorkTaskChat(task)));
  host.querySelector("[data-work-inspector-copy-reference]")?.addEventListener("click", () => runAction(() => copyWorkTaskReference(task)));
  host.querySelector("[data-guidance-action]")?.addEventListener("click", () => runAction(() => performGuidanceAction(eligibilityGuidance, { task, workspace })));
  host.querySelectorAll("[data-task-markdown-external-link]").forEach((button) => button.addEventListener("click", () => runAction(() => api.openWorkExternalLink(button.dataset.taskMarkdownExternalLink))));
  host.querySelector("[data-work-inspector-edit]")?.addEventListener("click", () => runAction(() => editTask(task.id)));
  host.querySelector("[data-work-inspector-subtask]")?.addEventListener("click", () => runAction(() => createSubtask(task.id)));
  host.querySelector("[data-work-inspector-reparent]")?.addEventListener("click", () => runAction(() => reparentTask(task.id)));
  host.querySelector("[data-work-inspector-attachment]")?.addEventListener("click", () => runAction(() => manageTaskAttachments(task.id)));
  host.querySelector("[data-task-attachment-retry]")?.addEventListener("click", () => loadTaskAttachments(task.id));
  host.querySelector("[data-work-inspector-delete]")?.addEventListener("click", () => runAction(() => deleteTask(task.id)));
  host.querySelector("[data-task-replacement-retry]")?.addEventListener("click", (event) => runAction(() => retryTaskProjectReplacement(event.currentTarget.dataset.taskReplacementRetry)));
  host.querySelector("[data-task-replacement-keep]")?.addEventListener("click", (event) => runAction(() => keepTaskProjectReplacement(event.currentTarget.dataset.taskReplacementKeep)));
  host.querySelectorAll("[data-work-task-action]").forEach((button) => button.addEventListener("click", () => runAction(() => executeWorkTaskAction(task, automationTask, workspace, button.dataset.workTaskAction))));
  host.querySelector("[data-task-comment-submit]")?.addEventListener("click", () => runAction(() => createTaskComment(task.id, host)));
  host.querySelector("[data-task-comment-add-link]")?.addEventListener("click", () => runAction(() => addTaskCommentLink(task.id, host)));
  host.querySelector("[data-task-comment-add-image]")?.addEventListener("click", () => runAction(() => pickTaskCommentResource(task, "image")));
  host.querySelector("[data-task-comment-add-file]")?.addEventListener("click", () => runAction(() => pickTaskCommentResource(task, "file")));
  host.querySelectorAll("[data-task-comment-resource-remove]").forEach((button) => button.addEventListener("click", () => removeTaskCommentResource(task.id, button.dataset.taskCommentResourceRemove)));
  host.querySelectorAll("[data-task-attachment-image]").forEach((button) => button.addEventListener("click", () => runAction(() => api.openImageViewer(taskAttachmentResourceInput(button)))));
  host.querySelectorAll("[data-task-attachment-image-retry]").forEach((button) => button.addEventListener("click", () => queueTaskAttachmentPreview(taskAttachmentResourceInput(button), { force: true })));
  host.querySelectorAll("[data-task-attachment-file]").forEach((button) => button.addEventListener("click", () => runAction(() => api.openWorkTaskAttachment(taskAttachmentResourceInput(button)))));
  host.querySelectorAll("[data-work-task-feedback]").forEach((button) => button.addEventListener("click", () => {
    const item = feedbackItems.find((entry) => entry.feedback_id === button.dataset.workTaskFeedback);
    if (item) openWorkbench("review", item.current_run_id || item.source_run_id, { task: automationTask, feedbackId: item.feedback_id });
  }));
  host.querySelector("#submitWorkAcceptanceFeedbackButton")?.addEventListener("click", () => runAction(async () => {
    const input = host.querySelector("#workAcceptanceFeedbackInput");
    const message = input.value.trim();
    if (!message) throw new Error("请先描述验收问题。");
    const key = globalThis.crypto?.randomUUID?.() || `${task.id}-${Date.now()}`;
    await api.submitAcceptanceFeedback({ taskId: task.id, message, idempotencyKey: key });
    input.value = "";
    await refreshSnapshot();
  }));
  if (!state.platformTaskAttachments[String(task.id)]) loadTaskAttachments(task.id);
  else loadMissingTaskAttachmentPreviews(task);
}

function renderInlineGuidance(guidance) {
  const button = guidance.action_id
    ? `<button class="${guidance.tone === "info" ? "secondary-button" : "primary-button"}" data-guidance-action="${escapeHtml(guidance.action_id)}" type="button">${escapeHtml(guidance.action_label)}</button>`
    : "";
  return `<section class="inline-guidance ${guidance.tone === "info" ? "is-ready" : ""}"><strong>${escapeHtml(guidance.title)}</strong><p>${escapeHtml(guidance.reason)}</p>${guidance.responsibility === "project_admin" ? `<small>责任角色：Project owner / admin。不会展示必然失败的修改按钮。</small>` : ""}${button}</section>`;
}

function updateTaskInspector(host, taskId, html) {
  const identity = taskAttachmentIdentityKey(state);
  const platformWorkInspectorRender = taskInspectorRenders.get(host) || { taskId: "", html: "", identity, drafts: new Map() };
  const sameAccount = platformWorkInspectorRender.identity === identity;
  const drafts = sameAccount ? platformWorkInspectorRender.drafts : new Map();
  const sameTask = sameAccount && platformWorkInspectorRender.taskId === taskId;
  if (sameTask && platformWorkInspectorRender.html === html) return false;
  const editors = ["[data-task-comment-input]", "#workAcceptanceFeedbackInput"];
  // Loading the timeline temporarily removes its editor even for the same task.
  if (sameAccount && platformWorkInspectorRender.taskId) {
    const previous = drafts.get(platformWorkInspectorRender.taskId);
    drafts.set(platformWorkInspectorRender.taskId, {
      scrollTop: host.scrollTop,
      text: editors.map((selector,index) => host.querySelector(selector)?.value ?? previous?.text[index])
    });
  }
  const preservedEditors = sameTask
    ? editors
      .map((selector) => [selector, host.querySelector(selector)])
      .filter(([, editor]) => editor)
    : [];
  const template = document.createElement("template");
  template.innerHTML = html;
  for (const [selector, editor] of preservedEditors) {
    template.content.querySelector(selector)?.replaceWith(editor);
  }
  const saved = drafts.get(taskId);
  if (saved) editors.forEach((selector, index) => {
    const editor = template.content.querySelector(selector);
    if (editor && !preservedEditors.some(([,node])=>node===editor) && typeof saved.text[index] === 'string') editor.value = saved.text[index];
  });
  const scrollTop = sameTask ? host.scrollTop : saved?.scrollTop || 0;
  const focused = host.contains(document.activeElement) ? document.activeElement : null;
  host.replaceChildren(template.content);
  host.scrollTop = scrollTop;
  if (focused?.isConnected) focused.focus({ preventScroll: true });
  taskInspectorRenders.set(host, { taskId, html, identity, drafts });
  return true;
}

function taskCreatorName(task) {
  if (task.creator?.username || task.creator?.name) return task.creator.username || task.creator.name;
  if (task.creator_name) return task.creator_name;
  const member = (state.platform.members || []).find((item) => String(item.project_id) === String(task.project_id) && String(item.user_id) === String(task.creator_id));
  return member?.username || member?.name || task.creator_id || "未知";
}

function taskTagNames(task) {
  const values = Array.isArray(task.tags) ? task.tags : String(task.tags || "").split(",");
  const projectTags = (state.platform.tags || []).filter((item) => String(item.project_id) === String(task.project_id));
  const names = values.map((value) => String(value).trim()).filter(Boolean).map((value) => {
    const tag = projectTags.find((item) => String(item.id) === value);
    return parseWorkshopTag(tag?.name || value).displayName;
  });
  return names.length ? names.join("、") : "无";
}

async function copyWorkTaskReference(task) {
  await navigator.clipboard.writeText(workTaskReference(task));
  showToast("任务引用已复制，可恢复同一产品和待办上下文。");
}

async function openWorkTaskReference(suppliedReference) {
  const reference = suppliedReference ?? window.prompt("粘贴 ArcOrbit 任务引用");
  if (reference === null) return;
  const platform = await api.platformSnapshot({
    sections: ["tasks"],
    task_filters: { tree: false, states: TASK_STATES }
  });
  const target = resolveWorkTaskReference(reference, platform);
  const createdDate = dateInputValue(target.created_at);
  const previous = {
    page: state.page,
    selectedProjectId: state.selectedProjectId,
    selectedState: state.selectedState,
    selectedPlatformTaskId: state.selectedPlatformTaskId,
    platformWorkFilter: state.platformWorkFilter,
    platformWorkFilters: state.platformWorkFilters
  };
  try {
    markPlatformTaskSelectionIntent();
    Object.assign(state, workTaskReferenceSelection(target));
    state.platformWorkFilter = "";
    state.platformWorkFilters = {
      ...defaultWorkFilters(),
      ...(createdDate ? { start_time: createdDate, end_time: createdDate } : {})
    };
    await refreshSnapshot();
    const restored = state.platform.tasks.some((task) => String(task.project_id) === target.project_id && String(task.id) === target.task_id);
    if (!restored) throw new Error("引用待办已不可见，请刷新后重试。");
    openProductWorkDetail(target.task_id);
    showToast(`已恢复 ${projectName(target.project_id)} 的待办 ${target.task_id}。`);
  } catch (error) {
    Object.assign(state, previous);
    await refreshSnapshot({ quiet: true }).catch(() => render());
    throw error;
  }
}

function taskAttachmentPanel(task) {
  const record = state.platformTaskAttachments[String(task.id)];
  if (!record || record.status === "loading") return `<section class="task-comment-panel"><h3>评论与附件</h3><div class="empty-state compact">正在载入时间线…</div></section>`;
  if (record.status === "error") return `<section class="task-comment-panel"><h3>评论与附件</h3><div class="platform-error"><span>${escapeHtml(record.error)}</span></div><button class="secondary-button" data-task-attachment-retry="${escapeHtml(task.id)}" type="button">重试</button></section>`;
  const items = [...record.items].sort((left, right) => String(left.created_at).localeCompare(String(right.created_at)));
  const pending = state.pendingTaskCommentResources[String(task.id)] || [];
  return `<section class="task-comment-panel"><div class="section-title-row"><div><h3>评论与附件</h3><p>${items.length} 条 TaskAttachment 记录</p></div></div><div class="task-comment-timeline">${items.length ? items.map((item) => taskAttachmentItem(task, item)).join("") : `<div class="empty-state compact">还没有评论或附件。</div>`}</div><label class="task-comment-composer"><span>新增评论</span><textarea data-task-comment-input rows="3" placeholder="记录进展、问题或协作说明；链接、图片和文件会保留其类型…"></textarea>${pending.length ? `<div class="task-comment-pending-resources">${pending.map((resource, index) => `<span>${resource.kind === "image" ? "图片" : "文件"} · ${escapeHtml(resource.file_name || taskAttachmentFileName(resource.object_key))}<button type="button" data-task-comment-resource-remove="${index}" aria-label="移除资源">×</button></span>`).join("")}</div>` : ""}<div class="task-comment-composer-actions"><span><button class="secondary-button" data-task-comment-add-link type="button">添加链接</button><button class="secondary-button" data-task-comment-add-image type="button">添加图片</button><button class="secondary-button" data-task-comment-add-file type="button">添加文件</button></span><button class="primary-button" data-task-comment-submit type="button">发表评论</button></div></label></section>`;
}

function taskAttachmentItem(task, item) {
  let parsed;
  try {
    parsed = parseTaskAttachmentContent(item);
  } catch {
    return `<article class="task-comment-item text"><header><strong>无法解析的记录</strong><time>${escapeHtml(formatTime(item.created_at || item.updated_at))}</time></header><p>${escapeHtml(item.content)}</p></article>`;
  }
  const resourceInput = (key) => `data-task-id="${escapeHtml(task.id)}" data-attachment-id="${escapeHtml(item.id)}" data-object-key="${escapeHtml(key)}"`;
  const images = parsed.images.map((key) => {
    const preview = state.platformTaskAttachmentPreviews[taskAttachmentPreviewKey(task.id, item.id, key)];
    if (preview?.status === "loaded") return `<button class="task-comment-image is-loaded" type="button" data-task-attachment-image ${resourceInput(key)} title="在独立窗口中浏览"><img src="${escapeHtml(preview.data_url)}" alt="${escapeHtml(taskAttachmentFileName(key))}"></button>`;
    if (preview?.status === "error") return `<button class="task-comment-image is-error" type="button" data-task-attachment-image-retry ${resourceInput(key)}>加载失败 · 重试<br><small>${escapeHtml(preview.error)}</small></button>`;
    return `<div class="task-comment-image is-loading" role="status">正在加载图片 · ${escapeHtml(taskAttachmentFileName(key))}</div>`;
  }).join("");
  const files = parsed.files.map((key) => `<button class="task-comment-file" type="button" data-task-attachment-file ${resourceInput(key)}>下载文件 · ${escapeHtml(taskAttachmentFileName(key))}</button>`).join("");
  const body = parsed.text ? `<div class="task-comment-body task-markdown">${renderRestrictedMarkdown(taskCommentTextToMarkdown(parsed.text))}</div>` : "";
  const url = parsed.external_url ? `<button class="task-markdown-link task-comment-url" type="button" data-task-markdown-external-link="${escapeHtml(parsed.external_url)}">${escapeHtml(parsed.external_url)}</button>` : "";
  return `<article class="task-comment-item ${escapeHtml(parsed.type)}"><header><strong>${escapeHtml(taskAttachmentCreatorName(task, item))} · ${parsed.type === "text" ? "评论" : parsed.type === "url" ? "链接" : "文件"}</strong><time>${escapeHtml(formatTime(item.created_at || item.updated_at))}</time></header>${images ? `<div class="task-comment-images">${images}</div>` : ""}${body}${url}${files ? `<div class="task-comment-files">${files}</div>` : ""}</article>`;
}

function taskAttachmentCreatorName(task, item) {
  const member = (state.platform.members || []).find((entry) => String(entry.project_id) === String(task.project_id) && String(entry.user_id) === String(item.creator_id));
  return member?.username || member?.name || (isCurrentProjectUser(item.creator_id, projectCurrentUserExecutorId(task.project_id)) ? "我" : `成员 ${item.creator_id || "未知"}`);
}

async function loadTaskAttachments(taskId) {
  const key = String(taskId);
  const request = captureTaskAttachmentRequest(state);
  state.platformTaskAttachments[key] = { status: "loading", items: [], error: "" };
  try {
    const items = await api.executePlatformAction("task.attachments.list", { task_id: taskId });
    if (!isTaskAttachmentRequestCurrent(state, request)) return;
    state.platformTaskAttachments[key] = { status: "loaded", items: items || [], error: "" };
  } catch (error) {
    if (!isTaskAttachmentRequestCurrent(state, request)) return;
    state.platformTaskAttachments[key] = { status: "error", items: [], error: error?.message || String(error) };
  }
  refreshTaskInspectors(key);
}

async function createTaskComment(taskId, host = els.platformWorkInspector) {
  const request = captureTaskAttachmentRequest(state, { identityOnly: true });
  const input = host.querySelector("[data-task-comment-input]");
  const pending = state.pendingTaskCommentResources[String(taskId)] || [];
  const content = buildTaskCommentContent({
    text: String(input?.value || ""),
    images: pending.filter((item) => item.kind === "image").map((item) => item.object_key),
    files: pending.filter((item) => item.kind === "file").map((item) => item.object_key)
  });
  await executeManagedAction("task.attachment.create", { task_id: taskId, type: "text", content }, "评论已发表", { refresh: false });
  if (!isTaskAttachmentRequestCurrent(state, request)) return;
  if (input) input.value = "";
  delete state.pendingTaskCommentResources[String(taskId)];
  delete state.platformTaskAttachments[String(taskId)];
  await loadTaskAttachments(taskId);
}

async function addTaskCommentLink(taskId, host = els.platformWorkInspector) {
  const input = host.querySelector("[data-task-comment-input]");
  const value = window.prompt("输入要添加的 http、https 或 mailto 链接：", "https://");
  if (value === null) return;
  const url = normalizeTaskAttachmentUrl(value);
  const label = window.prompt("链接显示名称（可留空）：", "")?.trim() || url;
  input.value = `${input.value.trim()}${input.value.trim() ? " " : ""}[link](${url}|${label.replace(/[|)]/g, "")})`;
  input.focus();
}

async function pickTaskCommentResource(task, kind) {
  const request = captureTaskAttachmentRequest(state, { identityOnly: true });
  const resource = await api.pickWorkTaskAttachment({ project_id: task.project_id, task_id: task.id, kind });
  if (!resource || !isTaskAttachmentRequestCurrent(state, request)) return;
  const key = String(task.id);
  state.pendingTaskCommentResources[key] = [...(state.pendingTaskCommentResources[key] || []), resource];
  refreshTaskInspectors(task.id);
}

function removeTaskCommentResource(taskId, index) {
  const key = String(taskId);
  state.pendingTaskCommentResources[key] = (state.pendingTaskCommentResources[key] || []).filter((_item, itemIndex) => itemIndex !== Number(index));
  refreshTaskInspectors(taskId);
}

function loadMissingTaskAttachmentPreviews(task) {
  const record = state.platformTaskAttachments[String(task.id)];
  if (record?.status !== "loaded") return;
  for (const item of record.items || []) {
    let parsed;
    try { parsed = parseTaskAttachmentContent(item); } catch { continue; }
    for (const objectKey of parsed.images) {
      queueTaskAttachmentPreview({ task_id: task.id, attachment_id: item.id, object_key: objectKey });
    }
  }
}

function queueTaskAttachmentPreview(input, { force = false } = {}) {
  const key = taskAttachmentPreviewKey(input.task_id, input.attachment_id, input.object_key);
  const existing = state.platformTaskAttachmentPreviews[key];
  if (!force && ["loading", "loaded"].includes(existing?.status)) return;
  state.platformTaskAttachmentPreviews[key] = { status: "loading", data_url: "", error: "" };
  taskAttachmentPreviewQueue.push({ input, key, request: captureTaskAttachmentRequest(state) });
  refreshTaskInspectors(input.task_id);
  pumpTaskAttachmentPreviewQueue();
}

function pumpTaskAttachmentPreviewQueue() {
  while (activeTaskAttachmentPreviews < TASK_ATTACHMENT_PREVIEW_CONCURRENCY && taskAttachmentPreviewQueue.length > 0) {
    const job = taskAttachmentPreviewQueue.shift();
    activeTaskAttachmentPreviews += 1;
    api.previewWorkTaskAttachment(job.input).then((result) => {
      if (!isTaskAttachmentRequestCurrent(state, job.request)) return;
      state.platformTaskAttachmentPreviews[job.key] = { status: "loaded", data_url: result.data_url, error: "" };
    }).catch((error) => {
      if (!isTaskAttachmentRequestCurrent(state, job.request)) return;
      state.platformTaskAttachmentPreviews[job.key] = { status: "error", data_url: "", error: error?.message || "评论图片不可用。" };
    }).finally(() => {
      activeTaskAttachmentPreviews -= 1;
      if (isTaskAttachmentRequestCurrent(state, job.request)) {
        refreshTaskInspectors(job.input.task_id);
      }
      pumpTaskAttachmentPreviewQueue();
    });
  }
}

function taskAttachmentResourceInput(button) {
  return { source: "work-task", task_id: button.dataset.taskId, attachment_id: button.dataset.attachmentId, object_key: button.dataset.objectKey };
}

function taskAttachmentPreviewKey(taskId, attachmentId, objectKey) {
  return `${taskId}:${attachmentId}:${objectKey}`;
}

function openProductFeedbackDetail(id) {
  state.selectedFeedbackId = String(id);
  productWorkspace.openDetails('feedback', '反馈详情', () =>
    [...els.ordinaryFeedbackTable.querySelectorAll('[data-feedback-select]')].find(row => row.dataset.feedbackSelect === String(id))
  );
  renderPlatformFeedback();
}

function renderPlatformFeedback() {
  els.feedbackSearchInput.value = state.feedbackFilter;
  els.feedbackStateFilter.value = state.feedbackState;
  els.feedbackSortSelect.value = state.feedbackSort;
  const scoped = (state.platform.feedback_v1 || []).filter(platformItemMatchesSelectedProject);
  const filtered = scoped.filter((item) => {
    const haystack = [item.short_id, item.title, item.content, item.custom_user_id, item.user_phone, item.user_email, item.project_name].join(" ").toLowerCase();
    return (!state.feedbackFilter || haystack.includes(state.feedbackFilter))
      && (state.feedbackState === "all" || feedbackProcessingState(item) === state.feedbackState);
  });
  const ordinary = [...filtered].sort(compareFeedbackItems);
  if (!ordinary.some((item) => String(item.id) === String(state.selectedFeedbackId))) state.selectedFeedbackId = String(ordinary[0]?.id || "");
  const selected = ordinary.find((item) => String(item.id) === String(state.selectedFeedbackId)) || null;
  const managementUnread = (state.platform.product_workspaces || []).filter(platformItemMatchesSelectedProject).reduce((total, workspace) => total + Number(workspace.feedback_management?.unread_count || 0), 0);
  els.feedbackListSummary.textContent = `${filtered.length === scoped.length ? `${scoped.length} 条` : `${filtered.length} / ${scoped.length} 条`}${managementUnread ? ` · ${managementUnread} 未读` : ""}`;
  const listMarkup = ordinary.length ? ordinary.map((item) => {
    const processingState = feedbackProcessingState(item);
    const workspace = feedbackWorkspace(item);
    const unread = workspace?.feedback_management?.unread_feedback_ids?.map(String).includes(String(item.id));
    return `<button class="feedback-list-item ${String(item.id) === state.selectedFeedbackId ? "is-active" : ""}" data-feedback-select="${escapeHtml(item.id)}" type="button"><span class="feedback-list-copy"><strong>${unread ? `<i class="feedback-unread-dot" aria-label="有未读回复"></i>` : ""}${escapeHtml(item.title || feedbackExcerpt(item.content) || "未命名反馈")}</strong><small>${escapeHtml(item.short_id || item.id)} · ${escapeHtml(item.project_name || "未知产品")}</small></span><span class="feedback-list-meta"><em class="feedback-priority ${item.priority ? "has-priority" : ""}">${escapeHtml(item.priority || "未定级")}</em><span class="status-pill ${escapeHtml(processingState)}">${escapeHtml(FEEDBACK_STATE_LABELS[processingState])}</span><time>${escapeHtml(formatFeedbackDate(item.created_at || item.updated_at))}</time></span></button>`;
  }).join("") : `<div class="empty-state">${scoped.length ? "没有符合搜索或筛选条件的反馈。" : "当前范围没有用户反馈。"}</div>`;
  if (els.ordinaryFeedbackTable._renderedMarkup !== listMarkup) {
    const { scrollTop } = els.ordinaryFeedbackTable;
    const focused = els.ordinaryFeedbackTable.contains(document.activeElement) ? document.activeElement.dataset.feedbackSelect : '';
    els.ordinaryFeedbackTable.innerHTML = listMarkup;
    els.ordinaryFeedbackTable._renderedMarkup = listMarkup;
    els.ordinaryFeedbackTable.scrollTop = scrollTop;
    if (focused) [...els.ordinaryFeedbackTable.querySelectorAll("[data-feedback-select]")].find(button => button.dataset.feedbackSelect === focused)?.focus({ preventScroll: true });
  }
  if (state.page === 'feedback' && state.restoreFeedbackScroll != null) {
    els.ordinaryFeedbackTable.scrollTop = state.restoreFeedbackScroll;
    state.restoreFeedbackScroll = null;
  }
  if (productWorkspace.isDetailOpen('feedback')) renderFeedbackInspector(selected);
}

function renderFeedbackInspector(feedback) {
  const currentScroll = els.feedbackInspector.querySelector(".feedback-inspector-scroll");
  const sameFeedback = feedback && currentScroll?.dataset.feedbackId === String(feedback.id) && currentScroll?.dataset.feedbackProject === String(feedback.project_id);
  const previousScrollTop = sameFeedback ? currentScroll.scrollTop : 0;
  const previousReply = sameFeedback && currentScroll.querySelector("[data-feedback-reply]");
  const replySelection = previousReply && previousReply === document.activeElement
    ? [previousReply.selectionStart, previousReply.selectionEnd, previousReply.selectionDirection]
    : null;
  if (!feedback) {
    els.feedbackInspector.innerHTML = `<div class="feedback-inspector-scroll"><div class="empty-panel"><strong>选择一条反馈</strong><p>右侧将显示不可编辑的用户反馈事实和可用处理动作。</p></div></div>`;
    return;
  }
  const workspace = state.platform.product_workspaces.find((item) => String(item.id) === String(feedback.project_id));
  const feedbackManagement = workspace?.feedback_management || { status: "unavailable", features: {}, errors: {} };
  const useV2 = feedback.feedback_source === "v2" && ["available", "degraded"].includes(feedbackManagement.status);
  const canDelete = ["owner", "admin"].includes(workspace?.current_user_role);
  if (feedback.linked_task_id) delete state.feedbackLinkRecoveries[String(feedback.id)];
  const linkRecovery = state.feedbackLinkRecoveries[String(feedback.id)] || null;
  const processingState = feedbackProcessingState(feedback);
  const attachment = feedback.file ? renderFeedbackFile(feedback) : `<span class="muted-copy">没有附件</span>`;
  const priorityAction = feedback.linked_task_id
    ? `<div class="feedback-priority-readonly"><span>优先级</span><strong>${escapeHtml(feedback.priority || "P2")}</strong><small>已转为待办，请在 Work 中继续调整。</small></div>`
    : `<label><span>优先级</span><select data-feedback-priority="${escapeHtml(feedback.id)}">${["P1", "P2", "P3"].map((value) => `<option value="${value}" ${feedback.priority === value ? "selected" : ""}>${value}</option>`).join("")}</select></label>`;
  const recoveryNotice = linkRecovery && !feedback.linked_task_id
    ? `<div class="feedback-link-recovery"><span><strong>待办 ${escapeHtml(linkRecovery.task_id)} 已创建，但尚未关联</strong><small>重试只会保存当前反馈与该待办的关联，不会创建新待办。</small></span><button class="primary-button" data-feedback-link-retry type="button">仅重试关联</button></div>`
    : "";
  els.feedbackInspector.innerHTML = `<div class="feedback-inspector-scroll" data-feedback-id="${escapeHtml(feedback.id)}"><div class="feedback-inspector-header"><div><p class="eyebrow">${escapeHtml(feedback.short_id || feedback.id)}</p><h2>${escapeHtml(feedback.title || "用户反馈")}</h2><p>${escapeHtml(feedback.project_name || "未知产品")}</p></div><span class="status-pill ${escapeHtml(processingState)}">${escapeHtml(FEEDBACK_STATE_LABELS[processingState])}</span></div>${recoveryNotice}<div class="feedback-processing-actions">${priorityAction}${!feedback.ignored && !feedback.linked_task_id ? `<button class="secondary-button" data-feedback-ignore="${escapeHtml(feedback.id)}" type="button">忽略</button>` : ""}${feedback.ignored && !feedback.linked_task_id ? `<button class="secondary-button" data-feedback-restore="${escapeHtml(feedback.id)}" type="button">恢复为待处理</button>` : ""}<button class="secondary-button" data-feedback-refresh type="button">刷新</button>${!feedback.linked_task_id && !linkRecovery ? `<button class="primary-button" data-feedback-task="${escapeHtml(feedback.id)}" type="button">转为待办</button>` : ""}${canDelete ? `<button class="secondary-button danger-action" data-feedback-delete="${escapeHtml(feedback.id)}" type="button">删除</button>` : ""}</div><section class="feedback-content-card"><h3>反馈原文</h3><p>${escapeHtml(feedback.content || "用户没有提供正文。")}</p>${attachment}</section>${factRows([
    ["反馈标识", feedback.id],
    ["所属产品", feedback.project_name || feedback.project_id],
    ["用户 ID", feedback.custom_user_id || "未提供"],
    ["联系电话", feedback.user_phone || "未提供"],
    ["联系邮箱", feedback.user_email || "未提供"],
    ["提交时间", formatFeedbackDate(feedback.created_at)],
    ["最近更新", formatFeedbackDate(feedback.updated_at)],
    ["关联待办", feedback.linked_task_id ? `${feedback.linked_task_id}${feedback.linked_task_state ? ` · ${STATE_LABELS[feedback.linked_task_state] || feedback.linked_task_state}` : ""}` : "未关联"]
  ])}${renderAITriagePanel(feedback)}${renderRetrievalCard(feedback, retrievalStore.view(feedback.id))}${useV2 ? renderFeedbackConversation(feedback, feedbackManagement) : ""}</div>`;
  els.feedbackInspector.querySelector("[data-feedback-priority]")?.addEventListener("change", (event) => runAction(() => updateFeedbackPriority(feedback.id, event.currentTarget.value)));
  els.feedbackInspector.querySelector("[data-feedback-ignore]")?.addEventListener("click", () => runAction(() => ignoreFeedback(feedback.id)));
  els.feedbackInspector.querySelector("[data-feedback-restore]")?.addEventListener("click", (event) => runAction(() => restoreFeedback(feedback.id, event.currentTarget)));
  els.feedbackInspector.querySelector("[data-feedback-refresh]")?.addEventListener("click", () => runAction(() => {
    // 手动刷新：清掉检索缓存，error/旧结果后允许重新发起检索
    retrievalStore.invalidate(feedback.id);
    return refreshFeedbackWorkspace();
  }));
  els.feedbackInspector.querySelector("[data-feedback-task]")?.addEventListener("click", () => runAction(() => feedbackToTask(feedback.id)));
  els.feedbackInspector.querySelector("[data-feedback-link-retry]")?.addEventListener("click", () => runAction(() => retryFeedbackTaskLink(feedback.id)));
  els.feedbackInspector.querySelector("[data-feedback-delete]")?.addEventListener("click", () => runAction(() => deleteFeedback(feedback.id)));
  // AI 分诊面板事件
  els.feedbackInspector.querySelector("[data-ai-triage-accept]")?.addEventListener("click", () => runAction(() => acceptAITriage(feedback)));
  els.feedbackInspector.querySelector("[data-ai-triage-adjust]")?.addEventListener("click", () => runAction(() => adjustAITriage(feedback)));
  wireFeedbackImages(feedback);
  wireFeedbackConversation(feedback, feedbackManagement);
  const scroll = els.feedbackInspector.querySelector(".feedback-inspector-scroll");
  scroll.dataset.feedbackProject = String(feedback.project_id);
  scroll.scrollTop = previousScrollTop;
  if (replySelection) {
    const reply = scroll.querySelector("[data-feedback-reply]");
    reply?.focus({ preventScroll: true });
    reply?.setSelectionRange(...replySelection);
  }
  if (feedbackConversationNeedsLoad(feedback, useV2)) {
    void loadFeedbackConversation(feedback, {
      force: Boolean(state.feedbackConversations[String(feedback.id)])
    });
  }
  // 检索区域常驻：详情打开默认不自动打 LLM（shouldAutoLoad 恒 false）；
  // 由卡片内手动按钮或分诊成功后的 ensureFeedbackRetrieval 触发。
  els.feedbackInspector.querySelector("[data-retrieval-run]")?.addEventListener("click", () => {
    const current = (state.platform.feedback_v1 || []).find((item) => String(item.id) === String(feedback.id));
    if (current && retrievalStore.canManualLoad(current.id)) void loadFeedbackRetrieval(current);
  });
  if (useV2 && triageGate.shouldRun(feedback.id, Boolean(feedback.data?.triage))) {
    void ensureFeedbackTriage(feedback);
  }
}

function renderFeedbackFile(feedback) {
  if (!feedbackResourceIsImage({ file_name: feedbackFileName(feedback.file), url: feedback.file })) {
    return `<button class="feedback-attachment" data-feedback-attachment type="button">查看用户附件</button>`;
  }
  return renderFeedbackImage({
    source: "feedback-file",
    project_id: feedback.project_id,
    feedback_id: feedback.id,
    feedback_source: feedback.feedback_source || "v1",
    file_name: feedbackFileName(feedback.file),
    resource_version: feedback.updated_at || feedback.file
  });
}

function renderFeedbackImage(input) {
  const key = feedbackImagePreviewKey(input);
  state.feedbackImageInputs[key] = input;
  const preview = state.feedbackImagePreviews[key];
  if (!preview) queueFeedbackImagePreview(input);
  if (preview?.status === "loaded") return `<button class="feedback-image-preview is-loaded" data-feedback-image="${escapeHtml(key)}" type="button" title="在独立窗口中浏览"><img src="${escapeHtml(preview.data_url)}" alt="${escapeHtml(input.file_name || "反馈图片")}"></button>`;
  if (preview?.status === "error") return `<button class="feedback-image-preview is-error" data-feedback-image-retry="${escapeHtml(key)}" type="button">加载失败 · 重试<br><small>${escapeHtml(preview.error)}</small></button>`;
  return `<div class="feedback-image-preview is-loading" role="status">正在加载图片 · ${escapeHtml(input.file_name || "反馈图片")}</div>`;
}

function wireFeedbackImages(feedback) {
  els.feedbackInspector.querySelector("[data-feedback-attachment]")?.addEventListener("click", () => runAction(() => api.openFeedbackAttachment(feedback.file)));
  els.feedbackInspector.querySelectorAll("[data-feedback-image]").forEach((button) => button.addEventListener("click", () => runAction(() => api.openImageViewer(state.feedbackImageInputs[button.dataset.feedbackImage]))));
  els.feedbackInspector.querySelectorAll("[data-feedback-image-retry]").forEach((button) => button.addEventListener("click", () => {
    const input = state.feedbackImageInputs[button.dataset.feedbackImageRetry];
    if (!input) return;
    queueFeedbackImagePreview(input, { force: true });
    renderFeedbackInspector(feedback);
  }));
}

function feedbackWorkspace(feedback) {
  return (state.platform.product_workspaces || []).find((item) => String(item.id) === String(feedback.project_id));
}

function feedbackUsesV2(feedback) {
  const status = feedbackWorkspace(feedback)?.feedback_management?.status;
  return feedback?.feedback_source === "v2" && ["available", "degraded"].includes(status);
}

function feedbackIsUnread(feedback) {
  return Boolean(feedbackWorkspace(feedback)?.feedback_management?.unread_feedback_ids?.map(String).includes(String(feedback?.id)));
}

function feedbackConversationIdentity(feedback) {
  return `${String(feedback?.project_id || "")}:${String(feedback?.id || "")}`;
}

function feedbackConversationRequestIsCurrent(id, requestId, requestKey) {
  const current = state.feedbackConversations[String(id)];
  return current?.request_id === requestId && current?.request_key === requestKey;
}

function feedbackConversationNeedsLoad(feedback, useV2 = feedbackUsesV2(feedback)) {
  if (!useV2 || state.page !== "feedback" || !productWorkspace.isDetailOpen('feedback')) return false;
  const conversation = state.feedbackConversations[String(feedback.id)];
  if (!conversation) return true;
  return feedbackIsUnread(feedback) && conversation.last_unread_refresh_epoch !== state.feedbackSnapshotEpoch;
}

async function refreshFeedbackWorkspace({ quiet = false } = {}) {
  await refreshSnapshot({ quiet });
  const feedback = (state.platform.feedback_v1 || []).find((item) => String(item.id) === String(state.selectedFeedbackId));
  if (feedback && feedbackUsesV2(feedback)) await loadFeedbackConversation(feedback, { force: true });
}

// 将反馈沟通记录滚动到底部，使新消息向上推显示。
// 仅当用户已接近底部时强制滚动，避免用户正在翻阅历史时被打断。
function scrollFeedbackConversationToBottom() {
  if (typeof document === "undefined") return;
  const list = document.querySelector(".feedback-message-list");
  if (!list) return;
  list.scrollTop = list.scrollHeight;
}

function applyFeedbackReadState(feedback, result) {
  const management = feedbackWorkspace(feedback)?.feedback_management;
  if (!management) return;
  const feedbackId = String(feedback.id);
  const markedCount = Math.max(0, Math.trunc(Number(result?.marked_count) || 0));
  management.unread_count = Math.max(0, Math.trunc(Number(management.unread_count) || 0) - markedCount);
  management.unread_feedback_ids = (management.unread_feedback_ids || []).map(String).filter((id) => id !== feedbackId);
}

function renderFeedbackConversation(feedback, management) {
  const conversation = state.feedbackConversations[String(feedback.id)] || { loading: true, messages: [], error: "", readError: "", draft: "", file: null, sending: false };
  const messages = conversation.messages || [];
  const error = conversation.error ? `<div class="feedback-conversation-error"><span>${escapeHtml(conversation.error)}</span><button data-feedback-messages-retry type="button">重试</button></div>` : "";
  const readError = conversation.readError ? `<small class="feedback-read-error">消息已加载，但未读状态保存失败；可稍后重试。</small>` : "";

  // 分离普通消息和待确认草稿
  const pendingDrafts = messages.filter(m => m.sender_type === 'system' && m.state === 'pending_review');
  const regularMessages = messages.filter(m => !(m.sender_type === 'system' && m.state === 'pending_review'));

  // 渲染待确认草稿
  const draftPanels = pendingDrafts.length > 0
    ? `<div class="draft-list" aria-label="待确认草稿">${pendingDrafts.map(draft => renderDraftConfirmPanel(feedback, draft)).join('')}</div>`
    : '';

  // 渲染普通消息列表
  const timeline = conversation.loading
    ? `<div class="feedback-conversation-loading">正在读取沟通记录…</div>`
    : regularMessages.length
      ? `<div class="feedback-message-list">${regularMessages.map((message) => `<article class="feedback-message ${escapeHtml(message.sender_type)}"><header><strong>${message.sender_type === "customer" ? "用户" : message.sender_type === "developer" ? "开发者" : "系统"}</strong><time>${escapeHtml(formatFeedbackDate(message.created_at))}</time></header>${message.content ? `<p>${escapeHtml(message.content)}</p>` : ""}${(message.attachments || []).length ? `<div class="feedback-message-attachments">${message.attachments.map((attachment) => feedbackResourceIsImage(attachment) ? renderFeedbackImage({ source: "feedback-v2", project_id: feedback.project_id, feedback_id: feedback.id, attachment_id: attachment.id, object_key: attachment.object_key, file_name: attachment.file_name || feedbackFileName(attachment.object_key), mime_type: attachment.mime_type, resource_version: attachment.id || attachment.object_key }) : `<button data-feedback-message-attachment data-attachment-id="${escapeHtml(attachment.id)}" data-object-key="${escapeHtml(attachment.object_key)}" type="button">${escapeHtml(attachment.file_name || attachment.object_key || "查看附件")}</button>`).join("")}</div>` : ""}</article>`).join("")}</div>`
      : `<div class="empty-state compact">尚无沟通记录。</div>`;

  return `<section class="feedback-conversation" aria-label="反馈沟通"><div class="section-title-row"><div><span class="section-icon">✦</span><div><h3>沟通记录</h3><p>${management.unread_count ? `${management.unread_count} 条未读` : "用户、开发者与系统消息"}</p></div></div><button class="secondary-button" data-feedback-conversation-refresh type="button" ${conversation.loading ? "disabled" : ""}>刷新</button></div>${error}${readError}${draftPanels}${timeline}<div class="feedback-reply-composer"><textarea data-feedback-reply rows="3" placeholder="回复用户，失败时会保留草稿">${escapeHtml(conversation.draft || "")}</textarea><div class="feedback-reply-actions"><label class="secondary-button feedback-reply-attach">选择附件<input data-feedback-reply-file type="file" ${conversation.sending ? "disabled" : ""}></label><small class="feedback-reply-file-hint">${conversation.file ? escapeHtml(conversation.file.name) : "可选，最大 25 MB"}</small><button class="primary-button" data-feedback-reply-send type="button" ${conversation.sending ? "disabled" : ""}>${conversation.sending ? "发送中…" : "发送回复"}</button></div></div></section>`;
}

/**
 * 渲染草稿确认面板：复用 draft-confirm-panel 体系与全局按钮/status-pill 控件。
 * 仅渲染待确认草稿；已发送消息走 timeline 的 system 气泡。
 */
function renderDraftConfirmPanel(feedback, message) {
  if (!feedback || !message) return "";
  const metadata = parseMetadata(message.metadata);
  const sourceFiles = metadata?.source_files || [];
  return `
    <div class="draft-confirm-panel" data-message-id="${escapeHtml(message.id)}">
      <div class="draft-confirm-header">
        <span class="draft-confirm-title">草稿确认</span>
        <span class="status-pill pending_review">待确认</span>
      </div>
      <div>
        <div class="draft-confirm-label">草稿回复</div>
        <p class="draft-confirm-text">${escapeHtml(message.content || "")}</p>
      </div>
      ${sourceFiles.length ? `
      <div>
        <div class="draft-confirm-label">引用的源文件</div>
        <div class="draft-confirm-sources">${sourceFiles.map((file) => `<code class="draft-confirm-source">${escapeHtml(file)}</code>`).join("")}</div>
      </div>
      ` : ""}
      <div class="card-actions">
        <button class="primary-button" data-action="confirm" data-message-id="${escapeHtml(message.id)}" type="button">批准发送</button>
        <button class="secondary-button" data-action="reject" data-message-id="${escapeHtml(message.id)}" type="button">驳回重试</button>
        <button class="secondary-button" data-action="manual" type="button">转人工回复</button>
      </div>
    </div>
  `;
}

/**
 * 解析 metadata
 */
function parseMetadata(metadata) {
  if (!metadata) return null;
  if (typeof metadata === 'string') {
    try {
      return JSON.parse(metadata);
    } catch {
      return null;
    }
  }
  return metadata;
}

/**
 * AI 分诊面板
 * 渲染 AI 对反馈的初步判断（类型/优先级/可行动性/置信度）。
 * 复用 section-title-row / status-pill / fact-row / 全局按钮体系。
 */
function renderAITriagePanel(feedback) {
  const triage = feedback?.data?.triage;
  if (!triage) return "";
  const confidence = triage.confidence ?? 0;
  const confidenceClass = confidence >= 0.75 ? "high" : confidence >= 0.5 ? "medium" : "low";
  return `
    <details class="ai-triage-panel" open>
      <summary class="section-title-row ai-triage-head">
        <div><span class="section-icon" aria-hidden="true">✦</span><div><h3>AI 分诊初判</h3><p>启发式分析 · 供人工确认</p></div></div>
        <span class="status-pill ${confidenceClass}">${Math.round(confidence * 100)}%</span>
      </summary>
      <div class="ai-triage-body">
        <div class="fact-grid">
          <div class="fact-row"><small>类型</small><strong>${escapeHtml(triage.type || "未判断")}</strong></div>
          <div class="fact-row"><small>优先级</small><strong>${escapeHtml(triage.priority || "P2")}</strong></div>
          <div class="fact-row"><small>可行动性</small><strong>${escapeHtml(triage.actionability || "待确认")}</strong></div>
          <div class="fact-row"><small>需补问</small><strong>${triage.needs_clarification ? "是" : "否"}</strong></div>
        </div>
        <div class="fact-grid">
          <div class="fact-row"><small>表达清晰</small><div class="score-meter"><div style="width:${Math.round((triage.clarity || 0) * 100)}%"></div></div></div>
          <div class="fact-row"><small>影响面</small><div class="score-meter"><div style="width:${Math.round((triage.impact || 0) * 100)}%"></div></div></div>
          <div class="fact-row"><small>紧急度</small><div class="score-meter"><div style="width:${Math.round((triage.urgency || 0) * 100)}%"></div></div></div>
        </div>
        ${triage.reasoning ? `<div class="insight-callout"><small>推理说明</small><p>${escapeHtml(triage.reasoning)}</p></div>` : ""}
        <div class="card-actions">
          <button class="secondary-button" data-ai-triage-accept type="button">采纳初判</button>
          <button class="secondary-button" data-ai-triage-adjust type="button">人工调整</button>
        </div>
      </div>
    </details>
  `;
}

/**
 * 知识库检索卡片（四态常驻，永不因请求/快照从 DOM 消失）
 * - idle：未检索 + 手动"检索知识库"按钮（详情打开默认不自动打 LLM）
 * - loading：检索中占位，保留上次命中
 * - ready + hits：命中内容
 * - ready 空：未匹配到（常驻显示，不隐藏区域）
 * - error：degraded 保留上次结果或显示失败 + 手动重试
 * @param {object} feedback 当前反馈（手动按钮需要 project_id/content）
 * @param {{status: string, hits: any[], confidence: number, draft_reply: string, degraded: boolean, error: string}} retrieval retrievalStore.view 快照
 */
function renderRetrievalCard(feedback, retrieval) {
  const view = retrieval || { status: "idle", hits: [], confidence: 0, draft_reply: "", degraded: false, error: "" };
  const hits = Array.isArray(view.hits) ? view.hits : [];
  const confidence = view.confidence ?? 0;
  const confidenceClass = confidence >= 0.75 ? "high" : confidence >= 0.5 ? "medium" : "low";
  const status = view.status || "idle";
  const hasContent = Boolean(feedback?.content);

  let subtitle;
  let pill;
  let bodyHtml;
  let actionHtml = "";

  if (status === "loading") {
    subtitle = hits.length ? `正在更新 · 已保留 ${hits.length} 条上次结果` : "正在检索知识库…";
    pill = `<span class="status-pill">检索中</span>`;
    bodyHtml = hits.length
      ? renderRetrievalHits(hits)
      : `<p class="retrieval-empty">正在检索知识库，请稍候…</p>`;
  } else if (status === "error") {
    subtitle = hits.length ? `检索服务暂不可用 · 展示上次 ${hits.length} 条结果` : "检索失败，可手动重试";
    pill = `<span class="status-pill low">失败</span>`;
    actionHtml = hasContent
      ? `<button class="secondary-button" data-retrieval-run type="button">重试检索</button>`
      : "";
    bodyHtml = `
      <div class="insight-callout"><small>提示</small><p>检索服务暂不可用${hits.length ? "，以下为上次检索结果" : ""}：${escapeHtml(view.error || "未知错误")}</p></div>
      ${hits.length ? renderRetrievalHits(hits) : `<p class="retrieval-empty">暂无检索结果${actionHtml ? "，可点击重试" : ""}</p>`}`;
  } else if (status === "ready" && hits.length > 0) {
    subtitle = `命中 ${hits.length} 条 · 来源已标注`;
    pill = `<span class="status-pill ${confidenceClass}">${Math.round(confidence * 100)}%</span>`;
    bodyHtml = renderRetrievalHits(hits);
    actionHtml = hasContent
      ? `<button class="secondary-button" data-retrieval-run type="button">重新检索</button>`
      : "";
  } else if (status === "ready") {
    // ready 空结果：常驻显示"未匹配到"，不隐藏区域
    subtitle = "未匹配到";
    pill = `<span class="status-pill low">未匹配</span>`;
    bodyHtml = `<p class="retrieval-empty">未匹配到相关内容，可手动重试或直接转追问收集</p>`;
    actionHtml = hasContent
      ? `<button class="secondary-button" data-retrieval-run type="button">重新检索</button>`
      : "";
  } else {
    // idle：未检索
    subtitle = hasContent ? "尚未检索" : "无正文，未检索";
    pill = `<span class="status-pill">未检索</span>`;
    bodyHtml = `<p class="retrieval-empty">详情打开不会自动检索知识库；需要依据时点击下方按钮手动检索</p>`;
    actionHtml = hasContent
      ? `<button class="primary-button" data-retrieval-run type="button">检索知识库</button>`
      : "";
  }

  const draftHtml = view.draft_reply
    ? `<div class="insight-callout"><small>拟回复</small><p>${escapeHtml(view.draft_reply)}</p></div>`
    : "";

  return `
    <div class="retrieval-card${status === "loading" ? " is-loading" : ""}">
      <div class="section-title-row retrieval-head">
        <div><span class="section-icon" aria-hidden="true">⌕</span><div><h3>知识库检索</h3><p>${escapeHtml(subtitle)}</p></div></div>
        ${pill}
      </div>
      <div class="retrieval-body">
        ${bodyHtml}
        ${draftHtml}
        ${actionHtml ? `<div class="retrieval-actions">${actionHtml}</div>` : ""}
      </div>
    </div>
  `;
}

function renderRetrievalHits(hits) {
  return `
    <div class="retrieval-hits">
      ${hits.map(hit => `
        <div class="retrieval-hit">
          <div class="retrieval-hit-head">
            <span class="retrieval-source ${escapeHtml(hit.source || "")}">${escapeHtml(hit.source === "customer_lib" ? "客户库" : hit.source === "product_lib" ? "产品库" : hit.source || "未知")}</span>
            <span class="retrieval-type">${escapeHtml(hit.type || "")}</span>
            <span class="retrieval-score">${Math.round((hit.score || 0) * 100)}%</span>
          </div>
          <strong>${escapeHtml(hit.title || "")}</strong>
          <p>${escapeHtml(hit.snippet || "")}</p>
        </div>
      `).join("")}
    </div>
  `;
}

/**
 * 客户代码仓库管理
 * 渲染项目关联的客户代码仓库列表：行式布局替代宽表格，适配弹窗宽度。
 */
function renderCustomerCodeRepos(repos, projectId) {
  if (!repos || repos.length === 0) {
    return `
      <div class="customer-code-repos">
        <div class="section-title-row">
          <div><span class="section-icon" aria-hidden="true">⚙</span><div><h2>客户代码仓库</h2><p>尚未关联任何客户代码仓库</p></div></div>
        </div>
        <p class="customer-code-repos-empty">添加仓库并完成同步索引后，智能客服检索即可命中客户真实代码。</p>
      </div>
    `;
  }
  return `
    <div class="customer-code-repos">
      <div class="section-title-row">
        <div><span class="section-icon" aria-hidden="true">⚙</span><div><h2>客户代码仓库</h2><p>${repos.length} 个仓库 · 同步后进入智能检索</p></div></div>
      </div>
      <div class="customer-code-repos-body">
        <div class="kb-repo-list">
          ${repos.map((repo) => {
            const statusLabel = repo.status === "syncing" ? "同步中" : repo.status === "error" ? "错误" : "就绪";
            return `
            <div class="kb-repo-row" data-repo-id="${escapeHtml(repo.id)}">
              <div class="kb-repo-main">
                <div class="kb-repo-line1"><code>${escapeHtml(repo.repo_url || repo.repo_path || "")}</code><span class="status-pill ${escapeHtml(repo.status || "ready")}">${statusLabel}</span></div>
                <div class="kb-repo-line2">客户 ${escapeHtml(repo.customer_id || "未填写")} · 分支 ${escapeHtml(repo.branch || "main")} · 自动同步${repo.auto_sync ? "开启" : "关闭"}</div>
              </div>
              <div class="kb-repo-actions">
                <button class="secondary-button" data-kb-sync data-repo-id="${escapeHtml(repo.id)}" data-project-id="${escapeHtml(projectId)}" type="button" ${repo.status === "syncing" ? "disabled" : ""}>同步</button>
                <button class="secondary-button danger-action" data-kb-delete data-repo-id="${escapeHtml(repo.id)}" data-project-id="${escapeHtml(projectId)}" type="button">删除</button>
              </div>
            </div>`;
          }).join("")}
        </div>
      </div>
    </div>
  `;
}

function wireFeedbackConversation(feedback, management) {
  const id = String(feedback.id);
  const conversation = state.feedbackConversations[id];
  if (!conversation && feedback.feedback_source !== "v2") return;
  els.feedbackInspector.querySelector("[data-feedback-conversation-refresh]")?.addEventListener("click", () => runAction(refreshFeedbackWorkspace));
  els.feedbackInspector.querySelector("[data-feedback-messages-retry]")?.addEventListener("click", () => runAction(() => loadFeedbackConversation(feedback, { force: true })));
  els.feedbackInspector.querySelector("[data-feedback-reply]")?.addEventListener("input", (event) => {
    (state.feedbackConversations[id] ||= { messages: [] }).draft = event.currentTarget.value;
  });
  els.feedbackInspector.querySelector("[data-feedback-reply-file]")?.addEventListener("change", (event) => {
    (state.feedbackConversations[id] ||= { messages: [] }).file = event.currentTarget.files?.[0] || null;
    renderFeedbackInspector(feedback);
  });
  els.feedbackInspector.querySelector("[data-feedback-reply-send]")?.addEventListener("click", () => runAction(() => sendFeedbackReply(feedback)));

  // 草稿确认按钮事件
  els.feedbackInspector.querySelectorAll('[data-action="confirm"]').forEach(btn => {
    btn.addEventListener('click', () => runAction(() => handleConfirmDraft(feedback, btn.dataset.messageId)));
  });

  els.feedbackInspector.querySelectorAll('[data-action="reject"]').forEach(btn => {
    btn.addEventListener('click', () => runAction(() => handleRejectDraft(feedback, btn.dataset.messageId)));
  });

  els.feedbackInspector.querySelectorAll('[data-action="manual"]').forEach(btn => {
    btn.addEventListener('click', () => {
      els.feedbackInspector.querySelector("[data-feedback-reply]")?.focus();
    });
  });

  els.feedbackInspector.querySelectorAll("[data-feedback-message-attachment]").forEach((button) => button.addEventListener("click", () => {
    void runAction(() => runFeedbackV2Request(() => api.openFeedbackV2Attachment({
      project_id: feedback.project_id,
      feedback_id: feedback.id,
      attachment_id: button.dataset.attachmentId,
      object_key: button.dataset.objectKey
    })));
  }));
}

/**
 * 处理确认草稿：项目归属取反馈自身。
 */
async function handleConfirmDraft(feedback, messageId) {
  if (!feedback?.id) {
    console.error('[DraftConfirm] 未选中反馈');
    return;
  }
  await api.confirmFeedbackDraft({
    project_id: feedback.project_id,
    feedback_id: feedback.id,
    message_id: messageId,
  });
  renderPlatformFeedback();
}

/**
 * 处理驳回草稿
 */
async function handleRejectDraft(feedback, messageId) {
  if (!feedback?.id) {
    console.error('[DraftConfirm] 未选中反馈');
    return;
  }
  await api.rejectFeedbackDraft({
    project_id: feedback.project_id,
    feedback_id: feedback.id,
    message_id: messageId,
  });
  renderPlatformFeedback();
}

/**
 * 采纳 AI 分诊初判
 */
async function acceptAITriage(feedback) {
  try {
    const triage = feedback?.data?.triage;
    if (!triage) return;
    // 将 AI 初判应用到反馈
    await api.updateFeedbackV2({
      project_id: feedback.project_id,
      feedback_id: feedback.id,
      data: { ...feedback.data, triage_applied: true }
    });
    renderPlatformFeedback();
    console.log(`[AITriage] 已采纳 AI 分诊: ${feedback.id}`);
  } catch (error) {
    console.error(`[AITriage] 采纳失败:`, error);
  }
}

/**
 * 人工调整 AI 分诊
 */
async function adjustAITriage(feedback) {
  // 切换到人工调整模式（聚焦优先级选择器）
  const prioritySelect = document.querySelector(`[data-feedback-priority="${feedback.id}"]`);
  if (prioritySelect) {
    prioritySelect.focus();
  }
}

/**
 * 添加客户代码仓库（模态表单对话框）
 */
/**
 * 显示添加代码仓库的模态表单
 */
/**
 * 项目级知识库配置：仓库先于反馈配置并完成索引，智能客服检索才能命中客户代码。
 * 单弹窗双视图（仓库列表 ⇄ 添加表单原地切换），替代旧的嵌套 modal；项目选择沿用 Feedback 页作用域。
 */
function openKnowledgeBaseDialog(preselectProjectId = "", onClose = null) {
  const catalog = (state.platform.projects || []).map((project) => ({ id: String(project.id), name: project.name || `项目 ${project.id}` }));
  // 锁定项目：从 Organization 项目详情进入时只操作该项目，不显示选择器。
  const scoped = preselectProjectId
    ? catalog.filter((project) => project.id === String(preselectProjectId))
    : state.selectedProjectId === "all"
      ? catalog
      : catalog.filter((project) => project.id === String(state.selectedProjectId));
  const projects = scoped.length ? scoped : (preselectProjectId ? [{ id: String(preselectProjectId), name: `项目 ${preselectProjectId}` }] : catalog);
  if (!projects.length) {
    console.warn("[CustomerCodeRepo] 当前范围没有可用项目，无法配置知识库。");
    return;
  }
  const LIST_HINT = "智能客服检索依赖客户代码仓库索引：先配置仓库并同步，客户反馈到来时即可命中真实代码与文档。";
  const ADD_HINT = "仓库加入后先同步并完成索引，客户反馈检索才能命中真实代码；本地路径按磁盘快照直接索引。";
  const dialog = document.createElement("dialog");
  dialog.className = "app-dialog knowledge-dialog";
  const showPicker = !preselectProjectId && projects.length > 1;
  dialog.innerHTML = `
    <header class="knowledge-dialog-header">
      <div><h2 data-kb-title>知识库仓库</h2><p class="knowledge-dialog-hint" data-kb-hint>${LIST_HINT}</p></div>
      <button class="knowledge-dialog-dismiss" data-kb-dismiss type="button" aria-label="关闭知识库配置">✕</button>
    </header>
    <div class="knowledge-dialog-body">
      <section data-kb-view="list">
        ${showPicker ? `<label class="knowledge-dialog-project"><span>目标项目</span><select data-kb-project>${projects.map((project) => `<option value="${escapeHtml(project.id)}"${project.id === String(state.selectedProjectId) ? " selected" : ""}>${escapeHtml(project.name)}</option>`).join("")}</select></label>` : ""}
        <div data-kb-panel><p class="retrieval-empty">正在加载仓库列表…</p></div>
        <div class="knowledge-dialog-test">
          <div class="section-title-row"><div><span class="section-icon" aria-hidden="true">⌕</span><div><h2>检索测试</h2><p>直查项目索引，验证仓库配置是否生效</p></div></div></div>
          <div class="knowledge-dialog-test-row">
            <input data-kb-test-input type="search" placeholder="输入客户可能提问的内容，如：登录无响应" aria-label="检索测试关键词">
            <button class="secondary-button" type="button" data-kb-test-run>测试</button>
          </div>
          <div class="knowledge-dialog-test-result" data-kb-test-result></div>
        </div>
      </section>
      <section data-kb-view="add" hidden>
        <form data-kb-add-form>
          <div class="field">
            <span>客户标识 *</span>
            <input name="customer_id" required placeholder="如：customer-001" autocomplete="off">
          </div>
          <div class="field">
            <span>仓库地址 *</span>
            <input name="repo_location" required placeholder="Git 地址（https://…）或本地路径（/path/to/repo）" autocomplete="off">
            <small>Git 地址按分支拉取同步；本地路径直接索引当前磁盘快照。</small>
          </div>
          <div class="field">
            <span>分支</span>
            <input name="branch" value="main" placeholder="main" autocomplete="off">
          </div>
          <label class="toggle-row">
            <input type="checkbox" name="auto_sync" checked>
            <span><strong>自动同步</strong><small>开启后定期拉取最新代码并重建索引。</small></span>
          </label>
        </form>
      </section>
    </div>
    <footer class="knowledge-dialog-footer">
      <p class="knowledge-dialog-status" data-kb-status role="status"></p>
      <div class="knowledge-dialog-actions">
        <button class="secondary-button" data-kb-back type="button" hidden>返回列表</button>
        <button class="primary-button" data-kb-add type="button">添加仓库</button>
        <button class="secondary-button" data-kb-close type="button">关闭</button>
      </div>
    </footer>
  `;
  document.body.append(dialog);
  const panel = dialog.querySelector("[data-kb-panel]");
  const projectSelect = dialog.querySelector("[data-kb-project]");
  const currentProjectId = () => (projectSelect ? projectSelect.value : String(projects[0].id));

  const views = {
    list: dialog.querySelector('[data-kb-view="list"]'),
    add: dialog.querySelector('[data-kb-view="add"]')
  };
  const title = dialog.querySelector("[data-kb-title]");
  const hint = dialog.querySelector("[data-kb-hint]");
  const statusLine = dialog.querySelector("[data-kb-status]");
  const addButton = dialog.querySelector("[data-kb-add]");
  const backButton = dialog.querySelector("[data-kb-back]");
  const addForm = dialog.querySelector("[data-kb-add-form]");
  let statusTimer = null;

  const setStatus = (text, kind = "") => {
    if (statusTimer) { clearTimeout(statusTimer); statusTimer = null; }
    statusLine.textContent = text;
    statusLine.classList.remove("is-ok", "is-error");
    if (kind === "ok" || kind === "error") statusLine.classList.add(`is-${kind}`);
    if (kind === "ok") statusTimer = setTimeout(() => { statusLine.textContent = ""; statusLine.classList.remove("is-ok"); }, 4000);
  };

  function showView(name) {
    const adding = name === "add";
    views.list.hidden = adding;
    views.add.hidden = !adding;
    backButton.hidden = !adding;
    addButton.textContent = adding ? "添加" : "添加仓库";
    title.textContent = adding ? "添加代码仓库" : "知识库仓库";
    hint.textContent = adding ? ADD_HINT : LIST_HINT;
    setStatus("");
    if (adding) addForm.querySelector("input[name=\"customer_id\"]")?.focus();
  }

  async function refreshPanel() {
    const projectId = currentProjectId();
    let repos = [];
    try {
      const result = await api.listCustomerCodeRepos(projectId);
      repos = Array.isArray(result?.data) ? result.data : Array.isArray(result) ? result : [];
    } catch (error) {
      console.error("[CustomerCodeRepo] 仓库列表加载失败:", error);
    }
    panel.innerHTML = renderCustomerCodeRepos(Array.isArray(repos) ? repos : [], projectId);
    panel.querySelectorAll("[data-kb-sync]").forEach((button) => button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await api.syncCustomerCodeRepo({ project_id: button.dataset.projectId, repo_id: button.dataset.repoId });
        setStatus("同步已触发，索引完成后检索即可命中。", "ok");
        await refreshPanel();
      } catch (error) {
        setStatus(`同步失败：${error?.message || error}`, "error");
        button.disabled = false;
      }
    }));
    panel.querySelectorAll("[data-kb-delete]").forEach((button) => button.addEventListener("click", async () => {
      // 二段确认替代原生 confirm：第一次点击进入待确认态，再次点击才执行删除。
      if (button.dataset.armed !== "true") {
        button.dataset.armed = "true";
        button.textContent = "确认删除";
        setTimeout(() => {
          if (button.isConnected && button.dataset.armed === "true") {
            button.dataset.armed = "false";
            button.textContent = "删除";
          }
        }, 4000);
        return;
      }
      try {
        await api.deleteCustomerCodeRepo({ project_id: button.dataset.projectId, repo_id: button.dataset.repoId });
        setStatus("仓库已删除。", "ok");
        await refreshPanel();
      } catch (error) {
        setStatus(`删除失败：${error?.message || error}`, "error");
      }
    }));
  }

  async function submitAddRepo() {
    // 原生校验：必填未填时 reportValidity 提示并中止。
    if (!addForm.reportValidity()) return;
    const data = new FormData(addForm);
    const location = String(data.get("repo_location") || "").trim();
    const isGitUrl = /^(https?:\/\/|git@|ssh:\/\/)/i.test(location);
    addButton.disabled = true;
    try {
      await api.createCustomerCodeRepo({
        project_id: currentProjectId(),
        customer_id: String(data.get("customer_id") || "").trim(),
        repo_url: isGitUrl ? location : "",
        repo_path: isGitUrl ? "" : location,
        branch: String(data.get("branch") || "").trim() || "main",
        auto_sync: data.get("auto_sync") === "on"
      });
      addForm.reset();
      showView("list");
      await refreshPanel();
      setStatus("仓库已添加，正在同步索引；完成后可用下方检索测试验证。", "ok");
    } catch (error) {
      setStatus(`添加失败：${error?.message || error}`, "error");
    } finally {
      addButton.disabled = false;
    }
  }

  addForm.addEventListener("submit", (event) => { event.preventDefault(); void submitAddRepo(); });
  addButton.addEventListener("click", () => {
    if (views.add.hidden) showView("add");
    else void submitAddRepo();
  });
  backButton.addEventListener("click", () => showView("list"));

  const testInput = dialog.querySelector("[data-kb-test-input]");
  const testResult = dialog.querySelector("[data-kb-test-result]");
  dialog.querySelector("[data-kb-test-run]").addEventListener("click", async () => {
    const query = testInput.value.trim();
    if (!query) return;
    testResult.innerHTML = `<p class="retrieval-empty">检索中…</p>`;
    try {
      const result = await api.searchKnowledgeCode({ project_id: currentProjectId(), query });
      const hits = Array.isArray(result) ? result : Array.isArray(result?.data) ? result.data : [];
      testResult.innerHTML = hits.length ? `<div class="retrieval-hits">${hits.slice(0, 5).map((hit) => `
        <div class="retrieval-hit">
          <div class="retrieval-hit-head">
            <span class="retrieval-source customer_lib">${escapeHtml(hit.symbol_type || "代码")}</span>
            <span class="retrieval-type">${escapeHtml(hit.file_path || "")}</span>
            <span class="retrieval-score">${Math.round((hit.score || 0) * 100)}%</span>
          </div>
          <strong>${escapeHtml(hit.symbol_name || hit.file_path || "命中")}</strong>
          <p>${escapeHtml(hit.snippet || "")}</p>
        </div>`).join("")}</div>`
        : `<p class="retrieval-empty">未命中：请确认仓库已添加并完成同步索引。</p>`;
    } catch (error) {
      testResult.innerHTML = `<p class="retrieval-empty">检索失败：${escapeHtml(String(error?.message || error))}</p>`;
    }
  });
  projectSelect?.addEventListener("change", () => { setStatus(""); void refreshPanel(); });
  dialog.querySelector("[data-kb-dismiss]").addEventListener("click", () => dialog.close());
  dialog.querySelector("[data-kb-close]").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => {
    if (statusTimer) clearTimeout(statusTimer);
    dialog.remove();
    if (onClose) onClose();
    else renderPlatformFeedback();
  });
  dialog.showModal();
  void refreshPanel();
}
globalThis.openKnowledgeBaseDialog = openKnowledgeBaseDialog;

function feedbackResourceIsImage(value = {}) {
  if (value.type === "image" || String(value.mime_type || "").toLowerCase().startsWith("image/")) return true;
  return /\.(png|jpe?g|gif|webp)(?:$|[?#])/i.test(String(value.file_name || value.object_key || value.url || ""));
}

function feedbackFileName(value) {
  try {
    const path = new URL(String(value || "")).pathname;
    return decodeURIComponent(path.split("/").pop() || "feedback-image");
  } catch {
    return String(value || "feedback-image").split(/[\\/]/).pop() || "feedback-image";
  }
}

function feedbackImagePreviewKey(input) {
  return [input.source, input.project_id, input.feedback_id, input.attachment_id, input.object_key, input.file_name, input.resource_version].map((value) => String(value || "")).join(":");
}

function queueFeedbackImagePreview(input, { force = false } = {}) {
  const key = feedbackImagePreviewKey(input);
  const existing = state.feedbackImagePreviews[key];
  if (!force && ["loading", "loaded"].includes(existing?.status)) return;
  state.feedbackImageInputs[key] = input;
  state.feedbackImagePreviews[key] = { status: "loading", data_url: "", error: "" };
  feedbackImagePreviewQueue.push({ input, key });
  pumpFeedbackImagePreviewQueue();
}

function pumpFeedbackImagePreviewQueue() {
  while (activeFeedbackImagePreviews < FEEDBACK_IMAGE_PREVIEW_CONCURRENCY && feedbackImagePreviewQueue.length > 0) {
    const job = feedbackImagePreviewQueue.shift();
    activeFeedbackImagePreviews += 1;
    api.previewImage(job.input).then((result) => {
      state.feedbackImagePreviews[job.key] = { status: "loaded", data_url: result.data_url, error: "" };
    }).catch((error) => {
      state.feedbackImagePreviews[job.key] = { status: "error", data_url: "", error: error?.message || "反馈图片不可用。" };
    }).finally(() => {
      activeFeedbackImagePreviews -= 1;
      if (String(state.selectedFeedbackId) === String(job.input.feedback_id)) {
        const feedback = (state.platform.feedback_v1 || []).find((item) => String(item.id) === String(job.input.feedback_id));
        if (feedback) renderFeedbackInspector(feedback);
      }
      pumpFeedbackImagePreviewQueue();
    });
  }
}

async function loadFeedbackRetrieval(feedback) {
  const id = String(feedback.id);
  // 原子占位：同一 feedback 并发请求去重；结果写入 retrievalStore（按 id 缓存），
  // 与快照 feedback 对象解耦——请求期间对象被替换也不会丢数据。
  if (!retrievalStore.begin(id)) return;

  // begin 后立即按 loading 占位重渲染，区域不再"一会消失"
  if (isCurrentSelection(state.selectedFeedbackId, id)) {
    const current = (state.platform.feedback_v1 || []).find((item) => String(item.id) === id);
    if (current) renderFeedbackInspector(current);
  }

  try {
    const result = await api.retrieveFeedback({ project_id: feedback.project_id, query: feedback.content, conversation_id: "" });
    if (result) {
      const hits = result.hits || result.data?.hits || [];
      const confidence = result.confidence ?? result.data?.confidence ?? 0;
      const draftReply = result.draft_reply || result.data?.draft_reply || "";
      retrievalStore.finish(id, { hits, confidence, draft_reply: draftReply });
    } else {
      retrievalStore.fail(id, new Error("检索无响应"));
    }
  } catch (error) {
    // 失败保留上次成功结果并标记 degraded，不再静默清空（避免与成功结果交替出现）
    retrievalStore.fail(id, error);
  } finally {
    // 选中态守卫：陈旧响应只写缓存，不碰当前展示的 DOM
    if (isCurrentSelection(state.selectedFeedbackId, id)) {
      const current = (state.platform.feedback_v1 || []).find((item) => String(item.id) === id);
      if (current) renderFeedbackInspector(current);
    }
  }
}

// AI 分诊初判：详情打开且尚无 data.triage 时触发一次后端分析，成功后重绘面板。
// 失败记入 triageGate：member 角色无权 triage 时不再随每次渲染自动重试，
// 避免"失败 → refreshFeedbackWorkspace → 快照刷新 → 再渲染再触发"的刷新风暴。
// 分诊成功是详情页唯一自动触发知识库检索的时机（分诊结论就绪后再取依据）。
async function ensureFeedbackTriage(feedback) {
  const id = String(feedback.id);
  if (feedback.data?.triage) return;
  try {
    await api.runFeedbackTriage({ project_id: feedback.project_id, feedback_id: feedback.id });
    triageGate.markSuccess(id);
    await refreshFeedbackWorkspace();
    const current = (state.platform.feedback_v1 || []).find((item) => String(item.id) === id);
    if (current?.content && retrievalStore.canManualLoad(id)) {
      void loadFeedbackRetrieval(current);
    }
  } catch (_) {
    // 初判失败不阻断详情查看，保留人工分诊路径；阻断自动重试。
    triageGate.markFailed(id);
  }
}

async function loadFeedbackConversation(feedback, { force = false } = {}) {
  const id = String(feedback.id);
  const requestKey = feedbackConversationIdentity(feedback);
  const current = state.feedbackConversations[id];
  if (current?.loading && current.request_key === requestKey) return;
  if (current && !force && (!current.request_key || current.request_key === requestKey) && !current.error) return;
  const preserved = !current?.request_key || current.request_key === requestKey ? current : null;
  const requestId = state.feedbackConversationRequestSequence = (Number(state.feedbackConversationRequestSequence) || 0) + 1;
  const unreadRefreshEpoch = feedbackIsUnread(feedback) ? state.feedbackSnapshotEpoch : preserved?.last_unread_refresh_epoch;
  let refreshFeedbackList = false;
  state.feedbackConversations[id] = {
    ...preserved,
    messages: preserved?.messages || [],
    draft: preserved?.draft || "",
    file: preserved?.file || null,
    loading: true,
    sending: preserved?.sending || false,
    error: "",
    readError: preserved?.readError || "",
    request_id: requestId,
    request_key: requestKey,
    last_unread_refresh_epoch: unreadRefreshEpoch
  };
  renderFeedbackInspector(feedback);
  try {
    const messages = await runFeedbackV2Request(() => api.getFeedbackV2Messages({ project_id: feedback.project_id, feedback_id: feedback.id }));
    if (!feedbackConversationRequestIsCurrent(id, requestId, requestKey)) return;
    state.feedbackConversations[id] = { ...state.feedbackConversations[id], messages: Array.isArray(messages) ? messages : [], loading: false, error: "" };
    const management = feedbackWorkspace(feedback)?.feedback_management;
    if (management?.features?.mark_read === true && feedbackIsUnread(feedback)) {
      try {
        const result = await runFeedbackV2Request(() => api.markFeedbackV2Read({ project_id: feedback.project_id, feedback_id: feedback.id }));
        if (!feedbackConversationRequestIsCurrent(id, requestId, requestKey)) return;
        applyFeedbackReadState(feedback, result);
        refreshFeedbackList = true;
        state.feedbackConversations[id].readError = "";
      } catch (error) {
        if (!feedbackConversationRequestIsCurrent(id, requestId, requestKey)) return;
        state.feedbackConversations[id].readError = error?.message || "已读回写失败";
      }
    } else {
      state.feedbackConversations[id].readError = "";
    }
  } catch (error) {
    if (!feedbackConversationRequestIsCurrent(id, requestId, requestKey)) return;
    state.feedbackConversations[id] = { ...state.feedbackConversations[id], loading: false, error: error?.message || "加载消息失败" };
  }
  if (!feedbackConversationRequestIsCurrent(id, requestId, requestKey)) return;
  if (refreshFeedbackList) renderPlatformFeedback();
  else if (String(state.selectedFeedbackId) === id) {
    // 从当前 state 取对象渲染，避免快照替换后闭包旧对象与新对象交替渲染
    const current = (state.platform.feedback_v1 || []).find((item) => String(item.id) === id);
    if (current) renderFeedbackInspector(current);
    // 加载到新消息后滚动到底部（客服回复/客户补充实时到达时向上推显示）
    scrollFeedbackConversationToBottom();
  }
}

async function sendFeedbackReply(feedback) {
  const id = String(feedback.id);
  const conversation = state.feedbackConversations[id] || { messages: [], draft: "", file: null };
  const content = String(conversation.draft || "").trim();
  if (!content && !conversation.file) throw new Error("请输入回复内容或选择附件。");
  conversation.sending = true;
  conversation.error = "";
  renderFeedbackInspector(feedback);
  try {
    let file;
    if (conversation.file) {
      const bytes = await conversation.file.arrayBuffer();
      file = { file_name: conversation.file.name, mime_type: conversation.file.type, size: conversation.file.size, bytes };
    }
    const message = await runFeedbackV2Request(() => api.sendFeedbackV2Reply({ project_id: feedback.project_id, feedback_id: feedback.id, content, file }));
    conversation.messages = [...(conversation.messages || []), message];
    conversation.draft = "";
    conversation.file = null;
  } catch (error) {
    conversation.error = error?.message || "发送回复失败";
    throw error;
  } finally {
    conversation.sending = false;
    state.feedbackConversations[id] = conversation;
    if (String(state.selectedFeedbackId) === id) {
      renderFeedbackInspector(feedback);
      // 发送回复后滚动到底部，展示刚发出的消息
      scrollFeedbackConversationToBottom();
    }
  }
}

function feedbackProcessingState(feedback) {
  if (feedback.linked_task_id) return "converted";
  if (feedback.ignored) return "ignored";
  const explicit = String(feedback.processing_state || feedback.metadata?.feedback_state || feedback.metadata?.status || "").toLowerCase();
  return Object.hasOwn(FEEDBACK_STATE_LABELS, explicit) ? explicit : "pending";
}

function compareFeedbackItems(left, right) {
  const leftTime = Date.parse(left.created_at || left.updated_at || "") || 0;
  const rightTime = Date.parse(right.created_at || right.updated_at || "") || 0;
  if (state.feedbackSort === "oldest") return leftTime - rightTime || String(left.id).localeCompare(String(right.id));
  if (state.feedbackSort === "priority") {
    const priorityRank = { P1: 1, P2: 2, P3: 3 };
    return (priorityRank[left.priority] || 4) - (priorityRank[right.priority] || 4) || rightTime - leftTime || String(left.id).localeCompare(String(right.id));
  }
  return rightTime - leftTime || String(left.id).localeCompare(String(right.id));
}

function feedbackExcerpt(value) {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  return text.length > 54 ? `${text.slice(0, 54)}…` : text;
}

function formatFeedbackDate(value) {
  return value ? formatTime(value) : "未知";
}

async function createProduct() {
  const scope = currentOrganizationScope();
  const values = await openPlatformAction({
    title: scope ? `在 ${scope.name} 创建项目` : "创建个人项目",
    lead: `组织归属在创建时确定；创建后 ArcOrbit 不提供迁移入口。本地绑定和 Automation 授权仍分别管理。`,
    confirmLabel: "创建产品",
    fields: [
      platformField("name", "产品名称", { required: true, placeholder: "例如：虚拟产品 A" }),
      platformField("git_url", "Git 地址", { placeholder: "可选" })
    ]
  });
  if (!values) return;
  await executeManagedAction("project.create", { ...values, ...(scope ? { organization_id: scope.id } : {}) }, "产品已创建");
}

async function editProduct(projectId) {
  const project = findProject(projectId);
  const values = await openPlatformAction({
    title: `编辑 ${project.name}`,
    lead: "仅更新 Workshop 项目事实，不改变 Automation 授权。",
    confirmLabel: "保存",
    fields: [
      platformField("name", "产品名称", { required: true, value: project.name }),
      platformField("git_url", "Git 地址", { value: project.git_url }),
      platformField("project_scope", "所属范围（只读）", { value: project.organization_id ? currentOrganizationScope()?.name || "组织项目" : "个人项目", readonly: true, help: "项目创建后不在 ArcOrbit 中迁移组织。" })
    ]
  });
  if (!values) return;
  await executeManagedAction("project.update", { project_id: project.id, ...values }, "产品信息已更新");
}

async function inviteProject(projectId) {
  const project = findProject(projectId);
  const values = await openPlatformAction({
    title: `邀请加入 ${project.name}`,
    lead: `目标项目：${project.name}。这是可转发的通用邀请，不绑定当前浏览的成员。`,
    confirmLabel: "生成邀请",
    fields: inviteFields()
  });
  if (!values) return;
  const invitation = await executeManagedAction("project.invite", { project_id: project.id, ...values }, "项目邀请已生成", { refresh: false });
  await showInvitationResult("项目邀请", project.name, invitation);
}

async function joinByInvitationCode() {
  const values = await openPlatformAction({
    title: "使用邀请码加入",
    lead: "加入动作由当前登录用户发起；成功后重新同步组织和项目事实。",
    confirmLabel: "加入",
    fields: [
      platformField("kind", "邀请类型", { type: "select", options: [{ value: "organization", label: "组织邀请" }, { value: "project", label: "项目邀请" }] }),
      platformField("invite_code", "邀请码", { required: true, placeholder: "输入收到的邀请码" })
    ]
  });
  if (!values) return;
  await executeManagedAction(values.kind === "organization" ? "organization.join" : "project.join", { invite_code: values.invite_code }, "已加入，正在刷新治理范围");
}

async function deleteProduct(projectId) {
  const project = findProject(projectId);
  if (!window.confirm(`确定删除产品“${project.name}”吗？该操作由 Workshop 服务执行，可能同时影响成员和待办。`)) return;
  await executeManagedAction("project.delete", { project_id: project.id }, "产品已删除");
}

async function createOrganization() {
  const values = await openPlatformAction({
    title: "创建组织",
    lead: "组织承载团队成员和产品归属。",
    confirmLabel: "创建组织",
    fields: [platformField("name", "组织名称", { required: true }), platformField("description", "说明", { type: "textarea" })]
  });
  if (!values) return;
  await executeManagedAction("organization.create", values, "组织已创建");
}

async function editOrganization(organizationId) {
  const organization = findOrganization(organizationId);
  const values = await openPlatformAction({
    title: `编辑 ${organization.name}`,
    lead: "更新 Workshop 组织的名称与说明。",
    confirmLabel: "保存",
    fields: [platformField("name", "组织名称", { required: true, value: organization.name }), platformField("description", "说明", { type: "textarea", value: organization.description })]
  });
  if (!values) return;
  await executeManagedAction("organization.update", { organization_id: organization.id, ...values }, "组织信息已更新");
}

async function inviteOrganization(organizationId) {
  const organization = findOrganization(organizationId);
  const values = await openPlatformAction({ title: `邀请加入 ${organization.name}`, lead: `目标组织：${organization.name}。生成通用邀请；加入动作由接收者完成。`, confirmLabel: "生成邀请", fields: inviteFields() });
  if (!values) return;
  const invitation = await executeManagedAction("organization.invite", { organization_id: organization.id, ...values }, "组织邀请已生成", { refresh: false });
  await showInvitationResult("组织邀请", organization.name, invitation);
}

async function deleteOrganization(organizationId) {
  const organization = findOrganization(organizationId);
  if (!window.confirm(`确定删除组织“${organization.name}”吗？请先确认其下产品已妥善处理。`)) return;
  await executeManagedAction("organization.delete", { organization_id: organization.id }, "组织已删除");
}

async function editOrganizationMember(memberId, organizationId) {
  const member = findOrganizationMember(memberId, organizationId);
  const values = await openPlatformAction({
    title: `调整 ${member.username} 的组织角色`,
    lead: "组织角色使用 Workshop 当前支持的 Admin / Member 边界。",
    confirmLabel: "保存角色",
    fields: [platformField("role", "组织角色", { type: "select", value: member.role, options: roleOptions() })]
  });
  if (!values) return;
  await executeManagedAction("organization.member.update", { organization_id: organizationId, target_user_id: member.user_id, ...values }, "组织成员角色已更新");
}

async function deleteOrganizationMember(memberId, organizationId) {
  const member = findOrganizationMember(memberId, organizationId);
  if (!window.confirm(`确定将 ${member.username} 从组织中移除吗？`)) return;
  await executeManagedAction("organization.member.delete", { organization_id: organizationId, target_user_id: member.user_id }, "组织成员已移除");
}

async function editProjectMember(memberId, projectId) {
  const member = findProjectMember(memberId, projectId);
  const values = await openPlatformAction({ title: `管理 ${member.username}`, lead: "Workshop 当前仅允许项目 Owner 维护非 Owner 成员的角色和职责。", confirmLabel: "保存", fields: [platformField("role", "项目角色", { type: "select", value: member.role, options: roleOptions() }), platformField("duty", "产品职责", { value: member.duty })] });
  if (!values) return;
  await executeManagedAction("project.member.update", { project_id: projectId, target_user_id: member.user_id, ...values }, "成员信息已更新");
}

async function deleteProjectMember(memberId, projectId) {
  const member = findProjectMember(memberId, projectId);
  if (!window.confirm(`确定将 ${member.username} 从 ${member.project_name} 移除吗？`)) return;
  await executeManagedAction("project.member.delete", { project_id: projectId, target_user_id: member.user_id }, "项目成员已移除");
}

function currentTaskCreationSettingsKey() {
  return taskCreationSettingsKey({ authentication: state.authentication, platform: state.platform, taskSource: state.settings.task_source });
}

async function createTask(trigger = document.activeElement, chatDefaults = null) {
  if (!state.authentication.authenticated) throw new Error("请在设置中登录 Workshop 后创建待办。");
  const projects = workspaceOptions();
  if (!projects.length) throw new Error("当前账号没有可创建待办的产品。");
  taskCreationSetupChecks.clear();
  const settingsKey = currentTaskCreationSettingsKey();
  let creationSettings = readTaskCreationSettings(localStorage, settingsKey);
  const restored = restoreTaskCreationSettings(creationSettings, {
    projects, defaultProjectId: taskCreationDefaultProjectId(projects),
    states: taskStateOptions(), priorities: taskPriorityOptions(),
    candidatesForProject: projectId => ({ executor_id: memberSelectOptions(projectId), father_id: taskSelectOptions(projectId), tag_ids: projectTags(projectId).map(tag => tag.id) })
  });
  const defaults = restored.values;
  if (chatDefaults) {
    const projectId=String(chatDefaults.project_id);
    if (!projects.some(p=>String(p.value)===projectId)) throw new Error("当前项目不可创建待办，请刷新后重试。");
    const executorId=projectCurrentUserExecutorId(projectId);
    if (!executorId) throw new Error("无法确认当前项目的执行人身份，请刷新后重试。");
    Object.assign(defaults,{project_id:projectId,executor_id:executorId,state:"pending_review",father_id:"",tag_ids:[],priority:""});
  }
  const defaultProjectId = defaults.project_id;
  const action = openPlatformAction({
    title: "创建待办",
    lead: "待办写入 Workshop；是否进入 Automation 仍由分配对象、状态和项目授权共同决定。",
    confirmLabel: "创建待办",
    initialFocus: '[name="content"]',
    returnFocus: trigger,
    fields: [
      `<section class="task-create-settings"><label class="task-create-reuse"><input data-task-create-reuse type="checkbox" role="switch" aria-describedby="taskCreateReuseHelp" ${creationSettings.enabled ? "checked" : ""} ${settingsKey ? "" : "disabled"}><span><strong>沿用上次创建设置</strong><small id="taskCreateReuseHelp">下次新建时保留其他选项，待办内容留空</small></span></label><p data-task-create-settings-status role="status" ${restored.notice ? "" : "hidden"}>${escapeHtml(restored.notice)}</p></section>`,
      taskProductField(defaultProjectId),
      platformField("content", "待办内容", { type: "textarea", required: true, value: "" }),
      platformField("state", "状态", { type: "select", value: defaults.state, options: taskStateOptions() }),
      taskProjectFields(defaultProjectId, { includeExecutorAutomationHelp: true, taskState: defaults.state }),
      platformField("priority", "优先级", { type: "select", value: defaults.priority, options: taskPriorityOptions(), help: "最高优先处理；无优先级表示创建时不设置该字段。" })
    ],
    onSubmit: async (rawValues) => {
      const values = normalizeTaskFormValues(rawValues);
      if (!String(values.content || "").trim()) throw new Error("请填写待办内容。");
      if (!state.authentication.authenticated || settingsKey !== currentTaskCreationSettingsKey()) throw new Error("登录账户已变化，请关闭后重新创建。");
      if (!includesProject(chatAccountProjectScope(), values.project_id)) throw new Error("所选产品已不在当前范围内，请重新选择。");
      await executeManagedAction("task.create", values, "待办已创建", { refresh: false });
      const warnings = [];
      // Persist only the submitted selection, after server confirmation and before refresh.
      // An account change during the request must not save old selections into the new account.
      if (settingsKey && settingsKey === currentTaskCreationSettingsKey()) {
        try {
          const next = { ...creationSettings, last: taskCreationSelection(rawValues) };
          writeTaskCreationSettings(localStorage, settingsKey, next);
          creationSettings = next;
        } catch { warnings.push("创建设置未能保存，下次可能无法沿用"); }
      }
      try {
        // Refresh shared facts without rebuilding unrelated editors beneath the Sheet.
        await refreshSnapshot({ quiet: true, surface: "work", afterMutation: true, renderCurrentPage: false });
        if (state.page === "work") await refreshWorkQuery({ quiet: true });
        if (state.page === "chat") chatWorkSurface?.refresh(true);
      } catch (error) {
        warnings.push(`刷新失败，请在「运行与同步」中手动同步恢复显示：${error?.message || String(error)}`);
      }
      if (warnings.length) showToast(`待办已创建；${warnings.join("；")}`);
    }
  });
  bindTaskFormProjectScope(defaultProjectId, { executorId: defaults.executor_id, fatherId: defaults.father_id, tags: defaults.tag_ids, includeExecutorAutomationHelp: true });
  const reuseSwitch = els.platformActionFields.querySelector('[data-task-create-reuse]');
  reuseSwitch.disabled = !settingsKey;
  reuseSwitch.addEventListener("change", () => {
    const status = els.platformActionFields.querySelector('[data-task-create-settings-status]');
    try {
      if (settingsKey !== currentTaskCreationSettingsKey()) throw new Error("登录账户已变化");
      const next = { ...creationSettings, enabled: reuseSwitch.checked };
      writeTaskCreationSettings(localStorage, settingsKey, next);
      creationSettings = next;
      status.textContent = restored.notice;
      status.hidden = !restored.notice;
    } catch {
      reuseSwitch.checked = creationSettings.enabled;
      status.textContent = "创建设置未能保存，已恢复原开关状态。请重试。";
      status.hidden = false;
    }
  });
  await action;
}

async function editTask(taskId, { focusField = "" } = {}) {
  if((state.snapshot.active_executions||[]).some(e=>String(e.task_id)===String(taskId)))throw new Error("Auto 尚未释放执行，请先暂停再编辑待办。");
  const task = findPlatformTask(taskId);
  const action = openPlatformAction({
    title: `编辑待办 ${task.id}`,
    lead: "切换产品会先创建新待办，确认成功后再删除旧待办。新待办获得新 ID；评论、附件和 Automation 执行关系不会迁移。",
    confirmLabel: "保存",
    fields: [
      taskProductField(task.project_id),
      platformField("content", "待办内容", { type: "textarea", required: true, value: task.content ?? "" }),
      platformField("state", "状态", { type: "select", value: task.state, options: taskStateOptions(), help: "Automation 归属不限制 Work 修改状态；保存后由 Work Sync 等待服务器确认。" }),
      taskProjectFields(task.project_id, { executorId: task.executor_id, fatherId: task.father_id, excludedTaskId: task.id, tags: task.tags }),
      platformField("priority", "优先级", { type: "select", value: workshopTaskPriority(task), options: taskPriorityOptions(), help: "最高优先处理；无优先级保留服务端未设置语义。" })
    ],
    onSubmit: (values) => submitTaskEdit(task, values)
  });
  bindTaskFormProjectScope(task.project_id, {
    executorId: task.executor_id,
    fatherId: task.father_id,
    excludedTaskId: task.id,
    tags: task.tags
  });
  if (focusField) els.platformActionForm.querySelector(`[name="${focusField}"]`)?.focus();
  await action;
}

async function submitTaskEdit(task, rawValues) {
  const values = normalizeTaskFormValues(rawValues, { emptyPriority: "null" });
  const targetProjectId = String(values.project_id || "");
  if (targetProjectId !== String(task.project_id)) {
    if (!window.confirm("切换产品会创建一条新待办并删除旧待办。新 ID 不继承评论、附件、Run、thread、Gate 或验收问题。确定继续吗？")) {
      clearPlatformActionStatus();
      return { keepOpen: true };
    }
    const { project_id: _projectId, ...replacementValues } = values;
    try {
      const result = await executeManagedAction("task.replace_project", {
        source_task_id: task.id,
        target_project_id: targetProjectId,
        ...replacementValues
      }, "新待办已创建，旧待办已删除", { tolerateRefreshFailure: true });
      await selectTaskReplacementTarget(result, targetProjectId);
      return { close: true };
    } catch (error) {
      if (!error?.partial_result?.replacement_id) throw error;
      showTaskReplacementRecoveryInSheet(error.partial_result, error?.message || "目标待办已创建，但源待办尚未删除。");
      return { keepOpen: true };
    }
  }
  const { project_id: _projectId, ...updateValues } = values;
  await executeManagedAction("task.update", { task_id: task.id, expected_state: task.state, ...updateValues }, "待办已更新");
  return { close: true };
}

async function retryTaskProjectReplacement(replacementId) {
  await executeManagedAction("task.replace_project.retry_delete", { replacement_id: replacementId }, "源待办已删除，产品切换完成");
}

async function keepTaskProjectReplacement(replacementId) {
  if (!window.confirm("确定保留源待办和目标待办吗？确认后 ArcOrbit 将关闭本次恢复事项，不再自动删除源待办。")) return;
  await executeManagedAction("task.replace_project.keep_both", { replacement_id: replacementId }, "已保留两条待办");
}

async function createSubtask(taskId) {
  const parent = findPlatformTask(taskId);
  const values = normalizeTaskFormValues(await openPlatformAction({
    title: `创建 ${parent.id} 的子待办`,
    lead: `子待办保留在 ${parent.project_name}，初始状态固定为待评审。`,
    confirmLabel: "创建子待办",
    fields: [
      platformField("content", "待办内容", { type: "textarea", required: true }),
      platformField("state", "状态", { type: "select", value: "pending_review", options: taskStateOptions(), help: "子待办也可直接选择任一待办状态。" }),
      taskProjectFields(parent.project_id, { includeFather: false }),
      platformField("priority", "优先级", { type: "select", value: "", options: taskPriorityOptions() })
    ]
  }));
  if (!values) return;
  await executeManagedAction("task.subtask.create", { ...values, project_id: parent.project_id, father_id: parent.id }, "子待办已创建");
}

async function reparentTask(taskId) {
  const task = findPlatformTask(taskId);
  const values = await openPlatformAction({
    title: `调整待办 ${task.id} 的父待办`,
    lead: "ArcOrbit 会先检查同产品归属与循环关系，Workshop 服务端仍作最终校验。",
    confirmLabel: "保存父待办",
    fields: [platformField("father_id", "父待办", { type: "select", value: task.father_id, options: taskSelectOptions(task.project_id, task.id) })]
  });
  if (!values) return;
  await executeManagedAction("task.reparent", { task_id: task.id, project_id: task.project_id, father_id: values.father_id || null }, "父待办已更新");
}

async function deleteTask(taskId) {
  const task = findPlatformTask(taskId);
  if (!window.confirm(`确定删除待办“${displayTaskTitle(task)}”吗？`)) return;
  await executeManagedAction("task.delete", { task_id: task.id }, "待办已删除");
}

async function manageTaskAttachments(taskId) {
  const task = findPlatformTask(taskId);
  const attachments = await api.executePlatformAction("task.attachments.list", { task_id: task.id });
  const userId = projectCurrentUserExecutorId(task.project_id);
  const role = findWorkspace(task.project_id).current_user_role;
  const editable = (attachments || []).filter((item) => isCurrentProjectUser(item.creator_id, userId) && ["text", "url"].includes(item.type));
  const deletable = (attachments || []).filter((item) => isCurrentProjectUser(item.creator_id, userId) || isCurrentProjectUser(task.creator_id, userId) || ["owner", "admin"].includes(role));
  if (editable.length === 0 && deletable.length === 0) {
    showToast("新评论和资源可在 Inspector 中添加；当前记录没有可管理操作。");
    return;
  }
  const operation = await openPlatformAction({
    title: `待办 ${task.id} 的附件`,
    lead: `${attachments?.length || 0} 条记录；新评论、链接、图片和文件请使用 Inspector 的类型化评论编辑器。创建者可改文本或链接，删除还允许待办创建者和项目 admin/owner。`,
    confirmLabel: "下一步",
    fields: [platformField("operation", "操作", { type: "select", options: [...(editable.length ? [{ value: "update", label: "更新我创建的文本或链接" }] : []), ...(deletable.length ? [{ value: "delete", label: "删除有权限的记录" }] : [])] })]
  });
  if (!operation) return;
  const candidates = operation.operation === "update" ? editable : deletable;
  const selection = await openPlatformAction({
    title: operation.operation === "update" ? "选择要编辑的评论或链接" : "选择要删除的记录",
    confirmLabel: "下一步",
    fields: [platformField("attachment_id", "记录", { type: "select", options: candidates.map((item) => ({ value: item.id, label: taskAttachmentSummary(item) })) })]
  });
  if (!selection) return;
  if (operation.operation === "update") {
    const attachment = editable.find((item) => String(item.id) === String(selection.attachment_id));
    if (!attachment) throw new Error("未找到可编辑的评论记录。");
    const parsed = parseTaskAttachmentContent(attachment);
    const edit = await openPlatformAction({
      title: attachment.type === "url" ? "编辑链接" : "编辑评论",
      confirmLabel: "保存",
      fields: [platformField("content", attachment.type === "url" ? "链接地址" : "评论正文", { type: "textarea", required: true, value: attachment.type === "url" ? parsed.external_url : parsed.text })]
    });
    if (!edit) return;
    const content = attachment.type === "url"
      ? normalizeTaskAttachmentUrl(edit.content)
      : buildTaskCommentContent({ text: edit.content, images: parsed.images, files: parsed.files });
    await executeManagedAction("task.attachment.update", { attachment_id: attachment.id, content }, "评论记录已更新");
  } else {
    await executeManagedAction("task.attachment.delete", selection, "评论记录已删除");
  }
  delete state.platformTaskAttachments[String(task.id)];
  await loadTaskAttachments(task.id);
}

function taskAttachmentSummary(item) {
  try {
    const parsed = parseTaskAttachmentContent(item);
    const summary = parsed.text || parsed.external_url || parsed.files[0] || parsed.images[0] || "空记录";
    return `${item.id} · ${item.type} · ${summary.slice(0, 50)}`;
  } catch {
    return `${item.id} · ${item.type} · 无法解析`;
  }
}

async function createTag() {
  const tags = state.platform.tags || [];
  const values = await openPlatformAction({
    title: "管理标签",
    lead: "标签归属于单个 Workshop 项目。更新或删除时请选择已有标签。",
    confirmLabel: "执行",
    fields: [
      platformField("operation", "操作", { type: "select", options: [{ value: "create", label: "新增" }, { value: "update", label: "重命名" }, { value: "delete", label: "删除" }] }),
      platformField("project_id", "产品", { type: "select", options: workspaceOptions() }),
      platformField("tag_id", "已有标签", { type: "select", options: [{ value: "", label: "新增时无需选择" }, ...tags.map((tag) => ({ value: tag.id, label: `${tag.project_name} · ${tag.name}` }))] }),
      platformField("name", "标签名称")
    ]
  });
  if (!values) return;
  if (values.operation === "create") await executeManagedAction("tag.create", values, "标签已创建");
  else if (values.operation === "update") await executeManagedAction("tag.update", values, "标签已更新");
  else await executeManagedAction("tag.delete", values, "标签已删除");
}

async function updateFeedbackPriority(feedbackId, priority) {
  const feedback = findFeedback(feedbackId);
  if (feedback.linked_task_id) throw new Error(`该反馈已关联待办 ${feedback.linked_task_id}，请在 Work 中调整优先级。`);
  if (!["P1", "P2", "P3"].includes(priority)) throw new Error("反馈优先级无效。");
  if (feedback.feedback_source === "v2") {
    await runFeedbackV2Request(() => api.updateFeedbackV2({ project_id: feedback.project_id, feedback_id: feedback.id, data: { ...feedback.metadata, priority } }));
    await refreshSnapshot();
    showToast("反馈优先级已更新");
    return;
  }
  await executeManagedAction("feedback.update", { feedback_id: feedback.id, data: { ...feedback.metadata, priority } }, "反馈优先级已更新");
}

async function ignoreFeedback(feedbackId) {
  const feedback = findFeedback(feedbackId);
  if (feedback.feedback_source === "v2") {
    await runFeedbackV2Request(() => api.ignoreFeedbackV2({ project_id: feedback.project_id, feedback_id: feedback.id }));
    await refreshSnapshot();
    showToast("反馈已忽略");
    return;
  }
  await executeManagedAction("feedback.update", { feedback_id: feedback.id, data: { ...feedback.metadata, ignored: true } }, "反馈已忽略");
}

async function restoreFeedback(feedbackId, button) {
  const feedback = findFeedback(feedbackId);
  if (!feedback.ignored || feedback.linked_task_id) throw new Error("只有已忽略且未关联待办的反馈可以恢复为待处理。");
  const previousLabel = button?.textContent || "恢复为待处理";
  if (button) {
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    button.textContent = "恢复中…";
  }
  try {
    if (feedback.feedback_source === "v2") {
      await runFeedbackV2Request(() => api.restoreFeedbackV2({ project_id: feedback.project_id, feedback_id: feedback.id }));
      await refreshSnapshot();
      showToast("反馈已恢复为待处理");
      return;
    }
    await executeManagedAction("feedback.update", {
      feedback_id: feedback.id,
      data: { ...feedback.metadata, ignored: false, feedback_state: "pending", status: "analyzing" }
    }, "反馈已恢复为待处理");
  } finally {
    if (button?.isConnected) {
      button.disabled = false;
      button.removeAttribute("aria-busy");
      button.textContent = previousLabel;
    }
  }
}

async function feedbackToTask(feedbackId) {
  const feedback = findFeedback(feedbackId);
  if (feedback.linked_task_id) throw new Error(`该反馈已关联待办 ${feedback.linked_task_id}，请在 Work 中继续处理。`);
  const values = await openPlatformAction({
    title: "反馈转待办",
    lead: feedback.feedback_source === "v2" ? "由 Workshop 服务原子创建待办并关联反馈；失败时不会在 ArcOrbit 侧补做第二次创建。" : "先创建待办，再保存反馈与待办的关联；若关联保存失败，会明确保留已经创建的待办信息。",
    confirmLabel: feedback.feedback_source === "v2" ? "原子转为待办" : "创建并关联",
    fields: [
      platformField("task_content", "待办内容", { type: "textarea", required: true, value: feedback.content }),
      platformField("task_state", "初始状态", { type: "select", value: "pending_review", options: taskStateOptions() }),
      platformField("executor_id", "执行人", { type: "select", options: memberSelectOptions(feedback.project_id) }),
      platformField("task_priority", "服务优先级", { type: "number", value: "0", min: 0 }),
      platformField("task_tags", "标签")
    ]
  });
  if (!values) return;
  if (feedback.feedback_source === "v2") {
    await runFeedbackV2Request(() => api.convertFeedbackV2ToTask({
      project_id: feedback.project_id,
      feedback_id: feedback.id,
      content: values.task_content,
      state: values.task_state,
      executor_id: values.executor_id,
      priority: values.task_priority,
      tags: values.task_tags
    }));
    await refreshSnapshot();
    showToast("反馈已原子转为待办");
    return;
  }
  try {
    await executeManagedAction("feedback.to_task", { feedback_id: feedback.id, project_id: feedback.project_id, metadata: feedback.metadata, ...values }, "反馈已转为待办并完成关联");
  } catch (error) {
    if (!error?.partial_result?.task_id) throw error;
    state.feedbackLinkRecoveries[String(feedback.id)] = {
      project_id: String(feedback.project_id),
      task_id: String(error.partial_result.task_id),
      task_state: String(error.partial_result.task_state || values.task_state || "pending_review")
    };
    renderPlatformFeedback();
    throw new Error(`待办 ${error.partial_result.task_id} 已创建，但反馈关联失败；请使用“仅重试关联”。`);
  }
}

async function retryFeedbackTaskLink(feedbackId) {
  const feedback = findFeedback(feedbackId);
  const recovery = state.feedbackLinkRecoveries[String(feedback.id)];
  if (!recovery?.task_id) throw new Error("没有可恢复的反馈关联。请刷新后重试。");
  await executeManagedAction("feedback.link_task", {
    feedback_id: feedback.id,
    project_id: feedback.project_id,
    task_id: recovery.task_id,
    task_state: recovery.task_state
  }, `反馈已关联待办 ${recovery.task_id}`);
  delete state.feedbackLinkRecoveries[String(feedback.id)];
}

async function deleteFeedback(feedbackId) {
  const feedback = findFeedback(feedbackId);
  if (!window.confirm(`确定删除反馈“${feedback.title || feedback.short_id || feedback.id}”吗？`)) return;
  if (feedback.feedback_source === "v2") {
    await runFeedbackV2Request(() => api.deleteFeedbackV2({ project_id: feedback.project_id, feedback_id: feedback.id }));
    await refreshSnapshot();
    showToast("反馈已删除");
    return;
  }
  await executeManagedAction("feedback.delete", { feedback_id: feedback.id }, "反馈已删除");
}

async function runFeedbackV2Request(action) {
  try {
    return await action();
  } catch (error) {
    const status = Number(error?.status || error?.details?.status || 0);
    if (status === 401 || error?.code === "unauthenticated") {
      try {
        state.authentication = normalizeAuthentication(await api.getAuthStatus());
      } catch {
        state.authentication = normalizeAuthentication({ status: "expired", authenticated: false, error: error?.message || "Workshop 登录已失效。" });
      }
      showLoginGate();
    } else if (status === 404 || error?.code === "not_found") {
      await refreshSnapshot({ quiet: true }).catch(() => {});
    }
    throw error;
  }
}

async function executeManagedAction(command, input, message, { refresh = true, tolerateRefreshFailure = false } = {}) {
  try {
    const result = await api.executePlatformAction(command, input);
    if (result?.status === "partial" && result.partial_result) {
      const partialError = new Error(result.error?.message || "平台操作只完成了一部分。");
      partialError.code = result.error?.code || "platform_action_partial";
      partialError.partial_result = result.partial_result;
      if (refresh) {
        try {
          await refreshSnapshot();
        } catch (refreshError) {
          partialError.message = `${partialError.message} 当前状态刷新失败：${refreshError?.message || String(refreshError)}`;
        }
      }
      throw partialError;
    }
    if (refresh) {
      try {
        await refreshSnapshot();
      } catch (refreshError) {
        if (!tolerateRefreshFailure) throw refreshError;
        showToast(`${message}，但当前视图刷新失败：${refreshError?.message || String(refreshError)}`);
        return result;
      }
    }
    showToast(message);
    return result;
  } catch (error) {
    throw error;
  }
}

function openPlatformAction({ title, lead = "", confirmLabel = "确认", fields = [], onSubmit = null, initialFocus = "", returnFocus = document.activeElement }) {
  if (platformActionBusy) return Promise.resolve(null);
  if (platformActionResolver) closePlatformAction(null);
  platformActionReturnFocus = returnFocus;
  const background = document.querySelector(".desktop-app");
  platformActionBackgroundInert = background?.inert || false;
  if (background) background.inert = true;
  els.platformActionTitle.textContent = title;
  els.platformActionLead.textContent = lead;
  els.confirmPlatformActionButton.textContent = confirmLabel;
  els.platformActionFields.innerHTML = fields.join("");
  platformActionSubmitter = typeof onSubmit === "function" ? onSubmit : null;
  platformActionBusy = false;
  platformActionDisabledControls = new Map();
  clearPlatformActionStatus();
  setPlatformActionBusy(false);
  els.platformActionOverlay.classList.remove("hidden");
  (initialFocus ? els.platformActionFields.querySelector(initialFocus) : els.platformActionFields.querySelector("input, textarea, select"))?.focus({ preventScroll: true });
  els.platformActionOverlay.querySelector(".platform-action-panel").scrollTop = 0;
  return new Promise((resolve) => { platformActionResolver = resolve; });
}

function closePlatformAction(value) {
  if (!platformActionResolver || platformActionBusy) return;
  const resolve = platformActionResolver;
  platformActionResolver = null;
  platformActionSubmitter = null;
  taskCreationSetupChecks.clear();
  clearPlatformActionStatus();
  els.platformActionOverlay.classList.add("hidden");
  const background = document.querySelector(".desktop-app");
  if (background) background.inert = platformActionBackgroundInert;
  platformActionReturnFocus?.focus({ preventScroll: true });
  platformActionReturnFocus = null;
  resolve(value);
}

function handlePlatformActionKeydown(event) {
  if (els.platformActionOverlay.classList.contains("hidden")) return;
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopImmediatePropagation();
    closePlatformAction(null);
    return;
  }
  if (event.key !== "Tab") return;
  const controls = [...els.platformActionOverlay.querySelectorAll('button, input, textarea, select, a[href], [tabindex="0"]')]
    .filter(control => !control.disabled && control.getClientRects().length && !control.closest('[hidden], .hidden'));
  const first = controls[0], last = controls.at(-1);
  if (!first || !els.platformActionOverlay.contains(document.activeElement) || (event.shiftKey && document.activeElement === first) || (!event.shiftKey && document.activeElement === last)) {
    event.preventDefault();
    (event.shiftKey ? last : first)?.focus();
  }
}

async function submitManagedPlatformAction() {
  if (!platformActionSubmitter || platformActionBusy) return;
  const submitter = platformActionSubmitter;
  const values = serializePlatformAction();
  setPlatformActionStatus("正在提交并等待 Workshop 确认…", "pending");
  setPlatformActionBusy(true);
  try {
    const result = await submitter(values);
    setPlatformActionBusy(false);
    if (!result?.keepOpen) closePlatformAction(null);
  } catch (error) {
    setPlatformActionBusy(false);
    setPlatformActionStatus(error?.message || String(error), "error");
  }
}

function setPlatformActionBusy(busy) {
  platformActionBusy = Boolean(busy);
  const controls = [
    ...els.platformActionForm.querySelectorAll("input, textarea, select, button"),
    ...els.platformActionStatus.querySelectorAll("button"),
    els.closePlatformActionButton
  ];
  if (platformActionBusy) {
    platformActionDisabledControls = new Map(controls.map((control) => [control, control.disabled]));
    controls.forEach((control) => { control.disabled = true; });
    els.platformActionForm.setAttribute("aria-busy", "true");
    return;
  }
  for (const control of controls) control.disabled = platformActionDisabledControls.get(control) || false;
  platformActionDisabledControls = new Map();
  els.platformActionForm.removeAttribute("aria-busy");
}

function setPlatformActionStatus(message, tone = "info", { html = false } = {}) {
  if (html) els.platformActionStatus.innerHTML = String(message || "");
  else els.platformActionStatus.textContent = String(message || "");
  els.platformActionStatus.dataset.tone = tone;
  els.platformActionStatus.classList.toggle("hidden", !message);
}

function clearPlatformActionStatus() {
  setPlatformActionStatus("");
}

function showTaskReplacementRecoveryInSheet(partial, message) {
  setPlatformActionStatus(`<span><strong>目标待办 ${escapeHtml(partial.target_task_id)} 已创建，源待办 ${escapeHtml(partial.source_task_id)} 尚未删除</strong><small>${escapeHtml(message)} 重试不会再次创建目标待办。</small></span><span class="task-replacement-recovery-actions"><button class="primary-button" data-platform-task-replacement-retry="${escapeHtml(partial.replacement_id)}" type="button">重试删除源待办</button><button class="secondary-button" data-platform-task-replacement-keep="${escapeHtml(partial.replacement_id)}" type="button">保留两者</button></span>`, "warning", { html: true });
  els.platformActionStatus.querySelector("[data-platform-task-replacement-retry]")?.addEventListener("click", () => runTaskReplacementSheetRecovery(async () => {
    const result = await executeManagedAction("task.replace_project.retry_delete", { replacement_id: partial.replacement_id }, "源待办已删除，产品切换完成", { tolerateRefreshFailure: true });
    await selectTaskReplacementTarget(result, partial.target_project_id, partial.target_task_id);
  }));
  els.platformActionStatus.querySelector("[data-platform-task-replacement-keep]")?.addEventListener("click", () => runTaskReplacementSheetRecovery(async () => {
    if (!window.confirm("确定保留源待办和目标待办吗？确认后 ArcOrbit 将关闭本次恢复事项，不再自动删除源待办。")) return false;
    const result = await executeManagedAction("task.replace_project.keep_both", { replacement_id: partial.replacement_id }, "已保留两条待办", { tolerateRefreshFailure: true });
    await selectTaskReplacementTarget(result, partial.target_project_id, partial.target_task_id);
    return true;
  }));
}

async function runTaskReplacementSheetRecovery(action) {
  if (platformActionBusy) return;
  setPlatformActionBusy(true);
  try {
    const completed = await action();
    setPlatformActionBusy(false);
    if (completed !== false) closePlatformAction(null);
  } catch (error) {
    setPlatformActionBusy(false);
    if (error?.partial_result?.replacement_id) {
      showTaskReplacementRecoveryInSheet(error.partial_result, error?.message || "目标待办已创建，但源待办尚未删除。");
    } else {
      setPlatformActionStatus(error?.message || String(error), "error");
    }
  }
}

async function selectTaskReplacementTarget(result, fallbackProjectId = "", fallbackTaskId = "") {
  const targetProjectId = String(result?.target_project_id || fallbackProjectId || "");
  const targetTaskId = String(result?.target_task_id || fallbackTaskId || "");
  if (!targetProjectId || !targetTaskId) return;
  state.selectedProjectId = targetProjectId;
  setPlatformTaskSelectionIntent(targetTaskId);
  await refreshWorkQuery().catch((error) => showToast(`产品切换已完成，但目标待办刷新失败：${error?.message || String(error)}`));
}

function serializePlatformAction() {
  const data = new FormData(els.platformActionForm);
  const values = Object.fromEntries(data.entries());
  els.platformActionForm.querySelectorAll("[data-multiple-field]").forEach((container) => {
    values[container.dataset.multipleField] = data.getAll(container.dataset.multipleField);
  });
  return values;
}

function productOrganizations() {
  return [...(state.platform.organization_scopes || []), ...(state.platform.organizations || [])];
}

function taskProductField(value) {
  const options = groupProjects(state.platform.product_workspaces || [], productOrganizations())
    .map(([, group]) => ({ label: group.name, options: group.projects.map(workspaceOption) }));
  return platformField("project_id", "产品", { type: "select", required: true, value, options });
}

function selectOptions(options, value) {
  return options.map((option) => option.options
    ? `<optgroup label="${escapeHtml(option.label)}">${selectOptions(option.options, value)}</optgroup>`
    : `<option value="${escapeHtml(option.value)}" ${String(option.value) === String(value ?? "") ? "selected" : ""}>${escapeHtml(option.label)}</option>`
  ).join("");
}

function platformField(name, label, { type = "text", value = "", required = false, readonly = false, placeholder = "", options = [], min, help = "" } = {}) {
  const attrs = `${required ? " required" : ""}${readonly ? " readonly" : ""}${placeholder ? ` placeholder="${escapeHtml(placeholder)}"` : ""}${min !== undefined ? ` min="${escapeHtml(min)}"` : ""}`;
  const control = type === "textarea"
    ? `<textarea name="${escapeHtml(name)}" rows="4"${attrs}>${escapeHtml(value)}</textarea>`
    : type === "select"
      ? `<select name="${escapeHtml(name)}"${attrs}>${selectOptions(options, value)}</select>`
      : `<input name="${escapeHtml(name)}" type="${escapeHtml(type)}" value="${escapeHtml(value)}"${attrs}>`;
  return `<label class="platform-action-field"><span>${escapeHtml(label)}</span>${control}${help ? `<small>${escapeHtml(help)}</small>` : ""}</label>`;
}

let taskCreationSourceReadFailed = false;
const taskCreationSetupChecks = new Map();
function updateTaskCreationAutomation({ refreshSetup = false } = {}) {
  const host = els.platformActionFields?.querySelector('[data-task-create-automation]');
  if (!host || els.platformActionOverlay.classList.contains('hidden')) return;
  const field = name => els.platformActionForm.elements.namedItem(name)?.value || '';
  const projectId = field('project_id');
  const project = (state.snapshot.projects || []).find(p => String(p.id) === projectId);
  const setupKey = JSON.stringify([currentTaskCreationSettingsKey(), projectId, project?.local_project_id, project?.local_project_path]);
  for (const cachedKey of taskCreationSetupChecks.keys()) {
    if (cachedKey !== setupKey) taskCreationSetupChecks.delete(cachedKey);
  }
  let check = taskCreationSetupChecks.get(setupKey);
  if (project?.local_project_id && project?.local_project_path && (!check || refreshSetup)) {
    if (!check) {
      check = { result: {}, inFlight: false };
      taskCreationSetupChecks.set(setupKey, check);
    }
    const entry = check;
    if (!entry.inFlight) {
      entry.inFlight = true;
      Promise.resolve().then(() => api.checkSetupReadiness({ projectId: project.local_project_id }))
        .then(readiness => { entry.result = readiness || {}; })
        .catch(() => { entry.result = {}; })
        .finally(() => {
          entry.inFlight = false;
          if (taskCreationSetupChecks.get(setupKey) === entry) updateTaskCreationAutomation();
        });
    }
  }
  const hint = taskCreationAutomation({ projectId, taskState: field('state'), executorId: field('executor_id'),
    platform: state.platform, automation: state.snapshot, authentication: state.authentication,
    setup: check?.result || {}, sourceReadFailed: taskCreationSourceReadFailed });
  const html = `<strong class="task-create-automation-badge" data-tone="${hint.tone}">${hint.tone === 'success' ? '✓ ' : ''}${escapeHtml(hint.label)}</strong><p>${escapeHtml(hint.message)}</p>`;
  if (host.innerHTML !== html) host.innerHTML = html;
}

function taskProjectFields(projectId, { executorId = "", fatherId = "", excludedTaskId = "", tags = "", includeFather = true, includeExecutorAutomationHelp = false, taskState = "" } = {}) {
  return `<div class="task-project-fields" data-task-project-fields data-project-id="${escapeHtml(projectId)}">${taskProjectFieldControls(projectId, { executorId, fatherId, excludedTaskId, tags, includeFather, includeExecutorAutomationHelp, taskState })}</div>`;
}

function taskProjectFieldControls(projectId, { executorId = "", fatherId = "", excludedTaskId = "", tags = "", includeFather = true, includeExecutorAutomationHelp = false, taskState = "" } = {}) {
  return [
    platformField("executor_id", "执行人", {
      type: "select",
      value: executorId,
      options: memberSelectOptions(projectId),
      help: ""
    }),
    ...(includeExecutorAutomationHelp ? [`<section class="task-create-automation" data-task-create-automation role="status" aria-live="polite"></section>`] : []),
    ...(includeFather ? [platformField("father_id", "父待办", { type: "select", value: fatherId, options: taskSelectOptions(projectId, excludedTaskId) })] : []),
    taskTagField(projectId, tags)
  ].join("");
}

function bindTaskFormProjectScope(defaultProjectId, initial = {}) {
  const projectSelect = els.platformActionForm.querySelector('[name="project_id"]');
  if (!projectSelect) return;
  const stateSelect = els.platformActionForm.querySelector('[name="state"]');
  const includeExecutorAutomationHelp = initial.includeExecutorAutomationHelp === true;
  const projectInitial = { ...initial };
  delete projectInitial.includeExecutorAutomationHelp;
  const updateExecutorAutomationHelp = () => {
    if (includeExecutorAutomationHelp) updateTaskCreationAutomation();
  };
  const bindExecutorAutomationHelp = () => {
    if (!includeExecutorAutomationHelp) return;
    els.platformActionForm.querySelector('[name="executor_id"]')?.addEventListener("change", updateExecutorAutomationHelp);
    updateExecutorAutomationHelp();
  };
  const renderProjectFields = (projectId) => {
    const host = els.platformActionForm.querySelector("[data-task-project-fields]");
    if (!host) return;
    host.dataset.projectId = projectId;
    host.innerHTML = taskProjectFieldControls(projectId, {
      includeExecutorAutomationHelp,
      taskState: stateSelect?.value || ""
    });
    bindTaskTagManager(projectId);
    bindExecutorAutomationHelp();
  };
  projectSelect.addEventListener("change", () => renderProjectFields(projectSelect.value));
  if (includeExecutorAutomationHelp) stateSelect?.addEventListener("change", updateExecutorAutomationHelp);
  const host = els.platformActionForm.querySelector("[data-task-project-fields]");
  if (host) host.innerHTML = taskProjectFieldControls(defaultProjectId, {
    ...projectInitial,
    includeExecutorAutomationHelp,
    taskState: stateSelect?.value || ""
  });
  bindTaskTagManager(defaultProjectId);
  bindExecutorAutomationHelp();
}

function normalizeTaskFormValues(values, { emptyPriority = "omit" } = {}) {
  if (!values) return null;
  const normalized = { ...values, tags: (Array.isArray(values.tag_ids) ? values.tag_ids : []).join(",") };
  delete normalized.tag_ids;
  if (normalized.priority === "") {
    if (emptyPriority === "null") normalized.priority = null;
    else delete normalized.priority;
  }
  return normalized;
}

function taskTagField(projectId, currentTags = "") {
  const selected = new Set(Array.isArray(currentTags) ? currentTags.map(String) : parseTaskTagIds(currentTags));
  const tags = projectTags(projectId);
  const rows = tags.length
    ? tags.map((tag) => {
        const definition = parseWorkshopTag(tag.name);
        return `<div class="task-tag-row" data-task-tag-row="${escapeHtml(tag.id)}"><label><input name="tag_ids" type="checkbox" value="${escapeHtml(tag.id)}" ${selected.has(String(tag.id)) ? "checked" : ""}><i class="task-tag-dot" style="--task-tag-color:${escapeHtml(definition.cssColor)}"></i><span>${escapeHtml(definition.displayName)}</span></label><span class="row-actions"><button data-task-tag-edit="${escapeHtml(tag.id)}" type="button">编辑</button><button class="danger-action" data-task-tag-delete="${escapeHtml(tag.id)}" type="button">删除</button></span></div>`;
      }).join("")
    : `<div class="empty-state compact">该产品还没有标签，可在下方直接创建。</div>`;
  return `<fieldset class="platform-action-field task-tag-field" data-task-tag-field data-multiple-field="tag_ids" data-project-id="${escapeHtml(projectId)}"><legend>标签</legend><div class="task-tag-list">${rows}</div><div class="task-tag-create"><input data-task-tag-new-name type="text" placeholder="新标签名称" aria-label="新标签名称"><input data-task-tag-new-color type="color" value="#6b7280" aria-label="新标签颜色"><button class="secondary-button" data-task-tag-create type="button">创建并选中</button></div><small>标签属于当前产品；待办保存标签 ID，名称和颜色由 Workshop 标签实体管理。</small></fieldset>`;
}

function bindTaskTagManager(projectId) {
  const field = els.platformActionForm.querySelector("[data-task-tag-field]");
  if (!field || String(field.dataset.projectId) !== String(projectId)) return;
  field.querySelector("[data-task-tag-create]")?.addEventListener("click", () => runAction(() => createTaskFormTag(projectId)));
  field.querySelectorAll("[data-task-tag-edit]").forEach((button) => button.addEventListener("click", () => showTaskTagEditor(projectId, button.dataset.taskTagEdit)));
  field.querySelectorAll("[data-task-tag-delete]").forEach((button) => button.addEventListener("click", () => runAction(() => deleteTaskFormTag(projectId, button.dataset.taskTagDelete))));
}

async function createTaskFormTag(projectId) {
  const field = els.platformActionForm.querySelector("[data-task-tag-field]");
  const input = field?.querySelector("[data-task-tag-new-name]");
  const colorInput = field?.querySelector("[data-task-tag-new-color]");
  const displayName = String(input?.value || "").trim();
  if (!displayName) throw new Error("请输入新标签名称。");
  const selected = selectedTaskTagIds();
  const name = buildWorkshopTagName(displayName, colorInput?.value || "#6b7280");
  const created = await executeManagedAction("tag.create", { project_id: projectId, name }, "标签已创建");
  const createdId = String(created?.id || created?.tag?.id || projectTags(projectId).find((tag) => tag.name === name)?.id || "");
  if (createdId) selected.push(createdId);
  renderTaskTagField(projectId, selected);
}

function showTaskTagEditor(projectId, tagId) {
  const tag = projectTags(projectId).find((item) => String(item.id) === String(tagId));
  const row = [...els.platformActionForm.querySelectorAll("[data-task-tag-row]")].find((item) => String(item.dataset.taskTagRow) === String(tagId));
  if (!tag || !row) return;
  const definition = parseWorkshopTag(tag.name);
  row.innerHTML = `<div class="task-tag-editor"><input data-task-tag-edit-name type="text" value="${escapeHtml(definition.displayName)}" aria-label="标签名称"><input data-task-tag-edit-color type="color" value="${escapeHtml(definition.cssColor)}" aria-label="标签颜色"></div><span class="row-actions"><button data-task-tag-save type="button">保存</button><button data-task-tag-cancel type="button">取消</button></span>`;
  row.querySelector("[data-task-tag-save]").addEventListener("click", () => runAction(() => updateTaskFormTag(projectId, tagId, row)));
  row.querySelector("[data-task-tag-cancel]").addEventListener("click", () => renderTaskTagField(projectId, selectedTaskTagIds()));
  row.querySelector("[data-task-tag-edit-name]")?.focus();
}

async function updateTaskFormTag(projectId, tagId, row) {
  const displayName = String(row.querySelector("[data-task-tag-edit-name]")?.value || "").trim();
  const color = row.querySelector("[data-task-tag-edit-color]")?.value || "#6b7280";
  if (!displayName) throw new Error("标签名称不能为空。");
  const selected = selectedTaskTagIds();
  await executeManagedAction("tag.update", { tag_id: tagId, name: buildWorkshopTagName(displayName, color) }, "标签已更新");
  renderTaskTagField(projectId, selected);
}

async function deleteTaskFormTag(projectId, tagId) {
  const tag = projectTags(projectId).find((item) => String(item.id) === String(tagId));
  if (!tag || !window.confirm(`确定删除标签“${parseWorkshopTag(tag.name).displayName}”吗？`)) return;
  const selected = selectedTaskTagIds().filter((id) => String(id) !== String(tagId));
  await executeManagedAction("tag.delete", { tag_id: tagId }, "标签已删除");
  renderTaskTagField(projectId, selected);
}

function renderTaskTagField(projectId, selectedIds) {
  const current = els.platformActionForm.querySelector("[data-task-tag-field]");
  if (!current) return;
  current.outerHTML = taskTagField(projectId, selectedIds);
  bindTaskTagManager(projectId);
}

function selectedTaskTagIds() {
  return [...els.platformActionForm.querySelectorAll('[name="tag_ids"]:checked')].map((input) => String(input.value));
}

function projectTags(projectId) {
  return (state.platform.tags || []).filter((tag) => String(tag.project_id) === String(projectId));
}

function parseTaskTagIds(value) {
  return String(value || "").split(",").map((id) => id.trim()).filter(Boolean);
}

function parseWorkshopTag(value) {
  const name = String(value || "").trim();
  const match = name.match(/^\[([^\]]+)\]\(#([0-9a-f]{8})\)$/i);
  if (!match) return { displayName: name || "未命名标签", cssColor: "#6b7280" };
  return { displayName: match[1], cssColor: `#${match[2].slice(2)}` };
}

function buildWorkshopTagName(displayName, color) {
  const name = String(displayName || "").trim();
  if (!name || /[\[\]]/.test(name)) throw new Error("标签名称不能为空且不能包含方括号。");
  const hex = String(color || "").replace("#", "").toLowerCase();
  if (!/^[0-9a-f]{6}$/.test(hex)) throw new Error("标签颜色必须是有效的六位十六进制颜色。");
  return `[${name}](#ff${hex})`;
}

async function showInvitationResult(kind, targetName, value) {
  const invitation = value?.invitation && typeof value.invitation === "object" ? value.invitation : value || {};
  const code = String(invitation.invite_code || invitation.code || "");
  const link = String(invitation.invite_link || invitation.link || "");
  const role = String(invitation.role || "member");
  const expiresAt = String(invitation.expires_at || invitation.expired_at || "长期有效");
  const maxUses = String(invitation.max_uses ?? "1");
  const promise = openPlatformAction({
    title: `${kind}已生成 · ${targetName}`,
    lead: "这是创建响应的一次性结果。当前 Workshop 不支持邀请历史、再次查看或撤销。",
    confirmLabel: "我已保存，关闭",
    fields: [`<section class="invitation-result"><div><span>邀请码</span><strong>${escapeHtml(code || "服务未返回")}</strong>${code ? `<button data-copy-invitation="${escapeHtml(code)}" type="button">复制邀请码</button>` : ""}</div>${link ? `<div><span>邀请链接</span><code>${escapeHtml(link)}</code><button data-copy-invitation="${escapeHtml(link)}" type="button">复制链接</button></div>` : ""}<dl><div><dt>目标</dt><dd>${escapeHtml(targetName)}</dd></div><div><dt>角色</dt><dd>${escapeHtml(role)}</dd></div><div><dt>到期</dt><dd>${escapeHtml(expiresAt)}</dd></div><div><dt>使用上限</dt><dd>${escapeHtml(maxUses)}</dd></div></dl><p>邀请不绑定某位成员。请立即复制并通过合适渠道自行转发；接收者需在自己的会话中使用邀请码加入。</p></section>`]
  });
  els.platformActionFields.querySelectorAll("[data-copy-invitation]").forEach((button) => button.addEventListener("click", async () => {
    await navigator.clipboard.writeText(button.dataset.copyInvitation);
    showToast("已复制邀请信息。");
  }));
  await promise;
}

function inviteFields() {
  return [
    platformField("role", "受邀角色", { type: "select", options: roleOptions() }),
    platformField("expires_in", "有效小时数", { type: "number", value: "0", min: 0, help: "0 表示使用服务端的长期邀请语义。" }),
    platformField("max_uses", "最多使用次数", { type: "number", value: "1", min: 1 })
  ];
}

function roleOptions() { return [{ value: "member", label: "Member" }, { value: "admin", label: "Admin" }]; }
function taskStateOptions() { return TASK_STATES.map((value) => ({ value, label: STATE_LABELS[value] || value })); }
function taskPriorityOptions() { return [{ value: "", label: "无优先级" }, { value: "0", label: "最高 · 紧急且重要" }, { value: "1", label: "高 · 优先处理" }, { value: "2", label: "中 · 正常处理" }, { value: "3", label: "低 · 可以延后" }]; }
function workspaceOption(item) { return { value: item.id, label: item.name }; }
function workspaceOptions() { return (state.platform.product_workspaces || []).map(workspaceOption); }
function projectCurrentUserExecutorId(projectId) {
  const value = String((state.platform.product_workspaces || []).find((item) => String(item.id) === String(projectId))?.current_user_id || "").trim();
  const numeric = Number(value);
  return Number.isSafeInteger(numeric) && numeric > 0 ? value : "";
}
function taskCreationDefaultProjectId(projects) {
  return isProductWorkspacePage(state.page) && projects.some((project) => String(project.value) === String(state.selectedProjectId))
    ? state.selectedProjectId
    : projects[0]?.value || "";
}
function organizationOptions() { return (state.platform.organizations || []).map((item) => ({ value: item.id, label: item.name })); }
function memberSelectOptions(projectId = "") { return [{ value: "", label: "未分配" }, ...(state.platform.members || []).filter((item) => !projectId || String(item.project_id) === String(projectId)).map((item) => ({ value: item.user_id, label: executorMemberName(item) }))]; }
function taskSelectOptions(projectId = "", excludedTaskId = "") { return [{ value: "", label: "根待办" }, ...(state.platform.tasks || []).filter((item) => (!projectId || String(item.project_id) === String(projectId)) && String(item.id) !== String(excludedTaskId)).map((item) => ({ value: item.id, label: `${projectId ? "" : `${item.project_name} · `}${item.id} · ${item.title}` }))]; }
function findProject(id) { const value = state.platform.projects.find((item) => String(item.id) === String(id)); if (!value) throw new Error("未找到产品。"); return value; }
function currentOrganizationScope() { return (state.platform.organization_scopes || []).find((item) => String(item.id) === String(state.organizationScopeId)) || null; }
function organizationName(id) { return (state.platform.organization_scopes || []).find((item) => String(item.id) === String(id))?.name || "组织项目"; }
function findOrganization(id) { const value = state.platform.organizations.find((item) => String(item.id) === String(id)); if (!value) throw new Error("未找到组织。"); return value; }
function findOrganizationMember(id, organizationId) { const value = state.platform.organization_members.find((item) => String(item.id) === String(id) && String(item.organization_id) === String(organizationId)); if (!value) throw new Error("未找到组织成员。"); return value; }
function findWorkspace(id) { const value = state.platform.product_workspaces.find((item) => String(item.id) === String(id)) || state.platform.projects.find((item) => String(item.id) === String(id)); if (!value) throw new Error("未找到产品工作区。"); return value; }
function findProjectMember(id, projectId) { const value = (state.platform.project_members || []).find((item) => String(item.id) === String(id) && String(item.project_id) === String(projectId)); if (!value) throw new Error("未找到项目成员。"); return value; }
function findPlatformTask(id) {
  const sources = state.page === "chat" ? state.platform.tasks : [...(state.workQuery.projection?.tasks || []), ...state.platform.tasks];
  const value = sources.find((item) => String(item.id) === String(id));
  if (!value) throw new Error("未找到待办。");
  return value;
}
function findFeedback(id) { const value = state.platform.feedback_v1.find((item) => String(item.id) === String(id)); if (!value) throw new Error("未找到反馈。"); return value; }
function canManagePlatformTask(task) {
  if (task.state !== "in_progress") return true;
  const role = findWorkspace(task.project_id).current_user_role;
  return ["owner", "admin"].includes(role) || isCurrentProjectUser(task.executor_id, projectCurrentUserExecutorId(task.project_id));
}
function servicePriority(value) { const number = Number(value || 0); return number > 0 ? Math.max(0, 100 - number) : 0; }
function workshopTaskPriority(task) {
  const raw = task?.raw?.priority;
  if (raw === null || raw === undefined || raw === "") return "";
  const number = Number(raw);
  return Number.isFinite(number) ? String(number) : String(servicePriority(task?.priority));
}

function renderCommandSyncSummary() {
  const snapshot = state.snapshot;
  const visibleProjects = visibleAutomationProjects();
  const scopedProjects = state.selectedProjectId === "all" ? visibleProjects : visibleProjects.filter((project) => project.id === state.selectedProjectId);
  els.commandSummary.textContent = `${scopedProjects.length} 个项目 · ${scopedProjects.filter((project) => project.participating).length} 个允许自动领取 · ${scopedProjects.filter((project) => project.eligible).length} 个具备执行资格 · ${realtimeStatusLabel(snapshot.realtime)} · 最近同步 ${snapshot.synced_at ? formatTime(snapshot.synced_at) : "尚未完成"}`;
}

function renderCommandCenter() {
  automationDecisionReviews.update();
  const snapshot = state.snapshot;
  renderRecovery(els.recoveryList, (snapshot.recovery_items || []).filter(item => (!item.task_id || !autoWorkspace(item)) && scopedTaskFilter(item)));
  const visibleProjects = visibleAutomationProjects();
  const scopedProjects = state.selectedProjectId === "all" ? visibleProjects : visibleProjects.filter((project) => String(project.id) === state.selectedProjectId);
  const scopedQueue = snapshot.queue.filter(scopedTaskFilter);
  const scopedBlockedPending = (snapshot.blocked_pending_tasks || []).filter(scopedTaskFilter);
  const scopedFeedback = (snapshot.acceptance_feedback_queue || []).filter(scopedTaskFilter);
  els.commandHeading.textContent = state.selectedProjectId === "all" ? "全部项目自动领取态势" : `${currentProject()?.name || "项目"} 自动领取态势`;
  renderCommandSyncSummary();
  els.healthBadge.className = `health-badge ${snapshot.health?.tone === "success" ? "success" : snapshot.health?.tone === "danger" ? "danger" : snapshot.health?.tone === "warning" ? "warning" : ""}`;
  els.healthBadge.textContent = snapshot.health?.label || "待命";
  els.queuePauseButton.textContent = snapshot.queue_paused ? "继续领取" : "暂停领取";
  els.queuePauseButton.disabled = !snapshot.enabled;
  els.acceptanceFeedbackOnlyButton.classList.toggle("is-active", state.acceptanceFeedbackOnly);
  els.acceptanceFeedbackOnlyButton.setAttribute("aria-pressed", String(state.acceptanceFeedbackOnly));
  els.acceptanceFeedbackOnlyButton.textContent = state.acceptanceFeedbackOnly ? "显示全部自动化" : "仅看验收问题";
  els.ordinaryQueueCard.classList.toggle("hidden", state.acceptanceFeedbackOnly);
  els.recentCompletionsCard.classList.toggle("hidden", state.acceptanceFeedbackOnly);

  const runningCount = (snapshot.active_executions || []).filter(scopedTaskFilter).length;
  const humanAttentionCount = snapshot.attention_items.filter(scopedTaskFilter).length;
  const recoveryCount = snapshot.recovery_items.filter(item=>item.freeze_scope==="global" || scopedTaskFilter(item)).length;
  const attentionCount = humanAttentionCount + recoveryCount;
  const metrics = [
    metric("自动领取", snapshot.health?.label || "待命", sourceStatusLabel(snapshot.source_status), snapshot.health?.tone === "success" ? "healthy" : ""),
    metric("待处理事项", attentionCount, humanAttentionCount
      ? `${humanAttentionCount} 项需要人工介入`
      : recoveryCount
        ? `${recoveryCount} 项需要人工恢复自动化`
        : "没有待处理事项", attentionCount ? "attention" : ""),
    metric("运行中", runningCount, runningCount ? `${snapshot.concurrency?.available ?? 0} 个并行槽位可用` : "没有活动任务", runningCount ? "running" : ""),
    ...(!state.acceptanceFeedbackOnly ? [metric("普通待办队列", scopedQueue.length, scopedQueue[0] ? `下一项 ${scopedQueue[0].id}` : scopedBlockedPending.length ? `${scopedBlockedPending.length} 项尚未启用` : "没有可执行任务", scopedBlockedPending.length ? "attention" : "")] : []),
    metric("验收问题队列", scopedFeedback.length, scopedFeedback.length ? `${snapshot.acceptance_feedback_counts?.queued || 0} queued · ${snapshot.acceptance_feedback_counts?.blocked || 0} blocked` : "没有待处理验收问题", scopedFeedback.length ? "running" : "")
  ];
  els.metricGrid.innerHTML = metrics.join("");
  els.metricGrid.classList.toggle("acceptance-only", state.acceptanceFeedbackOnly);
  renderAttention(state.acceptanceFeedbackOnly ? [] : scopedBlockedPending);
  renderCurrentRun(scopedBlockedPending);
  renderQueue(scopedQueue, scopedBlockedPending);
  renderAcceptanceFeedbackQueue(scopedFeedback);
  renderRecentCompletions();
  renderExecutionHistory();
  renderCommandInspector(scopedProjects);
}

function executionActionButtons(item) {
  const button = (action, label) => `<button class="secondary-button" type="button" data-execution-action="${action}" data-execution-history="${escapeHtml(item.history_id)}">${label}</button>`;
  if (item.archived_at) return button("unarchive", "取消归档");
  const live = item.active && ["starting", "running", "continuing", "closeout_running", "closeout_starting", "switching_to_cli"].includes(item.status);
  if (live) return button("stop", "停止执行");
  return (item.status !== "resolved" ? button("resume", "恢复执行") : "")
    + (!["resolved", "cancelled"].includes(item.status) ? button("cancel", "取消执行") : "")
    + (!item.active && ["stopped", "cancelled", "resolved"].includes(item.status) ? button("archive", "归档") : "");
}

function wireExecutionActions(host) {
  host.querySelectorAll("[data-execution-action]").forEach(button => button.addEventListener("click", () => runAction(async () => {
    const item = (state.snapshot.execution_history || []).find(item => item.history_id === button.dataset.executionHistory);
    if (!item) throw new Error("执行已变化，请刷新后重试。");
    button.disabled = true;
    try {
      if (button.dataset.executionAction === "resume") return await openAutoChat(item);
      if (button.dataset.executionAction === "stop") await api.stopAutomationRun({ execution_id: item.execution_id });
      else await api.manageAutomationExecution({ history_id: item.history_id, action: button.dataset.executionAction });
      await refreshSnapshot();
    } finally { button.disabled = false; }
  })));
}

function renderExecutionHistory() {
  if (!els.executionHistoryList) return;
  const items = (state.snapshot.execution_history || []).filter(scopedTaskFilter)
    .filter(item => !state.acceptanceFeedbackOnly || item.feedback_id)
    .filter(item => els.showArchivedExecutions.checked || !item.archived_at);
  const labels = { stopped: "已停止", cancelled: "已取消", resolved: "已解决", blocked: "已阻塞", recovery: "需要恢复", queued: "排队中", running: "运行中", awaiting_human: "等待人工", external_wait: "等待外部结果" };
  const html = items.length ? items.map(item => `<article class="execution-history-item"><div><strong>${escapeHtml(item.title || item.task_title)}</strong><p>${escapeHtml(labels[item.status] || item.status)}${item.archived_at ? " · 已归档" : ""} · ${escapeHtml(item.task_id)}${item.progress ? ` · ${escapeHtml(item.progress)}` : ""}</p></div><div class="execution-history-actions"><button class="text-button" data-history-open="${escapeHtml(item.history_id)}" type="button">查看对话</button>${executionActionButtons(item)}</div></article>`).join("") : `<div class="empty-state">当前范围没有执行历史。</div>`;
  if (els.executionHistoryList._renderedMarkup === html) return;
  els.executionHistoryList._renderedMarkup = html;
  els.executionHistoryList.innerHTML = html;
  wireExecutionActions(els.executionHistoryList);
  els.executionHistoryList.querySelectorAll("[data-history-open]").forEach(button => button.addEventListener("click", () => runAction(async () => {
    const item = (state.snapshot.execution_history || []).find(item => item.history_id === button.dataset.historyOpen);
    if (!item) throw new Error("执行已变化，请刷新后重试。");
    const task = state.snapshot.tasks.find(task => String(task.id) === String(item.task_id));
    await openWorkbench("review", item.run_id, { task, feedbackId: item.feedback_id || "", historyId: item.history_id });
  })));
}

function renderAcceptanceFeedbackQueue(items) {
  els.feedbackQueueSummary.textContent = `${items.length} 项`;
  if (!items.length) {
    els.feedbackQueueTable.innerHTML = `<div class="empty-state">当前范围没有待处理验收问题。</div>`;
    return;
  }
  els.feedbackQueueTable.innerHTML = `<table class="data-table"><colgroup><col style="width:42px"><col><col style="width:110px"><col style="width:150px"><col style="width:110px"></colgroup><thead><tr><th>#</th><th>问题</th><th>来源待办</th><th>进展</th><th>状态</th></tr></thead><tbody>${items.map((item) => `<tr data-feedback-id="${escapeHtml(item.feedback_id)}" data-feedback-task="${escapeHtml(item.source_task_id)}"><td class="queue-number">${item.queue_position}</td><td class="task-title-cell">${escapeHtml(item.original_feedback)}</td><td>${escapeHtml(item.source_task_id)}</td><td>${escapeHtml(item.progress)}</td><td><span class="status-pill ${feedbackTone(item.status)}">${escapeHtml(item.status)}</span></td></tr>`).join("")}</tbody></table>`;
  els.feedbackQueueTable.querySelectorAll("[data-feedback-id]").forEach((row) => {
    wireSelectableRow(row);
    row.addEventListener("click", () => {
      const item = items.find((entry) => entry.feedback_id === row.dataset.feedbackId);
      const task = state.snapshot.tasks.find((entry) => String(entry.id) === String(row.dataset.feedbackTask));
      if (item?.current_run_id || item?.source_run_id) openWorkbench("review", item.current_run_id || item.source_run_id, { task, feedbackId: item.feedback_id });
      else openTaskBrowser(task?.state || "completed", task?.id || row.dataset.feedbackTask);
    });
  });
}

function renderAttention(blockedPendingTasks = []) {
  const guidance = deriveAutomationGuidance({
    automation: state.snapshot,
    platform: state.platform,
    selectedProjectId: state.selectedProjectId
  });
  if (guidance.kind !== "human_attention") {
    const button = guidance.action_id ? `<button class="${guidance.tone === "info" ? "secondary-button" : "primary-button"}" data-automation-guidance-action="${escapeHtml(guidance.action_id)}" type="button">${escapeHtml(guidance.action_label)}</button>` : "";
    els.attentionHost.innerHTML = `<div class="attention-strip ${guidance.kind === "unknown" ? "danger" : guidance.tone === "info" ? "is-ready" : ""}"><span>${guidance.kind === "empty" || guidance.kind === "queue_ready" ? "✓" : "!"}</span><div class="attention-copy"><strong>${escapeHtml(guidance.title)}</strong><p>${escapeHtml(guidance.reason)}</p>${guidance.responsibility === "project_admin" ? `<small>责任角色：Project owner / admin。当前页面不展示必然失败的按钮。</small>` : ""}</div>${button}</div>`;
    els.attentionHost.querySelector("[data-automation-guidance-action]")?.addEventListener("click", () => runAction(() => performGuidanceAction(guidance)));
    return;
  }
  const attention = state.snapshot.attention_items.find(scopedTaskFilter);
  const recovery = state.snapshot.recovery_items.find(item=>item.task_id && autoWorkspace(item) && scopedTaskFilter(item));
  const blocked = blockedPendingTasks.find((task) => task.eligibility_code === "project_not_participating") || blockedPendingTasks[0];
  if (!attention && !recovery && state.snapshot.enabled && blocked) {
    const project = state.snapshot.projects.find((item) => String(item.id) === String(blocked.project_id));
    const canEnable = blocked.eligibility_code === "project_not_participating" && project?.local_project_id;
    els.attentionHost.innerHTML = `<div class="attention-strip"><span>!</span><div class="attention-copy"><strong>${blockedPendingTasks.length} 项待处理尚不可领取</strong><p>${escapeHtml(blocked.eligibility_reason)}；${escapeHtml(project?.name || blocked.project_name || blocked.project_id)} 不会进入自动领取队列。</p></div>${canEnable ? `<button id="enableBlockedProjectButton" class="primary-button" type="button">允许此项目自动领取</button>` : `<button id="configureBlockedProjectButton" class="primary-button" type="button">配置项目</button>`}</div>`;
    const button = document.getElementById(canEnable ? "enableBlockedProjectButton" : "configureBlockedProjectButton");
    button.addEventListener("click", () => runAction(async () => {
      if (canEnable) {
        await api.setProjectParticipation(project.id, true);
        await refreshSnapshot({ quiet: true, afterMutation: true });
        showToast("已允许此项目自动领取");
        return;
      }
      productWorkspace.openDetails('command', '运行与项目详情', () => document.getElementById("automationDetailButton"));
      els.projectBindingList.scrollIntoView({ behavior: "smooth", block: "center" });
    }));
    return;
  }
  if (!attention && !recovery && state.snapshot.recovery_items.some(item=>!item.task_id || !autoWorkspace(item))) {els.attentionHost.replaceChildren();return;}
  if (!attention && !recovery) {
    els.attentionHost.innerHTML = `<div class="attention-strip"><span>✓</span><div class="attention-copy"><strong>当前无需处理</strong><p>Chat 保持按需隐藏，自动化可以继续运行。</p></div></div>`;
    return;
  }
  if (recovery) {
    els.attentionHost.innerHTML = `<div class="attention-strip danger"><span>!</span><div class="attention-copy"><strong>${escapeHtml(RECOVERY_LABELS[recovery.type] || "需要恢复")}</strong><p>${escapeHtml(recovery.message)}</p></div><button id="openRecoveryButton" class="primary-button" type="button">打开 Auto 对话</button></div>`;
    document.getElementById("openRecoveryButton").addEventListener("click", () => runAction(()=>openAutoChat(recovery)));
    return;
  }
  els.attentionHost.innerHTML=`<div class="attention-strip"><div class="attention-copy"><strong>${escapeHtml(attention.reason || '等待处理')}</strong><p>${escapeHtml(attention.question || '')}</p></div><button id="openAttentionButton" class="primary-button" type="button">打开 Auto 对话</button></div>`;
  document.getElementById("openAttentionButton").onclick=()=>runAction(()=>openAutoChat(attention));
}

function renderCurrentRun(blockedPendingTasks = []) {
  const executions = (state.snapshot.active_executions || []).filter(scopedTaskFilter);
  const active = state.snapshot.active_task;
  const run = state.snapshot.active_run;
  const activeInScope = activeExecutionMatchesSelectedProject(active);
  const executionSelector = executions.length > 1 || (executions.length > 0 && !activeInScope)
    ? `<div class="execution-lane-list automation-scroll" role="region" aria-label="活动项目执行" tabindex="0">${executions.map(execution => `<button class="execution-lane ${execution.execution_id === state.snapshot.selected_execution_id ? "is-active" : ""}" data-automation-execution="${escapeHtml(execution.execution_id)}" type="button"><span><strong>${escapeHtml(projectName(execution.project_id))}</strong><small>${escapeHtml(taskDisplayTitle(execution.task_title, execution.task_id))}</small></span><em>${escapeHtml(automationPhaseLabel(execution.phase))}</em></button>`).join("")}</div>`
    : "";
  if (!activeInScope) {
    const stopped = [...(state.snapshot.stopped_executions || [])].reverse().find(scopedTaskFilter);
    els.currentRunPanel.innerHTML = executionSelector || (stopped
      ? `<div class="run-empty"><div><strong>执行已停止</strong><p>${escapeHtml(taskDisplayTitle(stopped.task_title, stopped.task_id))}</p><p>${escapeHtml(stopped.execution_outcome?.reason || "已保留未完成事项。")}</p><small>待办状态保持不变；请在下方“执行历史与恢复”中恢复原执行。</small></div></div>`
      : `<div class="run-empty"><div><strong>没有活动任务</strong><p>${state.snapshot.queue.some(scopedTaskFilter) ? "自动化将从下一队列领取一项任务。" : blockedPendingTasks.length ? "存在待处理任务，但项目尚未满足自动执行条件。" : "同步后继续监听待处理任务。"}</p></div></div>`);
    els.currentRunActions.innerHTML = "";
    delete els.currentRunActions.dataset.renderKey;
    return;
  }
  const phases = runtimeStages(active.phase, run);
  const executionRef = active.case_id || active.run_id || "等待 Runtime 启动";
  const externalDependency = ["waiting_external", "awaiting_human"].includes(active.phase) && active.intervention_kind === "external_dependency";
  const externalDependencyNotice = externalDependency
    ? `<div class="empty-state"><strong>等待外部结果</strong><br>${escapeHtml(active.intervention_reason || "存在 Automation 无法自行完成的外部依赖。")}${active.intervention_resume_condition ? `<br><small>恢复条件：${escapeHtml(active.intervention_resume_condition)}</small>` : ""}</div>`
    : "";
  els.currentRunPanel.innerHTML = `${executionSelector}<div class="run-heading"><div><h3>${escapeHtml(taskDisplayTitle(active.task_title, active.task_id))}</h3><p>${escapeHtml(projectName(active.project_id))} · ${escapeHtml(active.workspace_key || active.local_project_id || "未绑定工作区")} · ${escapeHtml(executionRef)}</p></div><span class="status-pill in_progress">${escapeHtml(automationPhaseLabel(active.phase))}</span></div><div class="stage-grid">${phases.map((phase) => `<div class="stage-item ${phase.state}">${escapeHtml(phase.label)}</div>`).join("")}</div>${externalDependencyNotice}`;
  const actionMode = active.phase === "cli_handoff" ? "cli" : active.phase === "switching_to_cli" ? "switching" : ["starting", "running", "continuing"].includes(active.phase) ? "running" : externalDependency ? "external" : "review";
  const actionKey = JSON.stringify([active.execution_id || active.task_id, actionMode]);
  if (els.currentRunActions.dataset.renderKey === actionKey) return;
  els.currentRunActions.dataset.renderKey = actionKey;
  if (active.phase === "cli_handoff") {
    els.currentRunActions.innerHTML = `<button id="reviewRunButton" class="text-button" type="button">查看对话</button><button id="reopenCliButton" class="text-button" type="button">重新打开终端</button><button id="resumeRuntimeButton" class="primary-button" type="button">恢复自动执行</button>`;
  } else if (active.phase === "switching_to_cli") {
    els.currentRunActions.innerHTML = `<button id="reviewRunButton" class="text-button" type="button">查看对话</button><button class="secondary-button" type="button" disabled>正在安全切换…</button>`;
  } else if (["starting", "running", "continuing"].includes(active.phase)) {
    els.currentRunActions.innerHTML = `<button id="reviewRunButton" class="text-button" type="button">查看对话</button><button id="handoffCliButton" class="primary-button" type="button">切换到 Codex CLI</button><button id="stopRunButton" class="secondary-button" type="button">停止当前运行</button>`;
  } else if (externalDependency) {
    els.currentRunActions.innerHTML = `<button id="reviewRunButton" class="text-button" type="button">查看对话</button><button id="confirmExternalDependencyButton" class="primary-button" type="button">已处理，重新检查</button>`;
  } else {
    els.currentRunActions.innerHTML = `<button id="reviewRunButton" class="text-button" type="button">查看对话</button>`;
  }
  document.getElementById("reviewRunButton").addEventListener("click", () => runAction(() => openWorkbench("review")));
  document.getElementById("handoffCliButton")?.addEventListener("click", () => runAction(async () => {
    await api.handoffAutomationToCli({ execution_id: state.snapshot.selected_execution_id });
    await refreshSnapshot();
  }));
  document.getElementById("reopenCliButton")?.addEventListener("click", () => runAction(async () => {
    await api.reopenAutomationCli({ execution_id: state.snapshot.selected_execution_id });
    await refreshSnapshot();
  }));
  document.getElementById("resumeRuntimeButton")?.addEventListener("click", () => runAction(async () => {
    await api.resumeAutomationRuntime({ execution_id: state.snapshot.selected_execution_id });
    await refreshSnapshot();
  }));
  document.getElementById("confirmExternalDependencyButton")?.addEventListener("click", () => runAction(async () => {
    await api.confirmAutomationExternalDependency({ execution_id: state.snapshot.selected_execution_id });
    await refreshSnapshot();
  }));
  document.getElementById("stopRunButton")?.addEventListener("click", () => runAction(async () => {
    if (!window.confirm("停止请求会在安全停止点中断 Runtime，远端任务仍保持进行中。继续吗？")) return;
    await api.stopAutomationRun({ execution_id: state.snapshot.selected_execution_id });
    await refreshSnapshot();
    showPage("command");
  }));
}

function renderQueue(queue, blockedPendingTasks = []) {
  if (queue.length === 0) {
    els.queueTable.innerHTML = `<div class="empty-state">${blockedPendingTasks.length ? `${blockedPendingTasks.length} 项待处理被项目执行条件阻止，请先完成上方提示。` : "当前范围没有符合资格的待处理任务。"}</div>`;
    return;
  }
  els.queueTable.innerHTML = `<table class="data-table"><colgroup><col style="width:42px"><col><col style="width:130px"><col style="width:76px"><col style="width:100px"></colgroup><thead><tr><th>#</th><th>任务</th><th>项目</th><th>优先级</th><th>状态</th></tr></thead><tbody>${queue.slice(0, 8).map((task) => `<tr data-queue-task="${escapeHtml(task.id)}"><td class="queue-number">${task.queue_position}</td><td class="task-title-cell">${escapeHtml(displayTaskTitle(task))}</td><td>${escapeHtml(task.project_name)}</td><td>${formatPriority(task.priority)}</td><td><span class="status-pill pending">待处理</span></td></tr>`).join("")}</tbody></table>`;
  els.queueTable.querySelectorAll("[data-queue-task]").forEach((row) => {
    wireSelectableRow(row);
    row.addEventListener("click", () => openTaskBrowser("pending", row.dataset.queueTask));
  });
}

function renderRecentCompletions() {
  const items = state.snapshot.recent_completions.filter(scopedTaskFilter).slice(0, 5);
  const html = items.length ? items.map((item) => `<button class="completion-item" data-completion-run="${escapeHtml(item.run_id)}" type="button"><span><strong>${escapeHtml(taskDisplayTitle(item.title, item.task_id))}</strong><small>${escapeHtml(item.project_id)} · ${formatDateTime(item.completed_at)}</small></span><span class="status-pill completed">已完成</span></button>`).join("") : `<div class="empty-state">暂无由自动化完成的任务。</div>`;
  if (els.recentCompletions._renderedMarkup === html) return;
  els.recentCompletions._renderedMarkup = html;
  els.recentCompletions.innerHTML = html;
  els.recentCompletions.querySelectorAll("[data-completion-run]").forEach((button) => button.addEventListener("click", () => {
    const completion = state.snapshot.recent_completions.find((item) => item.run_id === button.dataset.completionRun);
    const task = state.snapshot.tasks.find((item) => String(item.id) === String(completion?.task_id));
    openWorkbench("review", button.dataset.completionRun, { task });
  }));
}

function renderCommandInspector(projects) {
  const snapshot = state.snapshot;
  els.projectSourceSummary.innerHTML = factRows([
    ["任务源", sourceStatusLabel(snapshot.source_status)],
    ["实时连接", realtimeStatusLabel(snapshot.realtime)],
    ["请求冷却", syncCooldownLabel(snapshot)],
    ["认证用户", snapshot.user?.name || "未确认"],
    ["远端项目", String(projects.length)],
    ["数据更新时间", snapshot.synced_at ? formatDateTime(snapshot.synced_at) : "尚未同步"]
  ]);
  els.executionBoundary.innerHTML = factRows([
    ["自动领取总闸", snapshot.enabled ? snapshot.queue_paused ? "已开启 · 暂停领取" : "已开启" : "已关闭"],
    ["活动执行", String(snapshot.active_executions?.length || 0)],
    ["当前选择", snapshot.active_task?.task_id || "无"],
    ["当前责任方", snapshot.attention_items.length
      ? snapshot.active_task?.intervention_kind === "external_dependency" ? "Human · 外部依赖" : "Human"
      : snapshot.recovery_items.length
        ? "Human · 恢复自动化"
      : snapshot.active_task?.phase === "cli_handoff"
        ? "Human · Codex CLI"
        : snapshot.active_task?.phase === "remote_completion_pending"
          ? "Automation Coordinator / 任务源"
          : snapshot.active_task ? "Runtime" : "Automation Coordinator"],
    ["并发边界", `${snapshot.concurrency?.active || 0} / ${snapshot.concurrency?.limit || 3} 工作区槽位；同工作区串行`]
  ]);
  els.projectBindingList.innerHTML = projects.length ? projects.map((project) => {
    const options = [
      `<option value="">未绑定</option>`,
      ...snapshot.local_projects.map((local) => `<option value="${escapeHtml(local.id)}" ${local.id === project.local_project_id ? "selected" : ""}>${escapeHtml(local.name)}</option>`),
      `<option value="__add_local_project__">＋ 添加本地项目…</option>`
    ].join("");
    const readinessLabel = project.source_status === "healthy"
      ? project.supplemental_status === "degraded" ? "已具备资格 · 标签同步降级" : "已具备资格"
      : project.source_status === "syncing" ? "正在恢复任务"
        : project.source_status === "error" ? "任务同步异常"
          : "任务尚未就绪";
    const qualification = !project.local_project_id ? "先绑定工作区" : project.participating ? readinessLabel : "尚未允许";
    return `<div class="binding-row" data-binding-project="${escapeHtml(project.id)}"><strong>${escapeHtml(project.name)}</strong><select aria-label="${escapeHtml(project.name)} 本地工作区">${options}</select><label class="participation-row"><input type="checkbox" ${project.participating ? "checked" : ""} ${project.local_project_id ? "" : "disabled"}>允许自动领取 · ${escapeHtml(qualification)}</label></div>`;
  }).join("") : `<div class="empty-state">同步后可绑定远端项目。</div>`;
  els.projectBindingList.querySelectorAll("[data-binding-project]").forEach((row) => {
    const remoteId = row.dataset.bindingProject;
    const select = row.querySelector("select");
    const checkbox = row.querySelector("input[type=checkbox]");
    select.addEventListener("change", () => runAction(async () => {
      let localProjectId = select.value;
      if (localProjectId === "__add_local_project__") {
        select.value = projects.find((project) => String(project.id) === remoteId)?.local_project_id || "";
        const localProject = await api.pickProject();
        if (!localProject) return;
        localProjectId = localProject.id;
      }
      await api.bindAutomationProject(remoteId, localProjectId);
      if (localProjectId) showToast("已绑定本地目录");
      await refreshSnapshot();
      if (localProjectId) await checkSetupReadinessForSelection(localProjectId, { presentSetup: false });
    }));
    checkbox.addEventListener("change", () => runAction(async () => {
      await api.setProjectParticipation(remoteId, checkbox.checked);
      await refreshSnapshot();
    }));
  });
}

function renderSyncStatusText() {
  els.taskSnapshotTime.textContent = `${state.snapshot.synced_at ? `数据更新 ${formatDateTime(state.snapshot.synced_at)}` : "尚未同步"} · ${realtimeStatusLabel(state.snapshot.realtime)} · ${syncCooldownLabel(state.snapshot)}`;
}

function renderTaskBrowser() {
  els.taskBrowserHeading.textContent = STATE_LABELS[state.selectedState];
  els.taskBrowserSummary.textContent = `${currentProject()?.name || "全部项目"} · ${state.snapshot.tasks.filter(scopedTaskFilter).length} 项 · 选择只改变观察范围`;
  renderSyncStatusText();
  els.taskFilterInput.value = state.taskFilter;
  renderTaskTable();
  renderTaskInspector();
}

function renderTaskTable() {
  const tasks = state.snapshot.tasks.filter(scopedTaskFilter).filter((task) => !state.taskFilter || `${task.content} ${task.project_name} ${task.id}`.toLowerCase().includes(state.taskFilter));
  if (!tasks.length) {
    els.taskTable.innerHTML = `<div class="empty-state">当前筛选没有${STATE_LABELS[state.selectedState]}任务。</div>`;
    return;
  }
  els.taskTable.innerHTML = `<table class="data-table"><colgroup><col style="width:90px"><col><col style="width:130px"><col style="width:96px"><col style="width:86px"></colgroup><thead><tr><th>任务</th><th>内容</th><th>项目</th><th>更新时间</th><th>状态</th></tr></thead><tbody>${tasks.map((task) => `<tr class="${String(task.id) === String(state.selectedTaskId) ? "selected" : ""}" data-task-id="${escapeHtml(task.id)}"><td>${escapeHtml(task.id)}</td><td class="task-title-cell">${escapeHtml(displayTaskTitle(task))}</td><td>${escapeHtml(task.project_name)}</td><td>${formatTime(task.updated_at || task.state_changed_at)}</td><td><span class="status-pill ${task.state}">${escapeHtml(task.state_label)}</span></td></tr>`).join("")}</tbody></table>`;
  els.taskTable.querySelectorAll("[data-task-id]").forEach((row) => {
    wireSelectableRow(row, { selected: String(row.dataset.taskId) === String(state.selectedTaskId) });
    row.addEventListener("click", () => {
      state.selectedTaskId = row.dataset.taskId;
      renderTaskTable();
      renderTaskInspector();
    });
  });
}

function renderTaskInspector() {
  const task = selectedTask();
  if (!task) {
    els.taskInspector.innerHTML = `<div class="empty-state">选择任务查看详情与允许操作。</div>`;
    return;
  }
  const feedbackItems = task.acceptance_feedback_items || [];
  const acceptanceFeedback = task.state === "completed" ? `<section class="acceptance-feedback-panel"><div class="section-title-row"><div><h3>验收问题与进展</h3><p>${feedbackItems.length} 项验收问题</p></div></div><div class="acceptance-feedback-list">${feedbackItems.length ? feedbackItems.map((item) => `<button class="acceptance-feedback-item" data-task-feedback="${escapeHtml(item.feedback_id)}" type="button"><span><strong>${escapeHtml(item.original_feedback)}</strong><small>${escapeHtml(item.feedback_id)} · ${escapeHtml(item.progress)}</small></span><span class="status-pill ${feedbackTone(item.status)}">${escapeHtml(item.status)}</span></button>`).join("") : `<div class="empty-state compact">尚未发现验收问题。</div>`}</div><label class="acceptance-feedback-composer"><span>提出验收问题</span><textarea id="acceptanceFeedbackInput" rows="3" placeholder="描述验收中发现的问题…"></textarea><small>待办保持已完成；问题进入 Automation 独立队列并复用同一 Agent 对话。</small><button id="submitAcceptanceFeedbackButton" class="primary-button" type="button">提出验收问题</button></label></section>` : task.state === "accepted" ? `<section class="acceptance-feedback-panel acceptance-clear"><div class="section-title-row"><div><h3>验收通过</h3><p>当前没有待处理的验收问题</p></div></div><div class="empty-state compact">该待办已验收，不再接受新的验收问题。</div></section>` : "";
  els.taskInspector.innerHTML = `<h2>待办 ${escapeHtml(task.id)}</h2><p>${escapeHtml(task.content || "没有补充内容")}</p><span class="status-pill ${task.state}">${escapeHtml(task.state_label)}</span>${factRows([
    ["任务标识", task.id],
    ["所属项目", task.project_name],
    ["本地工作区", task.local_project_path || "未绑定"],
    ["自动执行资格", task.eligible ? `队列第 ${task.queue_position} 项` : task.eligibility_reason || "不适用于当前状态"],
    ["服务器版本", task.version || "未提供"]
  ])}<div id="taskActions" class="task-actions"></div>${acceptanceFeedback}`;
  const actions = taskActions(task);
  document.getElementById("taskActions").innerHTML = actions.map((action) => `<button class="${action.primary ? "primary-button" : "secondary-button"}" data-task-action="${action.id}" type="button">${action.label}</button>`).join("");
  document.getElementById("taskActions").querySelectorAll("[data-task-action]").forEach((button) => button.addEventListener("click", () => runAction(() => executeTaskAction(task, button.dataset.taskAction))));
  els.taskInspector.querySelectorAll("[data-task-feedback]").forEach((button) => button.addEventListener("click", () => {
    const item = feedbackItems.find((entry) => entry.feedback_id === button.dataset.taskFeedback);
    if (item) openWorkbench("review", item.current_run_id || item.source_run_id, { task, feedbackId: item.feedback_id });
  }));
  document.getElementById("submitAcceptanceFeedbackButton")?.addEventListener("click", () => runAction(async () => {
    const input = document.getElementById("acceptanceFeedbackInput");
    const message = input.value.trim();
    if (!message) throw new Error("请先描述验收问题。");
    const key = globalThis.crypto?.randomUUID?.() || `${task.id}-${Date.now()}`;
    await api.submitAcceptanceFeedback({ taskId: task.id, message, idempotencyKey: key });
    input.value = "";
    await refreshSnapshot();
  }));
}

async function executeTaskAction(task, action) {
  if (action === "review") {
    const completion = state.snapshot.recent_completions.find((item) => String(item.task_id) === String(task.id));
    return openWorkbench("review", completion?.run_id || "", { task });
  }
  const transition = taskActionTransition(task, action);
  if (!transition) return;
  if (["cancel", "block", "resume"].includes(action) && !window.confirm(`确认将任务 ${task.id} 更新为${STATE_LABELS[transition[0]]}？`)) return;
  await api.updateAutomationTaskState({ taskId: task.id, state: transition[0], expectedState: transition[1] });
  await refreshSnapshot();
}

async function executeWorkTaskAction(task, automationTask, workspace, action) {
  if (action === "review") {
    if (task.state === "in_progress") {
      const target = workInspectorRuntimeNavigation(task, automationTask, workspace);
      if (target.destination === "recovery") return openAutoChat({...task,task_id:task.id,local_project_id:workspace?.local_project_id});
      state.snapshot = await api.selectAutomationExecution(target.execution.execution_id);
      return openWorkbench("review", target.execution.run_id || "", { task: automationTask || task });
    }
    if (!automationTask) return;
    return executeTaskAction(automationTask, action);
  }
  const transition = taskActionTransition(task, action);
  if (!transition) return;
  if (["cancel", "block", "resume"].includes(action) && !window.confirm(`确认将任务 ${task.id} 更新为${STATE_LABELS[transition[0]]}？`)) return;
  const acceptanceSelection = action === "accept" ? workAcceptanceSelectionTarget(task.id) : "";
  const acceptanceSelectionIntentEpoch = action === "accept" ? state.platformTaskSelectionIntentEpoch : 0;
  const acceptanceSelectionContextEpoch = action === "accept" ? state.platformTaskSelectionContextEpoch : 0;
  const result = await executeManagedAction("task.update", {
    task_id: task.id,
    state: transition[0],
    expected_state: transition[1]
  }, `待办状态已更新为${STATE_LABELS[transition[0]] || transition[0]}`, { refresh: action !== "accept" });
  if (action === "accept" && acceptanceSelectionContextEpoch !== state.platformTaskSelectionContextEpoch) return result;
  if (action === "accept") {
    state.selectedPlatformTaskId = completedAcceptanceSelectionAfterSuccess({
      currentSelectedTaskId: state.selectedPlatformTaskId,
      adjacentTaskId: acceptanceSelection,
      acceptanceSelectionIntentEpoch,
      currentSelectionIntentEpoch: state.platformTaskSelectionIntentEpoch
    });
    await refreshWorkQuery().catch((error) => showToast(`待办已验收，但列表刷新失败：${error?.message || String(error)}`));
  }
  return result;
}

function workAcceptanceSelectionTarget(taskId) {
  const tasksById = new Map((state.workQuery.projection?.tasks || []).map((task) => [String(task.id), task]));
  const orderedVisibleTasks = [...els.platformWorkTable.querySelectorAll("[data-platform-task-select]")]
    .map((row) => tasksById.get(String(row.dataset.platformTaskSelect)))
    .filter(Boolean);
  return nextCompletedAcceptanceTaskId(orderedVisibleTasks, taskId);
}

function autoWorkspace(item) {
  return item.local_project_id || state.platform.product_workspaces?.find(p => String(p.id) === String(item.project_id))?.local_project_id || state.snapshot.projects?.find(p => p.local_project_id === item.workspace_key)?.local_project_id;
}

async function openAutoChat(item) {
  const owner=item && executionItems(state.snapshot).find(row=>item.execution_id && row.execution_id===item.execution_id);
  if(item)item={...owner,...item};
  if(!item?.task_id || !autoWorkspace(item)) {
    showPage('command');
    if(item?.task_id)showToast("请先绑定待办所属的本地工作区。");
    els.recoveryList.scrollIntoView({block:'nearest'});
    return;
  }
  const opening=++taskChatOpenVersion;
  await chatStateCoordinator.flushDraft();
  if (opening !== taskChatOpenVersion) return;
  const known = chatState().snapshot.sessions.find(s => s.id === item.session_id &&
    s.project_id === autoWorkspace(item) && String(s.task_id) === String(item.task_id) &&
    (!s.remote_project_id || String(s.remote_project_id) === String(item.project_id)));
  const result = known ? { session_id: known.id } : await api.chatNativeOpen({
    project_id: autoWorkspace(item), task_id: String(item.task_id),
    ...(item.session_id ? { existing_only: true, remote_project_id: String(item.project_id) } : {})
  });
  if (item.session_id && result.session_id !== item.session_id) throw Error('执行会话已变化，请刷新后重试。');
  if(opening!==taskChatOpenVersion)return;
  await chatStateCoordinator.selectSession(result.session_id);
  if(opening!==taskChatOpenVersion)return;
  chatTaskPanelMode='detail';
  globalThis.arcorbitChatFiles?.showChat();
  const selected = selectedChatSession();
  if (selected?.id !== result.session_id || selected.project_id !== autoWorkspace(item)
      || String(selected.task_id) !== String(item.task_id)) throw Error('执行会话与当前工作区不匹配。');
  const target={...item,session_id:result.session_id,run:item.active_run || null};
  autoChatListProject = String(item.project_id || item.source_project_id || state.selectedProjectId);
  showPage('chat',target);
  if(target.run_id){
    const detail=await api.runActivitySnapshot(target.run_id);
    if(autoChatTarget===target && detail?.run?.id===target.run_id){target.run=detail.run;renderAutoChat();}
  }
}

function renderAutoChat() {
  if(!autoChatTarget){conversationOverview.render();renderChatAutoHistory();return;}
  if(state.page!=='chat')return;
  const workspace=els.chatView.querySelector('.chat-workspace');
  if(els.autoChatDetails.parentElement!==workspace)workspace.insertBefore(els.autoChatDetails,els.chatView.querySelector('.chat-main'));
  els.autoChatDetails.hidden=false;
  const snapshot=state.snapshot;
  const rows=executionItems(snapshot);
  const current = rows.find(row => (autoChatTarget.execution_id && row.execution_id === autoChatTarget.execution_id) || (autoChatTarget.history_id && row.history_id === autoChatTarget.history_id)) || autoChatTarget;
  const needsAction=row=>[...(snapshot.attention_items||[]),...(snapshot.recovery_items||[])].some(item=>belongsToAutoChat(item,row));
  const projects = visibleAutomationProjects();
  const options = projects.map(project => `<option value="${escapeHtml(project.id)}">${escapeHtml(project.name || project.id)}</option>`).join('');
  if (els.autoChatProject._options !== options) {
    els.autoChatProject.innerHTML = options;
    els.autoChatProject._options = options;
  }
  if (!projects.some(project => String(project.id) === autoChatListProject)) autoChatListProject = String(projects[0]?.id || "");
  els.autoChatProject.value = autoChatListProject;
  const html = rows.filter(row => String(row.project_id || row.source_project_id) === autoChatListProject && (!els.autoChatFilter.checked || needsAction(row))).map(row => {
    const title = taskDisplayTitle(row.task_title || row.title, row.task_id);
    const status = automationPhaseLabel(row.phase || row.status);
    const description = escapeHtml(`#${row.task_id} · ${title} · ${status}`);
    return `<button type="button" data-auto-chat-key="${escapeHtml(row.execution_id || row.history_id)}" aria-current="${row === current}" title="${description}" aria-label="${description}"><strong>${escapeHtml(title)}</strong><small>${escapeHtml(status)}</small></button>`;
  }).join('') || `<p class="empty-state">${els.autoChatFilter.checked ? '当前项目没有需要处理的执行' : '当前项目暂无执行记录'}</p>`;
  if(els.autoChatRows._html!==html){els.autoChatRows.innerHTML=html;els.autoChatRows._html=html;}
  const run=autoChatTarget.run?.id===current.run_id ? autoChatTarget.run : current.active_run;
  renderAutoExecutionDetails(current,run,snapshot.recovery_items,snapshot.attention_items);
}

function renderChatAutoHistory() {
  const page=conversationOverview.active();
  if(page?.kind!=='auto' || autoChatTarget)return;
  if(els.autoChatDetails.parentElement!==els.chatAutoPanel)els.chatAutoPanel.prepend(els.autoChatDetails);
  els.autoChatDetails.hidden=false;
  const owner=chatTaskOwner();
  if(chatAutoHistory.owner!==owner)chatAutoHistory={owner,selected:'',runId:'',run:null};
  const detail=chatWorkSurface?.getDetail();
  const current=historyRows(detail).find(row=>String(row.execution_id||row.history_id)===page.id);
  if(!current){
    renderAutoExecutionDetails(null,null);
    chatAutoHistory.runId='';chatAutoHistory.run=null;
    const error=chatWorkSurface?.getDetailError();
    els.autoChatFacts.textContent=owner ? (detail?'这条执行记录已不可用。':error||'正在读取执行记录…') : '关联待办后可查看执行记录。';
    if(owner&&error){
      const retry=document.createElement('button');
      retry.type='button';
      retry.className='secondary-button';
      retry.textContent='重试读取';
      retry.onclick=()=>chatWorkSurface.refresh();
      els.autoChatFacts.append(retry);
    }
    return;
  }
  const runId=current.run_id||current.active_run?.id||'';
  if(chatAutoHistory.runId!==runId || chatAutoHistory.selected!==page.id){
    chatAutoHistory={...chatAutoHistory,selected:page.id,runId,run:current.active_run||null};
    if(runId&&api.runActivitySnapshot){
      const selection=chatAutoHistory;
      void api.runActivitySnapshot(runId).then(result=>{
        if(chatAutoHistory!==selection||chatAutoHistory.runId!==runId||chatTaskOwner()!==owner||result?.run?.id!==runId)return;
        chatAutoHistory.run=result.run;
        renderAutoChat();
      }).catch(()=>{});
    }
  }
  const control=detail?.auto_control;
  const canResume=control?.action==='auto.resume' && [current.history_id,current.execution_id].includes(control.history_id);
  renderAutoExecutionDetails(current,chatAutoHistory.run||current.active_run,detail.recovery,detail.attention,canResume);
}

function renderAutoExecutionDetails(current,run,recoveries=[],attentions=[],canResume=true) {
  const recovery=recoveries.filter(item=>belongsToAutoChat(item,current));
  const attention=attentions.find(item=>belongsToAutoChat(item,current));
  const question=attention?.question || recovery[0]?.message || attention?.reason || '';
  if(els.autoChatQuestion.textContent!==question)els.autoChatQuestion.textContent=question;
  els.autoChatQuestion.hidden=!question;
  els.autoChatEvidence.hidden=!current;
  els.autoChatResume.textContent=autoChatTarget?'恢复此执行':'返回对话继续 Auto';
  els.autoChatResume.hidden = !current || !canResume || !(current.history_id||current.execution_id) || current.archived_at || current.status === 'resolved' || recovery.length > 0 || (current.active && ['starting', 'running', 'continuing', 'closeout_running', 'closeout_starting', 'switching_to_cli'].includes(current.status));
  renderRecovery(els.autoChatRecovery,recovery);
  if(!current){els.autoChatEvidenceBody.replaceChildren();return;}
  const activity=run?.activity || {};
  const facts=factRows([['待办','#'+current.task_id],['状态',automationPhaseLabel(current.phase || current.status)],['Run',current.run_id || '尚未启动'],['Case',current.case_id || '尚未绑定'],['当前步骤',activity.current_step || current.progress || '—'],['结果',activity.agent_loop_result?.summary || current.execution_outcome?.reason || current.summary || '—']]);
  if(els.autoChatFacts._html!==facts||!els.autoChatFacts.firstElementChild){els.autoChatFacts.innerHTML=facts;els.autoChatFacts._html=facts;}
  if(els.autoChatEvidence.open)renderAutoEvidence(current,run);
}

async function resumeAutoChatHistory() {
  const target = autoChatTarget;
  if(!target){if(!els.autoChatResume.hidden)openOverviewDocument('handoff');return;}
  if (!target?.history_id || selectedChatSession()?.id !== target.session_id) return;
  const message = els.chatInput.value;
  await api.manageAutomationExecution({ history_id: target.history_id, action: "resume", message });
  clearSubmittedAutoDraft(target, message);
  await refreshSnapshot();
}

function clearSubmittedAutoDraft(target, message) {
  if (autoChatTarget === target && selectedChatSession()?.id === target.session_id && els.chatInput.value === message) {
    chatStateCoordinator.setDraft("");
    renderChatComposer();
  }
}

async function openWorkbench(mode = "review", runId = "", context = {}) {
  const rows=executionItems(state.snapshot);
  const item=context.historyId ? state.snapshot.execution_history?.find(r=>r.history_id===context.historyId) : context.feedbackId ? rows.find(r=>r.feedback_id===context.feedbackId) : runId ? rows.find(r=>r.run_id===runId) : null;
  const completion=runId && state.snapshot.recent_completions.find(r=>r.run_id===runId);
  const target=item || completion || (context.task ? {...context.task,task_id:context.task.id,run_id:runId} : state.snapshot.active_task);
  await openAutoChat(target);

}

function renderAutoEvidence(active,run) {
  const activity=run?.activity || {};
  const executionSummary=summarizeAutomationExecution(run?[run]:[]);
  const automationMessages=(activity.messages||[]).filter(message=>!isConversationSurfaceMessageVisible(message));
  const tokenUsage = activity.token_usage?.summary || {};
  const cachedShare = tokenUsage.input_tokens > 0
    ? tokenUsage.cached_input_tokens / tokenUsage.input_tokens
    : 0;
  const usageWarnings = Array.isArray(activity.usage_warnings) ? activity.usage_warnings : [];
  const contextCompactions = Array.isArray(activity.context_compactions) ? activity.context_compactions : [];
  const performance = activity.performance || {};
  const slowestCommand = [...(performance.commands || [])].sort((left, right) => Number(right.duration_ms || 0) - Number(left.duration_ms || 0))[0] || null;
  const usageBaseline = state.snapshot.usage_baseline || {};
  els.autoChatEvidenceBody.innerHTML = `${renderAutomationExecutionOverview(executionSummary)}<section class="workbench-evidence-section"><h4>当前 Run 与证据</h4>${factRows([
    ["Run", run?.id || "无"],
    ["Run 状态", run?.status || "未启动"],
    ["远端任务", active.phase || active.status || "—"],
    ["当前步骤", activity.current_step || "无"],
    ["Codex Thread", activity.thread_id || active?.thread_id || "尚未绑定"],
    ["Agent Loop", activity.agent_loop_result?.summary || "尚未收束"],
    ["Token 逻辑总量", formatTokenCount(tokenUsage.logical_total_tokens)],
    ["缓存输入", `${formatTokenCount(tokenUsage.cached_input_tokens)} · ${formatPercent(cachedShare)}`],
    ["非缓存输入", formatTokenCount(tokenUsage.uncached_input_tokens)],
    ["输出 / Reasoning", `${formatTokenCount(tokenUsage.output_tokens)} / ${formatTokenCount(tokenUsage.reasoning_output_tokens)}`],
    ["上下文峰值", formatPercent(activity.token_usage?.max_context_utilization || 0)],
    ["用量软提示", usageWarnings.length ? `${usageWarnings.length} 项 · ${usageWarnings.at(-1)?.message || "查看诊断证据"}` : "无"],
    ["上下文压缩", contextCompactions.length ? `${contextCompactions.length} 次 · ${contextCompactions.at(-1)?.status || "未知"}` : "尚未触发"],
    ["模型 Turn 耗时", formatDuration(performance.model_time_ms)],
    ["命令累计耗时", formatDuration(performance.command_time_ms)],
    ["最慢命令", slowestCommand ? `${formatDuration(slowestCommand.duration_ms)} · ${slowestCommand.command || slowestCommand.item_id}` : "无"],
    ["历史基线", usageBaseline.sample_size ? `${usageBaseline.sample_size} 个 Run 中位数 · ${formatTokenCount(usageBaseline.logical_total_tokens)}` : "尚无可比 Run"],
    ["相对历史中位数", usageBaseline.logical_total_tokens > 0 ? `${(Number(tokenUsage.logical_total_tokens || 0) / usageBaseline.logical_total_tokens).toFixed(2)}×` : "待积累"],
    ["验证", activity.validation_valid === true ? "有效" : activity.validation_valid === false ? "失败" : "未确认"],
    ["Gate", activity.gate_result?.parsed?.allowed === true ? "允许" : activity.gate_result?.parsed?.allowed === false ? "阻止" : "未执行"],
    ["Ledger", activity.ledger_write_result?.parsed?.written ? "已写回" : "未确认"],
    ["Git 收尾", activity.closeout_result?.status === "completed" ? activity.closeout_result?.outcome || "已完成" : activity.closeout_result?.status || "未开始"],
    ["影响", `${activity.artifact_ownership_scan?.classified?.length || 0} 个已分类 artifact`],
    ["执行消息", `${activity.messages?.length || 0} 条 · ${activity.artifact_paths?.messages_file ? "已归档" : "未归档"}`]
  ])}</section>${renderAutomationPanelActivity(automationMessages)}`;
}

function renderStructuredResult(message) {
  const status = message.status || "completed";
  const presentation = structuredResultPresentation(message);
  const fields = presentation.fields.length
    ? `<dl class="structured-result-fields">${presentation.fields.map((field) => `<div><dt>${escapeHtml(field.label)}</dt><dd>${field.values.map((value) => `<span>${escapeHtml(value)}</span>`).join("")}</dd></div>`).join("")}</dl>`
    : `<p class="structured-result-pending">结构化字段生成中…</p>`;
  const raw = presentation.raw
    ? `<details class="structured-result-raw"><summary>查看原始 JSON</summary><pre>${escapeHtml(presentation.raw)}</pre></details>`
    : "";
  return `<details class="structured-result status-${escapeHtml(status)}"><summary><span><span class="activity-glyph" aria-hidden="true">${statusGlyph(status)}</span><b>${escapeHtml(presentation.title)}</b><em>${escapeHtml(presentation.schema_version)}</em></span><time>${formatTime(message.updated_at || message.created_at)}</time></summary><div class="structured-result-body">${fields}${raw}</div></details>`;
}

function renderLoopStatus(message) {
  const status = message.status || "completed";
  return `<article class="loop-status status-${escapeHtml(status)}"><span class="activity-glyph" aria-hidden="true">${statusGlyph(status)}</span><span class="loop-status-copy"><b>Loop</b><span>${escapeHtml(summarizeLoopStatus(message))}</span></span><time>${formatTime(message.updated_at || message.created_at)}</time></article>`;
}

function renderToolActivity(message) {
  const status = message.status || "completed";
  const summary = summarizeToolActivity(message);
  return `<article class="tool-activity status-${escapeHtml(status)}" title="${escapeHtml(summary)}"><span class="activity-glyph" aria-hidden="true">${statusGlyph(status)}</span><span class="tool-activity-label">Tool</span><span class="tool-activity-summary">${escapeHtml(summary)}</span><time>${formatTime(message.updated_at || message.created_at)}</time></article>`;
}

function renderAutomationExecutionOverview(summary) {
  const timeRange = summary.started_at
    ? `${formatDateTime(summary.started_at)} → ${summary.finished_at ? formatDateTime(summary.finished_at) : "执行中"}`
    : "尚无执行记录";
  const rounds = summary.gap_rounds.length
    ? summary.gap_rounds.map((round, index) => `<article class="gap-round-card status-${escapeHtml(round.status)}"><div class="gap-round-head"><span>Loop ${index + 1}</span><strong>${escapeHtml(round.selected_gap_id || `Round ${round.round_index || index + 1}`)}</strong><em>${escapeHtml(round.status)}</em></div><dl><div><dt>目标</dt><dd>${escapeHtml(round.goal || round.selection_summary || "本轮目标未记录")}</dd></div><div><dt>完成的工作</dt><dd>${escapeHtml(round.work_summary || "正在执行或旧版 Activity 未记录工作摘要")}</dd></div><div><dt>结果</dt><dd>${escapeHtml(round.outcome || "尚无验收结果")}</dd></div>${renderRoundProgress(round)}</dl><small>${escapeHtml(round.case_id || "Case 未记录")} · ${escapeHtml(round.started_at ? formatDateTime(round.started_at) : "开始时间未知")}${round.finished_at ? ` → ${escapeHtml(formatDateTime(round.finished_at))}` : ""}</small></article>`).join("")
    : `<div class="automation-overview-empty">尚未进入 gap round。</div>`;
  return `<section class="automation-execution-overview"><div class="automation-overview-title"><div><span>完整执行总览</span><strong>${escapeHtml(({ running: "执行中", completed: "已完成", stopped: "已停止", failed: "执行失败", needs_human: "等待人工", waiting_external: "等待外部", continue: "待继续", not_started: "尚未开始" })[summary.outcome] || "执行已结束")}</strong></div><em>${summary.gap_round_count} 轮 Loop · ${summary.distinct_gap_count} 个 Gap</em></div><div class="automation-time-summary"><strong>${escapeHtml(formatDuration(summary.duration_ms))}</strong><small>${escapeHtml(timeRange)} · ${summary.run_count} 个 Run</small></div>${summary.complete_projection ? "" : `<p class="automation-projection-note">旧版 Run 仅能恢复最后一轮摘要；新 Run 会完整记录每轮 gap。</p>`}<div class="gap-round-list">${rounds}</div></section>`;
}

function renderRoundProgress(round) {
  const progress = round.task_progress;
  const guard = ({ no_progress_limit: '旧版进展保护停止，可重试恢复', snapshot_stale_limit: '连续状态冲突，需人工审查', agent_repair_limit: '修复未通过，需人工审查' })[round.continuation?.reason];
  if (!progress) return `<div><dt>任务进展</dt><dd>${escapeHtml(guard || '未记录进展判断')}</dd></div>`;
  const evidence = Array.isArray(progress.evidence) ? progress.evidence.join('；') : '';
  const remaining = Array.isArray(progress.remaining) ? progress.remaining.join('；') : '';
  return `<div><dt>Agent 进展判断</dt><dd>${escapeHtml(progress.advanced ? '推进了原任务' : '未推进原任务')}：${escapeHtml(progress.reason || '')}</dd></div>${evidence ? `<div><dt>依据</dt><dd>${escapeHtml(evidence)}</dd></div>` : ''}${remaining ? `<div><dt>剩余验收</dt><dd>${escapeHtml(remaining)}</dd></div>` : ''}${guard ? `<div><dt>继续执行</dt><dd>${escapeHtml(guard)}</dd></div>` : ''}`;
}

function renderAutomationPanelActivity(messages) {
  if (!messages.length) return `<section class="workbench-evidence-section"><h4>Automation 事件与结构化结果</h4><div class="automation-overview-empty">尚无面板专属事件。</div></section>`;
  return `<section class="workbench-evidence-section automation-panel-activity"><h4>Automation 事件与结构化结果</h4>${messages.map((message) => {
    const type = transcriptMessageType(message);
    if (type === "structured") return renderStructuredResult(message);
    if (type === "loop") return renderLoopStatus(message);
    return renderToolActivity(message);
  }).join("")}</section>`;
}

function renderRecovery(host,items) {

  if (!items.length) {
    host.replaceChildren();
    return;
  }
  const existingCards = new Map(
    [...host.querySelectorAll(":scope > [data-recovery-item]")]
      .map((card) => [card.dataset.recoveryItem, card])
  );
  items.forEach((item, index) => {
    const itemId = String(item.id);
    const card = existingCards.get(itemId) || createRecoveryCard(itemId);
    updateRecoveryCard(card, item);
    const currentCard = host.children[index];
    if (currentCard !== card) host.insertBefore(card, currentCard || null);
    existingCards.delete(itemId);
  });
  existingCards.forEach((card) => card.remove());
  [...host.children].slice(items.length).forEach((child) => child.remove());
}

function createRecoveryCard(itemId) {
  const card = document.createElement("article");
  card.className = "recovery-card";
  card.dataset.recoveryItem = itemId;
  card.innerHTML = `<div class="recovery-marker"></div><div class="recovery-body"><h2></h2><p></p><div class="recovery-meta"><span></span><span></span><span></span></div><div class="recovery-actions"></div></div>`;
  return card;
}

function updateRecoveryCard(card, item) {
  const itemId = String(item.id);
  const body = card.querySelector(".recovery-body");
  const meta = card.querySelectorAll(".recovery-meta span");
  card.dataset.recoveryItem = itemId;
  body.querySelector("h2").textContent = RECOVERY_LABELS[item.type] || item.type;
  body.querySelector(":scope > p").textContent = item.message;
  meta[0].textContent = `任务 ${item.task_id}`;
  meta[1].textContent = `冻结范围 ${item.freeze_scope}`;
  meta[2].textContent = `责任方 ${item.responsibility === "operator" ? "Runtime 操作员" : item.responsibility}`;

  let feedback = body.querySelector(":scope > .recovery-feedback");
  if (!autoChatTarget && item.actions.includes("feedback_continue")) {
    if (!feedback) {
      feedback = document.createElement("div");
      feedback.className = "recovery-feedback";
      feedback.innerHTML = `<label>补充给 Agent 的说明</label><textarea rows="3" placeholder="补充事实、纠正方向或说明希望 Agent 如何继续…"></textarea><small>说明会发送到当前任务的同一 Agent 对话，并在对话页面保留。</small>`;
      body.insertBefore(feedback, body.querySelector(":scope > .recovery-actions"));
    }
    const textarea = feedback.querySelector("textarea");
    const inputId = `feedback-${itemId}`;
    feedback.querySelector("label").htmlFor = inputId;
    textarea.id = inputId;
    textarea.dataset.recoveryFeedback = itemId;
  } else {
    feedback?.remove();
  }

  const actions = body.querySelector(":scope > .recovery-actions");
  const buttons = item.actions.map((action) => {
    const button = document.createElement("button");
    button.className = action === "mark_blocked" ? "secondary-button" : "primary-button";
    button.dataset.recoveryId = itemId;
    button.dataset.recoveryAction = action;
    button.type = "button";
    button.textContent = autoChatTarget && action==="feedback_continue" ? "使用输入框中的说明恢复" : RECOVERY_ACTION_LABELS[action] || action;
    return button;
  });
  actions.replaceChildren(...buttons);
}

async function resolveRecoveryAction(button) {
  const action = button.dataset.recoveryAction;
  if (action === "mark_blocked" && !window.confirm("标记阻塞会更新远端任务状态并释放活动任务。继续吗？")) return;
  const target=autoChatTarget;
  if(target && selectedChatSession()?.id!==target.session_id)throw Error("任务会话已变化，请重新选择执行。");
  const feedback = target && action==="feedback_continue" ? els.chatInput.value.trim() : action === "feedback_continue"
    ? button.closest(".recovery-card").querySelector(`[data-recovery-feedback="${CSS.escape(button.dataset.recoveryId)}"]`)?.value || ""
    : "";
  if(action==="feedback_continue" && !feedback){els.chatInput.focus();throw Error("请先填写继续执行的说明。");}
  const draft = els.chatInput.value;
  await api.resolveAutomationRecovery({ recoveryId: button.dataset.recoveryId, action, message: feedback });
  if (target && action === "feedback_continue") clearSubmittedAutoDraft(target, draft);
  await refreshSnapshot();
  if(autoChatTarget)renderAutoChat();
}

function openTaskBrowser(taskState = "pending", taskId = "") {
  state.selectedState = TASK_STATES.includes(taskState) ? taskState : "pending";
  state.selectedTaskId = taskId;
  state.page = "tasks";
  refreshSnapshot().catch((error) => showToast(error.message));
}

function openWorkState(taskState = "pending") {
  productWorkspace.closeDetails();
  state.selectedState = TASK_STATES.includes(taskState) ? taskState : "pending";
  setPlatformTaskSelectionIntent("");
  state.workQueryOffset = 0;
  state.page = "work";
  refreshWorkQuery().catch((error) => showToast(error.message));
}

function markPlatformTaskSelectionIntent() {
  state.platformTaskSelectionIntentEpoch += 1;
}

function setPlatformTaskSelectionIntent(taskId = "") {
  markPlatformTaskSelectionIntent();
  state.selectedPlatformTaskId = String(taskId || "");
}

function invalidatePlatformTaskSelectionContext() {
  state.platformTaskSelectionContextEpoch += 1;
  setPlatformTaskSelectionIntent("");
}

function showPage(page, autoTarget=null, keepFile=false) {
  if (page !== 'scheduled') {
    ++scheduledNavigationEpoch;
    scheduledReferencedProject = null;
  }
  if (page === 'product') page = restoredStage(state.selectedProjectId);
  taskChatOpenVersion++;
  autoChatTarget=autoTarget;
  if(autoTarget){
    els.autoChatHeading.after(scheduledSourceButton);
    scheduledSourceButton.removeAttribute('role');
  }else{
    els.chatSessionMenu.prepend(scheduledSourceButton);
    scheduledSourceButton.setAttribute('role','menuitem');
  }
  els.chatView.classList.toggle('auto-chat',Boolean(autoTarget));
  els.autoChatList.hidden=els.autoChatDetails.hidden=!autoTarget;
  els.autoChatQuestion.hidden=true;
  setChatSessionsOpen(false);
  conversationOverview.leave();
  if (page !== 'chat') cancelChatSessionSwipe();
  if (page === 'chat' && sidebarWorkspace() && !autoTarget && selectedChatProject()?.id) {
    const project = state.platform.projects.find(p => p.local_project_id === selectedChatProject().id);
    if (project && String(project.id) !== state.selectedProjectId) switchProductView(String(project.id));
  }
  if (isProductWorkspacePage(page)) {
    followCenter('product');
  } else if (page === 'chat') {
    if (chatTaskPanelMode === 'product') chatTaskPanelMode = 'detail';
    globalThis.arcorbitChatFiles.chats.reveal();
  }
  state.page = page;
  if (isProductWorkspacePage(page) && !keepFile) globalThis.arcorbitChatFiles.showChat({followOwner:true});
  void chatSessionDecisions.sync();
  automationDecisionReviews.update();
  if (["product-detail", "idea", "idea-add"].includes(page)) {
    renderPageVisibility(); renderNavigation(); renderCommandBar();
    return productSurface.show(page).catch(error => showToast(error.message));
  }
  if (page === "chat") {
    renderPageVisibility();
    renderNavigation();
    renderCommandBar();
    renderChat();
    void refreshChatTaskDetail();
    void chatNativeSurface?.refresh(false);
    chatWorkSurface?.refresh();
    refreshChat().catch((error) => showToast(error.message));
    return;
  }
  if (page === 'scheduled') {
    renderPageVisibility();
    renderNavigation();
    renderCommandBar();
    return;
  }
  if (page === "work") {
    renderPageVisibility();
    renderNavigation();
    renderCommandBar();
    return refreshWorkQuery().catch((error) => showToast(error.message));
  }
  if (page === "tasks") {
    refreshSnapshot().catch((error) => showToast(error.message));
    return;
  }
  render();
}

async function openSettings({ loginGate = false, section = settingsSection } = {}) {
  settingsSection = section;
  settingsReturnFocus = document.activeElement;
  const distribution = state.setup?.distribution;
  document.getElementById('aboutVersion').textContent = [distribution?.runtime_version, distribution?.release_tag].filter(Boolean).join(' · ');
  const [settings, authentication] = await Promise.all([api.getSettings(), api.getAuthStatus()]);
  state.settings = normalizeSettings(settings);
  state.authentication = normalizeAuthentication(authentication);
  state.loginGate = loginGate || state.authentication.status === "logged_out";
  setAuthFeedback("");
  renderSettingsForm();
  renderSettingsSurface();
  els.settingsOverlay.classList.remove("hidden");
  if (!state.loginGate) { selectSettingsSection(settingsSection); els.closeSettingsButton.focus(); }
  document.body.classList.remove("auth-pending");
}

function closeSettings({ force = false } = {}) {
  if (state.loginGate && !force) return;
  if (els.settingsOverlay.classList.contains("hidden")) return;
  els.settingsOverlay.classList.add("hidden");
  els.settingsOverlay.classList.remove("login-gate");
  state.loginGate = false;
  settingsReturnFocus?.focus?.();
}

function routeAuthentication() {
  if (state.authentication.status === "logged_out") {
    showLoginGate();
    return;
  }
  document.body.classList.remove("auth-pending");
  if (state.loginGate) closeSettings({ force: true });
  else if (!els.settingsOverlay.classList.contains("hidden")) renderAuthPanel();
}

function showLoginGate() {
  state.loginGate = true;
  automationDecisionReviews.update();
  renderSettingsForm();
  renderSettingsSurface();
  els.settingsOverlay.classList.remove("hidden");
  document.body.classList.remove("auth-pending");
}

function renderSettingsSurface() {
  els.settingsOverlay.classList.toggle("login-gate", state.loginGate);
  selectSettingsSection(state.loginGate ? "account" : settingsSection, { load: false });
  if (state.loginGate) {
    els.settingsPanel.removeAttribute("role");
    els.settingsPanel.removeAttribute("aria-modal");
  } else {
    els.settingsPanel.setAttribute("role", "dialog");
    els.settingsPanel.setAttribute("aria-modal", "true");
  }
  els.settingsEyebrow.textContent = state.loginGate ? "WORKSHOP ACCOUNT" : "DESKTOP SETTINGS";
  els.settingsTitle.textContent = state.loginGate ? "登录 Workshop" : "设置";
  els.settingsLead.textContent = state.loginGate ? "登录后同步你的项目与待办，并启动自动化队列。" : "按分类管理此设备与账户。每项配置独立保存。";
}

function renderSettingsForm() {
  settingsGeneration += 1;
  for (const id of ['settings-source', 'settings-network']) document.getElementById(id).querySelectorAll('input, select, button').forEach(control => { control.disabled = false; });
  els.taskSourceSettingsFeedback.textContent = '';
  els.proxySettingsFeedback.textContent = '';
  const settings = state.settings;
  els.taskSourceEnabled.checked = settings.task_source.enabled;
  els.taskSourceBaseUrl.value = settings.task_source.base_url;
  els.taskSourceServiceName.value = settings.task_source.service_name;
  els.taskSourceAuthMode.value = settings.task_source.auth_mode;
  els.taskSourceToken.value = "";
  els.taskSourceToken.placeholder = settings.task_source.access_token_configured ? "已配置；保留为空不修改" : "输入访问令牌";
  els.taskSourceUserId.value = settings.task_source.user_id;
  els.taskSourceUsername.value = settings.task_source.username;
  els.taskSourceAppId.value = settings.task_source.app_id;
  els.taskSourceSessionId.value = settings.task_source.session_id;
  codexSettingsForm.reset(settings);
  networkSettingsForm.reset(settings.network);
  renderAuthMode();
  renderAuthPanel();
}

function renderAuthMode() {
  els.headerAuthFields.classList.toggle("hidden", els.taskSourceAuthMode.value !== "headers");
  els.tokenAuthFields.classList.toggle("hidden", els.taskSourceAuthMode.value !== "bearer");
}

function renderAuthPanel() {
  const auth = state.authentication;
  const authenticated = auth.authenticated;
  const expired = auth.status === "expired";
  document.querySelectorAll("[data-auth-type]").forEach((button) => button.classList.toggle("is-active", button.dataset.authType === state.authType));
  els.authTargetLabel.textContent = state.authType === "email" ? "邮箱" : "手机号";
  els.authTarget.placeholder = state.authType === "email" ? "name@example.com" : "+86 13800000000";
  els.authStatusPill.className = `account-status ${auth.status}`;
  els.authStatusPill.textContent = { authenticated: "已登录", refreshing: "刷新中", expired: "登录已过期", logged_out: "未登录" }[auth.status] || "未登录";
  els.authIdentity.textContent = authenticated ? currentWorkshopUserName() : expired ? "请重新登录 Workshop" : "登录后同步你的项目和待办";
  els.authDescription.textContent = authenticated ? "项目和待办将按当前账户同步。" : "验证码和令牌仅由主进程处理。";
  els.authLoginPanel.classList.toggle("hidden", authenticated);
  els.authSessionPanel.classList.toggle("hidden", !authenticated);
  els.authFeedback.textContent = auth.error || state.authFeedback.message;
  els.authFeedback.classList.toggle("error", Boolean(auth.error || state.authFeedback.error));
  els.sendVerificationButton.textContent = state.authBusy.verification ? "正在发送…" : state.verificationCooldown > 0 ? `${state.verificationCooldown} 秒后重试` : "获取验证码";
  els.sendVerificationButton.disabled = state.authBusy.verification || state.verificationCooldown > 0;
  els.loginButton.disabled = state.authBusy.login;
  els.loginButton.textContent = state.authBusy.login ? "正在登录…" : "登录并同步";
  els.logoutButton.disabled = state.authBusy.logout;
  els.logoutButton.textContent = state.authBusy.logout ? "正在退出…" : "退出登录";
}

async function sendVerification() {
  state.authBusy.verification = true;
  setAuthFeedback("");
  renderAuthPanel();
  try {
    const result = await api.sendAuthVerification({ code_type: state.authType, target: els.authTarget.value });
    state.verificationCooldown = Number(result.cooldown_seconds || 60);
    setAuthFeedback(`验证码已发送至 ${result.masked_target || "目标账户"}。`);
    startVerificationCooldown();
  } finally {
    state.authBusy.verification = false;
    renderAuthPanel();
  }
}

async function login() {
  state.authBusy.login = true;
  setAuthFeedback("");
  renderAuthPanel();
  try {
    state.authentication = normalizeAuthentication(await api.loginWithCode({
      code_type: state.authType,
      target: els.authTarget.value,
      code: els.authCode.value
    }));
    state.settings = normalizeSettings(await api.getSettings());
    globalThis.arcorbitChatFiles?.reset();
    globalThis.arcorbitChatGit?.reset();
    chatGitSurface.reset();
    productSurface.reset();
    releaseSurface.reset();
    scheduledTasksPage.clear();
    productWorkspace.closeDetails(false);
    scheduledReferencedProject = null;
    ++scheduledNavigationEpoch;
    workQueryState.clear();
    state.workQuery = { key: "", projection: null, loading: false, error: "" };
    els.authCode.value = "";
    await refreshSnapshot();
    closeSettings({ force: true });
    showToast(["healthy", "degraded"].includes(state.snapshot.source_status)
      ? "登录成功，项目和待办已同步。"
      : "登录成功，但项目同步未完成，请稍后重试。");
  } finally {
    state.authBusy.login = false;
    renderAuthPanel();
  }
}

async function logout() {
  state.authBusy.logout = true;
  setAuthFeedback("");
  renderAuthPanel();
  try {
    let result = await api.logoutAuth({ confirm_active_task: false });
    if (result.requires_confirmation) {
      const taskName = taskDisplayTitle(result.active_task?.task_title, result.active_task?.task_id || "当前任务");
      const executionCount = result.active_executions?.length || 1;
      if (!window.confirm(`退出会安全停止 ${executionCount} 条活动执行（当前选择“${taskName}”）并清空远端项目快照，继续吗？`)) return;
      result = await api.logoutAuth({ confirm_active_task: true });
    }
    state.authentication = normalizeAuthentication(result.authentication);
    globalThis.arcorbitChatFiles?.reset();
    globalThis.arcorbitChatGit?.reset();
    chatGitSurface.reset();
    productSurface.reset();
    releaseSurface.reset();
    scheduledTasksPage.clear();
    productWorkspace.closeDetails(false);
    scheduledReferencedProject = null;
    ++scheduledNavigationEpoch;
    invalidatePlatformTaskSelectionContext();
    state.settings = normalizeSettings(await api.getSettings());
    state.snapshot = emptySnapshot();
    state.platform = emptyPlatformSnapshot();
    workQueryState.clear();
    state.workQuery = { key: "", projection: null, loading: false, error: "" };
    invalidateTaskAttachmentCaches(state, { clearPending: true });
    renderSettingsForm();
    render();
    showLoginGate();
    showToast("已退出 Workshop，远端项目与待办快照已清空。");
  } finally {
    state.authBusy.logout = false;
    renderAuthPanel();
  }
}

function setAuthFeedback(message, error = false) {
  state.authFeedback = { message, error };
  els.authFeedback.textContent = message;
  els.authFeedback.classList.toggle("error", error);
}

function startVerificationCooldown() {
  window.clearInterval(verificationTimer);
  verificationTimer = window.setInterval(() => {
    state.verificationCooldown = Math.max(0, state.verificationCooldown - 1);
    renderAuthPanel();
    if (!state.verificationCooldown) window.clearInterval(verificationTimer);
  }, 1000);
}

function selectSettingsSection(section, { load = true } = {}) {
  if (!state.loginGate) settingsSection = section;
  document.querySelectorAll("[data-settings-tab]").forEach(button => {
    button.classList.toggle("is-active", button.dataset.settingsTab === section);
    button.setAttribute("aria-current", button.dataset.settingsTab === section ? "page" : "false");
  });
  document.querySelectorAll("[data-settings-page]").forEach(page => { page.hidden = page.dataset.settingsPage !== section; });
  if (load && !state.loginGate) {
    if (section === "runtime") void codexSettingsForm.refresh();
    if (section === "diagnostics") void stallDiagnostics.refresh();
  }
}

async function saveSettingsSection(section) {
  const generation = settingsGeneration;
  const source = section === "task_source";
  const button = source ? els.saveTaskSourceButton : els.saveProxySettingsButton;
  if (button.disabled) return;
  const feedback = source ? els.taskSourceSettingsFeedback : els.proxySettingsFeedback;
  const page = document.getElementById(source ? "settings-source" : "settings-network");
  const controls = [...page.querySelectorAll("input, select, button")];
  const patch = source ? {
    enabled: els.taskSourceEnabled.checked, base_url: els.taskSourceBaseUrl.value,
    service_name: els.taskSourceServiceName.value, auth_mode: els.taskSourceAuthMode.value,
    access_token: els.taskSourceToken.value, user_id: els.taskSourceUserId.value,
    username: els.taskSourceUsername.value, app_id: els.taskSourceAppId.value, session_id: els.taskSourceSessionId.value
  } : {};
  const disabled = controls.map(control => control.disabled);
  controls.forEach(control => { control.disabled = true; });
  feedback.textContent = "正在保存…";
  try {
    const saved = await api.updateSettings({ [section]: patch });
    if (generation !== settingsGeneration) return;
    state.settings = normalizeSettings({ ...state.settings, [section]: saved[section] });
    feedback.textContent = source ? "任务源已保存。可前往“同步与反馈”主动同步。" : "代理已保存，后续启动的 Codex 使用此配置。";
    if (source) {
      els.taskSourceToken.value = "";
      els.taskSourceToken.placeholder = state.settings.task_source.access_token_configured ? "已配置；保留为空不修改" : "输入访问令牌";
      try { state.authentication = normalizeAuthentication(await api.getAuthStatus()); renderAuthPanel(); }
      catch { feedback.textContent += " 账户状态读取失败，请重新打开设置查看。"; }
    }
  } catch {
    if (generation === settingsGeneration) feedback.textContent = "保存失败，当前输入已保留，请重试。";
  } finally {
    if (generation === settingsGeneration) controls.forEach((control, index) => { control.disabled = disabled[index]; });
  }
}

async function openProductFeedback() {
  const result = await api.openProductFeedback("submit");
  if (result.status === "opened") return;
  if (result.status === "requires_auth") {
    await openSettings({ loginGate: true });
    setAuthFeedback("登录 Workshop 后即可使用 ArcOrbit 产品反馈。", true);
    return;
  }
  showToast("ArcOrbit 产品反馈暂不可用，请稍后重试。", true);
}

function currentProject() {
  return state.selectedProjectId === "all" ? null
    : state.platform.projects.find((project) => String(project.id) === state.selectedProjectId)
      || state.snapshot.projects.find((project) => String(project.id) === state.selectedProjectId)
      || null;
}

function selectedSetupProjectId() {
  return String(currentProject()?.local_project_id || "");
}

async function checkSetupReadinessForSelection(projectId = selectedSetupProjectId(), { presentSetup = true } = {}) {
  state.setupActionError = "";
  resetSetupCleanupSelection();
  const readiness = await api.checkSetupReadiness(projectId ? { projectId } : undefined);
  state.setup = readiness;
  if (presentSetup || isBlockingSetupStatus(readiness)) {
    state.setupPresentationRequested = true;
    renderSetup();
  } else if (state.page === "organization") renderOrganization();
  else render();
  return readiness;
}

function resetSetupCleanupSelection() {
  state.setupCleanupPlanDigest = "";
  state.setupCleanupPaths = [];
  state.setupRecoveryAssessmentDigest = "";
  state.setupRecoveryPaths = [];
}

function syncSetupCleanupSelection(plan) {
  const digest = String(plan?.digest || "");
  if (state.setupCleanupPlanDigest === digest) return;
  state.setupCleanupPlanDigest = digest;
  state.setupCleanupPaths = [];
}

function syncSetupRecoverySelection(assessment) {
  const digest = String(assessment?.digest || "");
  if (state.setupRecoveryAssessmentDigest === digest) return;
  state.setupRecoveryAssessmentDigest = digest;
  state.setupRecoveryPaths = [];
}

function syncSetupReview(plan) {
  const digest = String(plan?.digest || "");
  if (state.setupReviewPlanDigest === digest) return;
  const previousDigest = state.setupReviewPlanDigest;
  state.setupReviewPlanDigest = digest;
  state.setupReviewPlanChanged = Boolean(previousDigest && digest);
  els.setupReviewed.checked = false;
  if (state.setupReviewPlanChanged) {
    window.requestAnimationFrame(() => els.setupPlanSummary.focus());
  }
}

function visibleAutomationProjects() {
  const projectIds = new Set(chatAccountProjectScope().projectIds);
  return state.snapshot.projects.filter(project => projectIds.has(String(project.id)));
}

function platformItemMatchesSelectedProject(item) {
  return includesProject(productPageScope(), item.project_id || item.id);
}

function currentWorkshopUserName() {
  const platformUser = state.platform.user || {};
  const auth = state.authentication || {};
  return platformUser.name || platformUser.username || auth.display_name || auth.masked_identity || auth.identity || "Workshop 账户";
}

function activeExecutionMatchesSelectedProject(active) {
  return Boolean(active && scopedTaskFilter(active));
}

function projectName(projectId) {
  return state.platform.projects.find((project) => String(project.id) === String(projectId))?.name
    || state.snapshot.projects.find((project) => String(project.id) === String(projectId))?.name
    || (projectId ? `Project ${projectId}` : "未知产品");
}

function rankTasks(tasks) {
  const stateRank = { blocked: 0, in_progress: 1, pending_review: 2, pending: 3, completed: 4, accepted: 5, cancelled: 6 };
  return [...tasks].sort((left, right) => (
    (stateRank[left.state] ?? 9) - (stateRank[right.state] ?? 9)
    || Number(right.priority || 0) - Number(left.priority || 0)
    || String(right.updated_at || right.created_at || "").localeCompare(String(left.updated_at || left.created_at || ""))
  ));
}

function platformTaskRow(task) {
  return `<div class="compact-row"><span><strong>${escapeHtml(displayTaskTitle(task))}</strong><small>${escapeHtml(task.project_name)} · ${escapeHtml(taskExecutorName(task))}</small></span><em class="status-pill ${escapeHtml(task.state)}">${escapeHtml(STATE_LABELS[task.state] || task.state)}</em></div>`;
}

function personName(value) {
  if (typeof value === "string") return value.trim();
  return String(value?.username || value?.name || value?.user?.username || value?.user?.name || "").trim();
}

function memberName(member) {
  return personName(member) || "成员姓名不可用";
}

function executorMemberName(member) {
  return executorLabel(memberName(member), member.user_id, projectCurrentUserExecutorId(member.project_id));
}

function taskExecutorName(task) {
  const executorId = String(task?.executor_id || "").trim();
  const embeddedName = personName(task?.assignee) || String(task?.executor_name || "").trim();
  if (!executorId) return embeddedName || "未分配";
  const projectId = String(task?.project_id || "");
  const member = [...(state.platform.members || []), ...(state.platform.project_members || [])]
    .find((item) => String(item.project_id || "") === projectId && String(item.user_id || "") === executorId);
  const name = embeddedName || personName(member) || "执行人姓名不可用";
  return executorLabel(name, executorId, projectCurrentUserExecutorId(projectId));
}

function uniqueMembers(members = []) {
  const result = new Map();
  for (const member of members) {
    const key = `${member.user_id}:${member.role}:${member.duty}:${member.is_external}`;
    const current = result.get(key) || { ...member, project_names: [] };
    if (member.project_name && !current.project_names.includes(member.project_name)) current.project_names.push(member.project_name);
    current.is_me ||= Boolean(member.is_me);
    result.set(key, current);
  }
  return [...result.values()].sort((left, right) => Number(right.is_me) - Number(left.is_me) || left.username.localeCompare(right.username, "zh-CN"));
}

function selectedTask() {
  return state.snapshot.tasks.find((task) => String(task.id) === String(state.selectedTaskId)) || null;
}

function scopedTaskFilter(item) {
  const projectId = String(item.project_id || item.source_project_id || "");
  if (!projectId && item.freeze_scope === "global") return true;
  if (state.selectedProjectId !== "all") return projectId === state.selectedProjectId;
  return state.platform.projects.some(project => String(project.id) === projectId);
}

function metric(label, value, description, className) {
  return `<article class="metric-card ${className}"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong><small>${escapeHtml(description)}</small></article>`;
}

function feedbackTone(status) {
  if (status === "resolved") return "completed";
  if (status === "running") return "in_progress";
  if (["awaiting_human", "blocked"].includes(status)) return "blocked";
  return "pending_review";
}

function factRows(rows) {
  return rows.map(([label, value, options = {}]) => `<div class="fact-row${options.wide ? " is-wide" : ""}"><small>${escapeHtml(label)}</small><strong>${escapeHtml(value ?? "")}</strong></div>`).join("");
}

function taskActions(task) {
  if (task.state === "pending_review") return [{ id: "confirm", label: "确认可处理", primary: true }, { id: "cancel", label: "取消" }];
  if (task.state === "pending") return [{ id: "cancel", label: "取消" }];
  if (task.state === "in_progress") return [{ id: "review", label: "查看运行", primary: true }, { id: "block", label: "标记阻塞" }];
  if (task.state === "completed") return [{ id: "review", label: "审查结果" }, ...((task.acceptance_feedback_items || []).some((item) => !["resolved", "cancelled"].includes(item.status)) ? [] : [{ id: "accept", label: "标记已验收", primary: true }])];
  if (task.state === "accepted") return [{ id: "review", label: "查看验收结果", primary: true }];
  if (task.state === "blocked") return [{ id: "resume", label: "返回待处理", primary: true }, { id: "cancel", label: "取消" }];
  return [];
}

function workInspectorActions(task, automationTask, workspace, canManage) {
  const runtimeNavigation = task.state === "in_progress"
    ? workInspectorRuntimeNavigation(task, automationTask, workspace)
    : null;
  return taskActions({ ...task, acceptance_feedback_items: automationTask?.acceptance_feedback_items || [] })
    .filter((action) => action.id === "review" ? task.state === "in_progress" || Boolean(automationTask) : canManage)
    .map((action) => action.id === "review" && runtimeNavigation
      ? { ...action, label: "打开 Auto 对话" }
      : action);
}

function taskActionTransition(task, action) {
  return {
    confirm: ["pending", "pending_review"],
    accept: ["accepted", "completed"],
    cancel: ["cancelled", task.state],
    block: ["blocked", "in_progress"],
    resume: ["pending", "blocked"]
  }[action] || null;
}

function runtimeStages(phase, run) {
  if (["switching_to_cli", "cli_handoff"].includes(phase)) {
    return [
      { label: "1 Runtime 安全停止", state: phase === "switching_to_cli" ? "active" : "complete" },
      { label: "2 CLI 接管", state: phase === "cli_handoff" ? "active" : "" },
      { label: "3 Case 对账", state: "" },
      { label: "4 完成收尾", state: "" }
    ];
  }
  if (phase === "remote_completion_pending") {
    return [
      { label: "1 Case 已完成", state: "complete" },
      { label: "2 变更已提交", state: "complete" },
      { label: "3 等待任务源可用", state: "active" },
      { label: "4 远端收尾", state: "" }
    ];
  }
  if (phase === "awaiting_human") {
    return [
      { label: "1 Automation 已暂停", state: "complete" },
      { label: "2 介入原因已记录", state: "complete" },
      { label: "3 需要人工介入", state: "active" },
      { label: "4 恢复同线程执行", state: "" }
    ];
  }
  const labels = ["1 同步并领取", "2 Agent Gap Loop", "3 Ledger 与上下文", "4 同线程收尾"];
  const closeout = ["closeout_starting", "closeout_running", "remote_completion_pending", "completing"].includes(phase);
  const failed = phase === "recovery";
  return labels.map((label, index) => ({
    label,
    state: failed && index === 1
      ? "error"
      : run?.status === "completed" || (closeout && index < 3) || index === 0
        ? "complete"
        : (closeout && index === 3) || (!closeout && index === 1)
          ? "active"
          : ""
  }));
}

function automationPhaseLabel(phase) {
  return {
    completed: "已完成", resolved: "已解决", failed: "执行失败", paused: "已暂停",
    queued: "排队中", waiting_approval: "等待审批", interrupted: "已中断",
    starting: "正在启动",
    running: "自动执行中",
    continuing: "自动续轮",
    switching_to_cli: "正在切换到 CLI",
    cli_handoff: "Codex CLI 接管",
    awaiting_human: "需要人工介入",
    waiting_external: "等待外部结果",
    stopped: "执行已停止",
    closeout_starting: "准备同线程收尾",
    closeout_running: "同线程 Git 收尾",
    remote_completion_pending: "Case 已完成，等待远端收尾",
    completing: "完成写回",
    recovery: "需要人工介入 · 恢复自动化"
  }[phase] || phase || "进行中";
}

function sourceStatusLabel(value) {
  return {
    logged_out: "未登录",
    unconfigured: "未配置",
    syncing: "同步中",
    healthy: "同步正常",
    degraded: "部分项目异常",
    unauthenticated: "认证失效",
    error: "同步失败"
  }[value] || "未知";
}

function syncCooldownLabel(snapshot = {}) {
  const deadline = Math.max(0, ...(snapshot.errors || []).map(error => Number(error.retry_at) || 0),
    ...Object.values(snapshot.realtime?.projects || {}).map(project => Date.parse(project.retry_at) || 0));
  if (deadline > Date.now()) return `限流冷却中 · ${formatDateTime(new Date(deadline).toISOString())} 后可重试`;
  return deadline > 0 || (snapshot.errors || []).some(error => error.code === "rate_limited")
    ? "冷却已结束 · 等待同步恢复" : "无请求冷却";
}

function realtimeStatusLabel(value = {}) {
  const status = typeof value === "string" ? value : value?.status;
  const mode = typeof value === "object" ? value?.mode : "unknown";
  const connections = Object.values(value?.projects || {});
  if (connections.length && connections.every(project => project.connection_status === "connected")) {
    if (status === "degraded") return "实时已连接 · 数据同步异常";
    if (status === "recovering") return "实时已连接 · 数据恢复中";
  }
  if (status === "connected" && mode === "legacy") return "实时兼容连接";
  if (status === "connected" && mode === "mixed") return "实时混合连接";
  return {
    idle: "实时未订阅",
    connecting: "实时连接中",
    recovering: mode === "legacy" ? "兼容同步中" : "实时补取中",
    connected: "实时已连接",
    reconnecting: "实时重连中",
    degraded: "实时同步异常"
  }[status] || "实时未订阅";
}

function formatPriority(value) {
  const number = Number(value || 0);
  if (number >= 100) return "P0";
  if (number > 0 && number <= 100) return `P${Math.max(0, 100 - number)}`;
  return "普通";
}

function formatTime(value) {
  if (!value) return "--:--";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "--:--" : new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit" }).format(date);
}

function formatDateTime(value) {
  if (!value) return "尚未确认";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(date);
}

function formatTokenCount(value) {
  const number = Number(value || 0);
  if (!Number.isFinite(number) || number <= 0) return "0";
  if (number >= 1_000_000) return `${(number / 1_000_000).toFixed(number >= 10_000_000 ? 1 : 2)}M`;
  if (number >= 1_000) return `${(number / 1_000).toFixed(number >= 100_000 ? 0 : 1)}K`;
  return String(Math.round(number));
}

function formatPercent(value) {
  const number = Number(value || 0);
  return Number.isFinite(number) && number > 0 ? `${(number * 100).toFixed(1)}%` : "0%";
}

function formatDuration(value) {
  const milliseconds = Number(value || 0);
  if (!Number.isFinite(milliseconds) || milliseconds <= 0) return "0s";
  const seconds = Math.round(milliseconds / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ${minutes % 60}m`;
  const days = Math.floor(hours / 24);
  return `${days}d ${hours % 24}h ${minutes % 60}m`;
}

function renderSyncing(active) {
  const busy = active || state.manualSyncing;
  els.syncButton.disabled = busy || !state.authentication.authenticated;
  els.syncButton.textContent = busy ? "同步中…" : "立即同步";
  renderGlobalStatus();
}

async function syncAutomationNow() {
  if (state.manualSyncing || !state.authentication.authenticated) return;
  state.manualSyncing = true;
  renderSyncing(false);
  try {
    await api.syncWork();
    await refreshSnapshot({ quiet: true, afterMutation: true });
    if(state.page==='chat') await refreshChat({quiet:true});
    if(['product','product-detail','idea','idea-add'].includes(state.page)) await productSurface.show(state.page);
    showToast("工作空间同步已完成，请在「运行与同步」查看各来源状态。");
  } finally {
    state.manualSyncing = false;
    renderSyncing(false);
  }
}

async function runAction(action) {
  try {
    await action();
  } catch (error) {
    console.error(error);
    if (!els.setupReadiness.classList.contains("hidden")) {
      state.setupActionError = error?.message || String(error);
      renderSetup();
    }
    if (!els.settingsOverlay.classList.contains("hidden")) setAuthFeedback(error?.message || String(error), true);
    showToast(error?.message || String(error));
  }
}

function showToast(message) {
  window.clearTimeout(toastTimer);
  els.toast.textContent = message;
  els.toast.classList.remove("hidden");
  toastTimer = window.setTimeout(() => els.toast.classList.add("hidden"), 4200);
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function normalizeSettings(value = {}) {
  const defaults = defaultSettings();
  return {
    codex: normalizeCodexSettings(value.codex),
    network: value.network || defaults.network,
    task_source: { ...defaults.task_source, ...(value.task_source || {}) }
  };
}

function defaultSettings() {
  return {
    codex: normalizeCodexSettings(),
    network: { application: { mode: 'system', manual_url: '' }, agents: { codex: { mode: 'system', manual_url: '' } } },
    task_source: { enabled: true, base_url: "https://api.feitianchengzi.com", service_name: "workshop", auth_mode: "nebula", access_token_configured: false, user_id: "", username: "", app_id: "arckit-runtime", session_id: "" }
  };
}

function normalizeProductFeedbackStatus(value = {}) {
  const defaults = defaultProductFeedbackStatus();
  return {
    ...defaults,
    ...value,
    configured: Boolean(value.configured),
    notifications_enabled: Boolean(value.notifications_enabled),
    unread_count: Math.max(0, Math.trunc(Number(value.unread_count) || 0))
  };
}

function defaultProductFeedbackStatus() {
  return {
    integration_mode: "sdk-webview",
    sdk_auth_mode: "apiKey",
    notifications_enabled: true,
    credential_strategy: "operator-injected",
    configured: false,
    project_id: 0,
    unread_count: 0,
    updated_at: ""
  };
}

function normalizeAuthentication(value = {}) {
  return { ...defaultAuthentication(), ...value };
}

function defaultAuthentication() {
  return { status: "logged_out", authenticated: false, identity: "", masked_identity: "", can_refresh: false, error: "" };
}

function normalizeChatSnapshot(value = {}) {
  const defaults = emptyChatSnapshot();
  return {
    generated_at: String(value.generated_at || ""),
    account_scope: typeof value.account_scope === 'string' ? value.account_scope : null,
    projects: Array.isArray(value.projects) ? value.projects.map((project) => ({ id: String(project.id || ""), name: String(project.name || "未命名项目") })).filter((project) => project.id) : [],
    sessions: Array.isArray(value.sessions) ? value.sessions.map((session) => ({
      id: String(session.id || ""),
      project_id: String(session.project_id || ""),
      auto_associate_task: session.auto_associate_task !== false,
      task_id:session.task_id || "",remote_project_id:session.remote_project_id || "",source_session_id:session.source_session_id || "",
      native_context:session.native_context, execution:session.execution || null,
      title: String(session.title || "新对话"),
      active: session.active === true,
      has_messages: session.has_messages,
      last_message_at: String(session.last_message_at || session.created_at || ""),
      status: String(session.status || "completed"),
      error: String(session.error || ""),
      retry_client_request_id: String(session.retry_client_request_id || ""),
      model: String(session.model || ""),
      reasoning_effort: String(session.reasoning_effort || ""),
      created_at: String(session.created_at || ""),
      updated_at: String(session.updated_at || session.created_at || "")
    })).filter((session) => session.id) : [],
    selected_session_id: String(value.selected_session_id || ""),
    messages: Array.isArray(value.messages) ? value.messages.map((message) => ({
      id: String(message.id || ""),
      role: String(message.role || "system"),
      start_auto:message.start_auto,task_text:message.task_text,
      native_context:message.native_context,native_result:message.native_result, delivery_status:message.delivery_status,delivery_error:message.delivery_error,actor:message.actor,actor_label:message.actor_label,
      kind: String(message.kind || "text"),
      content: String(message.content || ""),
      status: String(message.status || "completed"),
      client_request_id: String(message.client_request_id || ""),
      approval_request_id: String(message.approval_request_id || ""),
      approval_title: String(message.approval_title || ""),
      approval_allow_turn: message.approval_allow_turn === true,
      created_at: String(message.created_at || ""),
      updated_at: String(message.updated_at || message.created_at || "")
    })) : [],
    pending_approvals: Array.isArray(value.pending_approvals) ? value.pending_approvals.map((approval) => ({
      ...approval,
      id: String(approval.id || ""),
      session_id: String(approval.session_id || ""),
      project_id: String(approval.project_id || ""),
      approval_request_id: String(approval.approval_request_id || ""),
      content: String(approval.content || ""),
      status: String(approval.status || "pending")
    })) : [],
    draft: {
      ...defaults.draft,
      ...(value.draft || {}),
      project_id: String(value.draft?.project_id || ""),
      text: String(value.draft?.text || ""),
      model: String(value.draft?.model || ""),
      reasoning_effort: String(value.draft?.reasoning_effort || "")
    }
  };
}

function emptyChatSnapshot() {
  return { generated_at: "", projects: [], sessions: [], selected_session_id: "", messages: [], pending_approvals: [], draft: { project_id: "", text: "", model: "", reasoning_effort: "" } };
}

function emptySnapshot() {
  return {
    enabled: false,
    queue_paused: false,
    source_status: "logged_out",
    source_errors: [],
    realtime: { status: "idle", mode: "unknown", last_refreshed_at: "", projects: {} },
    synced_at: "",
    user: null,
    local_projects: [],
    projects: [],
    state_counts: Object.fromEntries(TASK_STATES.map((taskState) => [taskState, 0])),
    tasks: [],
    queue: [],
    todo_queue: [],
    blocked_pending_tasks: [],
    acceptance_feedback_queue: [],
    acceptance_feedback_counts: { queued: 0, running: 0, awaiting_human: 0, blocked: 0, resolved: 0, cancelled: 0, open: 0 },
    active_executions: [],
    active_execution: null,
    active_task: null,
    active_run: null,
    selected_execution_id: "",
    concurrency: { limit: 3, active: 0, available: 3 },
    attention_items: [],
    recovery_items: [],
    recent_completions: [],
    health: { state: "logged_out", label: "等待登录", tone: "neutral" }
  };
}

function emptyPlatformSnapshot() {
  return {
    generated_at: "",
    source_status: "logged_out",
    user: null,
    projects: [],
    organizations: [],
    organization_scopes: [],
    personal_projects: [],
    organization_members: [],
    project_members: [],
    product_workspaces: [],
    members: [],
    tasks: [],
    task_trees: [],
    task_replacements: [],
    feedback_v1: [],
    tags: [],
    automation: {
      enabled: false,
      queue_paused: false,
      source_status: "logged_out",
      health: { state: "logged_out", label: "等待登录", tone: "neutral" },
          queue: [],
          active_execution: null,
          attention_items: [],
          recovery_items: []
    },
    capabilities: {
      organizations: "unavailable",
      organization_governance: "unavailable",
      project_members: "managed_with_permissions",
      invitation_lifecycle: "create_once_no_list_or_revoke",
      project_tasks: "read_write",
      platform_management: "available_with_server_permissions",
      feedback_v1: "read_write",
      feedback_v2: "unavailable",
      direct_add_project_member: "project_owner_admin",
      task_history: "unavailable"
    },
    errors: []
  };
}
