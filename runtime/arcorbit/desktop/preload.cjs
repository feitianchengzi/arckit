const { contextBridge, ipcRenderer } = require("electron");

// The main window uses Electron's sandboxed preload runtime. Keep this file
// self-contained because the sandbox require shim cannot load relative files.
const FEEDBACK_V2_RESULT_VERSION = "feedback-v2-ipc-result/v1";

function unwrapFeedbackV2Ipc(result) {
  if (!result || result.version !== FEEDBACK_V2_RESULT_VERSION || typeof result.ok !== "boolean") {
    throw Object.assign(new Error("Feedback V2 IPC result is invalid."), { code: "feedback_v2_ipc_contract_invalid" });
  }
  if (result.ok) return result.value;
  const payload = result.error && typeof result.error === "object" ? result.error : {};
  const error = new Error(boundedText(payload.message || "Feedback V2 request failed.", 1000));
  error.code = boundedText(payload.code || "feedback_v2_request_failed", 100);
  const status = httpStatus(payload.status);
  if (status) error.status = status;
  throw error;
}

function boundedText(value, limit) {
  return String(value || "").slice(0, limit);
}

function httpStatus(value) {
  const status = Number(value);
  return Number.isInteger(status) && status >= 100 && status <= 599 ? status : 0;
}

const invokeFeedbackV2 = (channel, input) => ipcRenderer.invoke(channel, input).then(unwrapFeedbackV2Ipc);

// Runs in the renderer event loop, independently of the application UI boot path.
window.addEventListener('DOMContentLoaded', () => {
  let longestTask = 0;
  const observer = PerformanceObserver.supportedEntryTypes.includes('longtask')
    ? new PerformanceObserver(list => {
      for (const task of list.getEntries()) longestTask = Math.max(longestTask, task.duration);
    }) : null;
  observer?.observe({ type: 'longtask' });
  const beat = () => {
    ipcRenderer.send('arckit:stall-heartbeat', document.visibilityState === 'visible', performance.timeOrigin + performance.now(), longestTask);
    longestTask = 0;
  };
  beat();
  const timer = setInterval(beat, 500);
  document.addEventListener('visibilitychange', beat);
  window.addEventListener('pagehide', () => { clearInterval(timer); observer?.disconnect(); }, { once: true });
});

contextBridge.exposeInMainWorld("arckitDesktop", {
  stallOverview: range => ipcRenderer.invoke('arckit:stall-overview', range),
  stallPrompt: () => ipcRenderer.invoke('arckit:stall-prompt'),
  saveStallPrompt: template => ipcRenderer.invoke('arckit:stall-prompt-save', template),
  stallAnalysis: range => ipcRenderer.invoke('arckit:stall-analysis', range),
  clearStalls: tokens => ipcRenderer.invoke('arckit:stall-clear', tokens),
  initialAppearance: ipcRenderer.sendSync("arckit:appearance-initial"),
  getAppearance: () => ipcRenderer.invoke("arckit:appearance-get"),
  setAppearance: preference => ipcRenderer.invoke("arckit:appearance-set", preference),
  onAppearanceChanged: listener => { const handler = (_event, value) => listener(value); ipcRenderer.on("arckit:appearance-changed", handler); return () => ipcRenderer.removeListener("arckit:appearance-changed", handler); },
  setWorkspaceSurface: surface => ipcRenderer.invoke('arckit:workspace-surface',surface),
  projectWorkbenchDetail: (id, options) => ipcRenderer.invoke('arckit:project-workbench-detail',id,options),
  projectWorkbenchCommand: (action,input) => ipcRenderer.invoke('arckit:project-workbench-command',action,input),
  automationDecisionReviews: projectIds => ipcRenderer.invoke('arckit:automation-decision-reviews', projectIds),
  engineeringSnapshot: () => ipcRenderer.invoke('arckit:engineering-snapshot'),
  engineeringUpdate: input => ipcRenderer.invoke('arckit:engineering-update', input),
  onEngineeringEvent: listener => { const handler = (_event, value) => listener(value); ipcRenderer.on('arckit:engineering-event', handler); return () => ipcRenderer.removeListener('arckit:engineering-event', handler); },
  windowControlMode: process.platform === "darwin" ? "native-macos" : "custom",
  getWindowState: () => ipcRenderer.invoke("arckit:window-state"),
  minimizeWindow: () => ipcRenderer.invoke("arckit:window-minimize"),
  toggleMaximizeWindow: () => ipcRenderer.invoke("arckit:window-toggle-maximize"),
  closeWindow: () => ipcRenderer.invoke("arckit:window-close"),
  getSetupReadiness: () => ipcRenderer.invoke("arckit:setup-status"),
  checkSetupReadiness: (input) => ipcRenderer.invoke("arckit:setup-check", input),
  applySetupPlan: (input) => ipcRenderer.invoke("arckit:setup-apply", input),
  recoverSetupUpgrade: (input) => ipcRenderer.invoke("arckit:setup-recover-upgrade", input),
  planSetupRemoval: (managedPaths) => ipcRenderer.invoke("arckit:setup-removal-plan", managedPaths),
  removeManagedSetupPaths: (input) => ipcRenderer.invoke("arckit:setup-remove", input),
  confirmCodexSetup: (input) => ipcRenderer.invoke("arckit:codex-setup-confirm", input),
  installCodex: (input) => ipcRenderer.invoke("arckit:codex-setup-install", input),
  updateCodex: (input) => ipcRenderer.invoke("arckit:codex-setup-update", input),
  migrateCodexToStandalone: (input) => ipcRenderer.invoke("arckit:codex-setup-migrate", input),
  loginCodex: (input) => ipcRenderer.invoke("arckit:codex-setup-login", input),
  loginCodexWithSecret: (input) => ipcRenderer.invoke("arckit:codex-setup-login-secret", input),
  cancelCodexSetup: (input) => ipcRenderer.invoke("arckit:codex-setup-cancel", input),
  logoutCodex: (input) => ipcRenderer.invoke("arckit:codex-setup-logout", input),
  recheckCodexSetup: () => ipcRenderer.invoke("arckit:codex-setup-recheck"),
  checkCodexUpdates: () => ipcRenderer.invoke("arckit:codex-setup-check-updates"),
  continueFromSetup: () => ipcRenderer.invoke("arckit:setup-continue"),
  pickProject: () => ipcRenderer.invoke("arckit:pick-project"),
  listRuns: (filter) => ipcRenderer.invoke("arckit:list-runs", filter),
  listMessages: (projectId, sessionId) => ipcRenderer.invoke("arckit:list-messages", projectId, sessionId),
  releaseSnapshot: () => ipcRenderer.invoke("arckit:release-snapshot"),
  releaseDetail: id => ipcRenderer.invoke("arckit:release-detail", id),
  releaseCommand: (action, input) => ipcRenderer.invoke("arckit:release-command", action, input),
  releaseChat: input => ipcRenderer.invoke("arckit:release-chat", input),
  onReleaseEvent: listener => {
    const handler = (_event, payload) => listener(payload);
    ipcRenderer.on("arckit:release-event", handler);
    return () => ipcRenderer.off("arckit:release-event", handler);
  },
  productSnapshot: (input) => ipcRenderer.invoke("arckit:product-snapshot", input),
  productDetail: (id) => ipcRenderer.invoke("arckit:product-detail", id),
  productCommand: (action, input) => ipcRenderer.invoke("arckit:product-command", action, input),
  pickProductWorkspace: (input) => ipcRenderer.invoke("arckit:product-pick-workspace", input),
  pickProductMaterial: (input) => ipcRenderer.invoke("arckit:product-pick-material", input),
  openProductAsset: (input) => ipcRenderer.invoke("arckit:product-open-asset", input),
  productChat: (input) => ipcRenderer.invoke("arckit:product-chat", input),
  onProductEvent: (listener) => {
    const handler = (_event, payload) => listener(payload);
    ipcRenderer.on("arckit:product-event", handler);
    return () => ipcRenderer.off("arckit:product-event", handler);
  },
  chatConsultationsList: () => ipcRenderer.invoke("arckit:chat-consultations-list"),
  chatConsultationsDetail: input => ipcRenderer.invoke("arckit:chat-consultations-detail", input),
  chatConsultationsOpen: input => ipcRenderer.invoke("arckit:chat-consultations-open", input),
  chatNativeCatalog: input => ipcRenderer.invoke("arckit:chat-native-catalog", input),
  scheduledTasks: (action, input) => ipcRenderer.invoke("arckit:scheduled-tasks", action, input),
  chatFiles: (action, input) => ipcRenderer.invoke("arckit:chat-files", action, input),
  onChatFilesEvent: listener => { const handler = (_event, value) => listener(value); ipcRenderer.on('arckit:chat-files-event', handler); return () => ipcRenderer.removeListener('arckit:chat-files-event', handler); },
  chatGit: (action, input) => ipcRenderer.invoke('arckit:chat-git', action, input),
  onChatGitEvent: listener => { const handler = (_event, value) => listener(value); ipcRenderer.on('arckit:chat-git-event', handler); return () => ipcRenderer.removeListener('arckit:chat-git-event', handler); },
  chatNativeCreate: input => ipcRenderer.invoke("arckit:chat-native-create", input),
  chatNativeBind: input => ipcRenderer.invoke("arckit:chat-native-bind", input),
  chatNativeOpen: input => ipcRenderer.invoke("arckit:chat-native-open", input),
  chatSnapshot: (input) => ipcRenderer.invoke("arckit:chat-snapshot", input),
  createChat: (input) => ipcRenderer.invoke("arckit:chat-create", input),
  selectChat: (input) => ipcRenderer.invoke("arckit:chat-select", input),
  setChatActivity: (input) => ipcRenderer.invoke("arckit:chat-activity", input),
  renameChat: (input) => ipcRenderer.invoke("arckit:chat-rename", input),
  deleteChat: (input) => ipcRenderer.invoke("arckit:chat-delete", input),
  sendChatMessage: (input) => ipcRenderer.invoke("arckit:chat-send", input),
  interruptChat: (input) => ipcRenderer.invoke("arckit:chat-interrupt", input),
  decideChatApproval: (input) => ipcRenderer.invoke("arckit:chat-approval-decision", input),
  networkStatus: (input) => ipcRenderer.invoke('arckit:network-status', input),
  testNetwork: (consumer) => ipcRenderer.invoke('arckit:network-test', { consumer }),
  getSettings: () => ipcRenderer.invoke("arckit:get-settings"),
  listCodexModels: () => ipcRenderer.invoke("arckit:list-codex-models"),
  updateSettings: (input) => ipcRenderer.invoke("arckit:update-settings", input),
  getProductFeedbackStatus: () => ipcRenderer.invoke("arckit:product-feedback-status"),
  openProductFeedback: (mode) => ipcRenderer.invoke("arckit:product-feedback-open", mode),
  refreshProductFeedbackUnread: () => ipcRenderer.invoke("arckit:product-feedback-refresh-unread"),
  getAuthStatus: () => ipcRenderer.invoke("arckit:auth-status"),
  sendAuthVerification: (input) => ipcRenderer.invoke("arckit:auth-send-verification", input),
  loginWithCode: (input) => ipcRenderer.invoke("arckit:auth-login", input),
  logoutAuth: (input) => ipcRenderer.invoke("arckit:auth-logout", input),
  automationSnapshot: (filter) => ipcRenderer.invoke("arckit:automation-snapshot", filter),
  runActivitySnapshot: (runId) => ipcRenderer.invoke("arckit:run-activity-snapshot", runId),
  selectAutomationExecution: (executionId) => ipcRenderer.invoke("arckit:automation-select-execution", executionId),
  syncAutomation: () => ipcRenderer.invoke("arckit:automation-sync"),
  syncWork: () => ipcRenderer.invoke("arckit:work-sync"),
  setAutomationEnabled: (enabled) => ipcRenderer.invoke("arckit:automation-enabled", enabled),
  setQueuePaused: (paused) => ipcRenderer.invoke("arckit:automation-pause", paused),
  bindAutomationProject: (remoteProjectId, localProjectId) => (
    ipcRenderer.invoke("arckit:automation-bind-project", remoteProjectId, localProjectId)
  ),
  setProjectParticipation: (remoteProjectId, participating) => (
    ipcRenderer.invoke("arckit:automation-project-participation", remoteProjectId, participating)
  ),
  updateAutomationTaskState: (input) => ipcRenderer.invoke("arckit:automation-task-state", input),
  submitIntervention: (input) => ipcRenderer.invoke("arckit:automation-intervene", input),
  manageAutomationExecution: (input) => ipcRenderer.invoke("arckit:automation-execution-manage", input),
  submitAcceptanceFeedback: (input) => ipcRenderer.invoke("arckit:automation-acceptance-feedback", input),
  stopAutomationRun: (input) => ipcRenderer.invoke("arckit:automation-stop", input),
  handoffAutomationToCli: (input) => ipcRenderer.invoke("arckit:automation-handoff-cli", input),
  reopenAutomationCli: (input) => ipcRenderer.invoke("arckit:automation-reopen-cli", input),
  resumeAutomationRuntime: (input) => ipcRenderer.invoke("arckit:automation-resume-runtime", input),
  confirmAutomationExternalDependency: (input) => ipcRenderer.invoke("arckit:automation-confirm-external-dependency", input),
  resolveAutomationRecovery: (input) => ipcRenderer.invoke("arckit:automation-recovery", input),
  platformSnapshot: (input) => ipcRenderer.invoke("arckit:platform-snapshot", input),
  platformWorkQuery: (input) => ipcRenderer.invoke("arckit:platform-work-query", input),
  createWorkset: (input) => ipcRenderer.invoke("arckit:platform-workset-create", input),
  updateWorkset: (input) => ipcRenderer.invoke("arckit:platform-workset-update", input),
  deleteWorkset: (worksetId) => ipcRenderer.invoke("arckit:platform-workset-delete", worksetId),
  setActiveWorkset: (worksetId) => ipcRenderer.invoke("arckit:platform-workset-active", worksetId),
  setWorkspacePreference: (projectId, input) => (
    ipcRenderer.invoke("arckit:platform-workspace-preference", projectId, input)
  ),
  setWorkInspectorWidth: (widthPx) => ipcRenderer.invoke("arckit:platform-work-inspector-width", widthPx),
  executePlatformAction: (command, input) => ipcRenderer.invoke("arckit:platform-action", command, input),
  getFeedbackV2Messages: (input) => invokeFeedbackV2("arckit:feedback-v2-messages", input),
  sendFeedbackV2Reply: (input) => invokeFeedbackV2("arckit:feedback-v2-reply", input),
  markFeedbackV2Read: (input) => invokeFeedbackV2("arckit:feedback-v2-read", input),
  ignoreFeedbackV2: (input) => invokeFeedbackV2("arckit:feedback-v2-ignore", input),
  restoreFeedbackV2: (input) => invokeFeedbackV2("arckit:feedback-v2-restore", input),
  updateFeedbackV2: (input) => invokeFeedbackV2("arckit:feedback-v2-update", input),
  deleteFeedbackV2: (input) => invokeFeedbackV2("arckit:feedback-v2-delete", input),
  convertFeedbackV2ToTask: (input) => invokeFeedbackV2("arckit:feedback-v2-convert", input),
  openFeedbackV2Attachment: (input) => invokeFeedbackV2("arckit:feedback-v2-attachment-open", input),
  openFeedbackAttachment: (value) => ipcRenderer.invoke("arckit:feedback-attachment-open", value),
  
  // 智能客服相关接口
  retrieveFeedback: (input) => invokeFeedbackV2("arckit:feedback-retrieve", input),
  runFeedbackTriage: (input) => invokeFeedbackV2("arckit:feedback-triage", input),
  confirmFeedbackDraft: (input) => invokeFeedbackV2("arckit:feedback-draft-confirm", input),
  rejectFeedbackDraft: (input) => invokeFeedbackV2("arckit:feedback-draft-reject", input),
  createFeedbackDraft: (input) => invokeFeedbackV2("arckit:feedback-draft-create", input),
  
  // 客户代码仓库管理
  listCustomerCodeRepos: (projectId) => ipcRenderer.invoke("arckit:customer-code-repos-list", projectId),
  createCustomerCodeRepo: (input) => ipcRenderer.invoke("arckit:customer-code-repo-create", input),
  syncCustomerCodeRepo: (input) => ipcRenderer.invoke("arckit:customer-code-repo-sync", input),
  deleteCustomerCodeRepo: (input) => ipcRenderer.invoke("arckit:customer-code-repo-delete", input),
  // 知识库 — 检索测试（直查项目索引）
  searchKnowledgeCode: (input) => ipcRenderer.invoke("arckit:knowledge-search-code", input),
  previewImage: (input) => ipcRenderer.invoke("arckit:image-preview", input),
  openImageViewer: (input) => ipcRenderer.invoke("arckit:image-viewer-open", input),
  openWorkExternalLink: (value) => ipcRenderer.invoke("arckit:work-external-link-open", value),
  pickWorkTaskAttachment: (input) => ipcRenderer.invoke("arckit:work-task-attachment-pick", input),
  previewWorkTaskAttachment: (input) => ipcRenderer.invoke("arckit:work-task-attachment-preview", input),
  openWorkTaskAttachment: (input) => ipcRenderer.invoke("arckit:work-task-attachment-open", input),
  onWindowState: (listener) => {
    const handler = (_event, state) => listener(state);
    ipcRenderer.on("arckit:window-state-changed", handler);
    return () => ipcRenderer.off("arckit:window-state-changed", handler);
  },
  onProductFeedbackUnread: (listener) => {
    const handler = (_event, count) => listener(count);
    ipcRenderer.on("arckit:product-feedback-unread", handler);
    return () => ipcRenderer.off("arckit:product-feedback-unread", handler);
  },
  onEvent: (listener) => {
    const handler = (_event, payload) => listener(payload);
    ipcRenderer.on("arckit:event", handler);
    return () => ipcRenderer.off("arckit:event", handler);
  },
  onAutomationEvent: (listener) => {
    const handler = (_event, payload) => listener(payload);
    ipcRenderer.on("arckit:automation-event", handler);
    return () => ipcRenderer.off("arckit:automation-event", handler);
  },
  onWorkSyncEvent: (listener) => {
    const handler = (_event, payload) => listener(payload);
    ipcRenderer.on("arckit:work-sync-event", handler);
    return () => ipcRenderer.off("arckit:work-sync-event", handler);
  },
  onChatEvent: (listener) => {
    const handler = (_event, payload) => listener(payload);
    ipcRenderer.on("arckit:chat-event", handler);
    return () => ipcRenderer.off("arckit:chat-event", handler);
  },
  onSetupEvent: (listener) => {
    const handler = (_event, payload) => listener(payload);
    ipcRenderer.on("arckit:setup-event", handler);
    return () => ipcRenderer.off("arckit:setup-event", handler);
  }
});
