const { contextBridge, ipcRenderer } = require("electron");

const calls = [];
let codexSettings = { model: "gpt-6-astra", reasoning_effort: "high" };
let codexSaveFails = false;
let codexCatalogFails = false;
const automationListeners = new Set();
const workSyncListeners = new Set();
const chatListeners = new Set();
const taskStates = ["pending_review", "pending", "in_progress", "completed", "accepted", "cancelled", "blocked"];
const workDetailRefreshTest = process.env.ARCORBIT_WORK_DETAIL_REFRESH_FIXTURE === "1";
const taskAttachments = workDetailRefreshTest ? {
  "W-11": [{ id: "TA-W-11-1", task_id: "W-11", creator_id: "7", type: "text", content: "[image](work/W-11/progress.png) Preview update", created_at: "2026-08-25T10:00:00Z" }]
} : {};
let workQueryDelayMs = 0;
let workQueryFailure = "";
let workQueryScenarios = [];
let platformSnapshotBarrier = null;
let acceptanceActionBarrier = null;
let settingsBarrier = null;
let createdTaskSequence = 0;
let taskReplacementScenario = "success";
let taskUpdateFailure = "";
const feedbackV2ImageTest = process.env.ARCORBIT_ELECTRON_FEEDBACK_V2_TEST === "1";
const workAcceptanceReplacementTest = process.env.ARCORBIT_WORK_ACCEPTANCE_REPLACEMENT_TEST === "1";
const workAcceptanceLogoutTest = process.env.ARCORBIT_WORK_ACCEPTANCE_LOGOUT_TEST === "1";
const todayCreateIdentityMode = String(process.env.ARCORBIT_TODAY_CREATE_IDENTITY_MODE || "");
const chatFilesNavigationFixture = process.env.ARCORBIT_CHAT_FILES_FIXTURE === "1";
const chatStreamPerformanceTest = process.env.ARCORBIT_CHAT_STREAM_PERFORMANCE_FIXTURE === "1";
const chatContentOverflowTest = process.env.ARCORBIT_CHAT_CONTENT_OVERFLOW_FIXTURE === "1";
const codexSettingsFixture = process.env.ARCORBIT_CODEX_SETTINGS_FIXTURE === "1";
const scheduledTasksFixture = process.env.ARCORBIT_SCHEDULED_TASKS_FIXTURE === "1";
const autoChatFixture = process.env.ARCORBIT_AUTO_CHAT_FIXTURE === "1";
const releaseFixture = process.env.ARCORBIT_RELEASE_FIXTURE === '1';
const chatFixtureEnabled = autoChatFixture || chatStreamPerformanceTest || chatContentOverflowTest || codexSettingsFixture || scheduledTasksFixture || releaseFixture;
const knowledgeRepos = [];
let knowledgeRepoSequence = 0;
let chatSnapshotDelayMs = 0;
let delayedSession = '', releaseSnapshot;
let chatNativeDelayMs = 0;
let chatNativeTaskCount = 1;
let chatStreamEmitted = 0;
let chatStreamTimer = null;
const chatSessions = scheduledTasksFixture ? [
  { id: "CHAT-SCHEDULED", project_id: "local-11", remote_project_id: "11", task_id: "81", title: "反馈摘要会话", status: "completed" }
] : chatStreamPerformanceTest ? [
  { id: "CHAT-A", project_id: "local-11", title: "Streaming session", status: "running", error: "", retry_client_request_id: "", created_at: "2026-08-29T00:00:00Z", updated_at: "2026-08-29T00:01:00Z" },
  { id: "CHAT-B", project_id: "local-11", title: "Switch target", status: "completed", error: "", retry_client_request_id: "", created_at: "2026-08-28T00:00:00Z", updated_at: "2026-08-28T00:01:00Z" }
] : chatContentOverflowTest ? [
  { id: "CHAT-OVERFLOW", project_id: "local-11", title: "Structured result overflow", status: "completed", error: "", retry_client_request_id: "", created_at: "2026-09-01T00:00:00Z", updated_at: "2026-09-01T00:01:00Z" }
] : [];
const oversizedStructuredResult = JSON.stringify({
  schema_version: "arckit-overflow-fixture/v1",
  unbroken_payload: "LongStructuredResultValue".repeat(360),
  rows: Array.from({ length: 90 }, (_, index) => ({ index, value: `row-${index}` }))
}, null, 2);
const chatMessages = chatStreamPerformanceTest ? {
  "CHAT-A": [
    ...Array.from({ length: 60 }, (_, index) => ({ id: `HISTORY-${index}`, role: index % 2 ? "assistant" : "user", kind: "text", content: `History ${index} ${"bounded conversation content ".repeat(3)}`, status: "completed", created_at: `2026-08-29T00:00:${String(index).padStart(2, "0")}Z`, updated_at: `2026-08-29T00:00:${String(index).padStart(2, "0")}Z` })),
    { id: "STREAM-MESSAGE", role: "assistant", kind: "text", content: "", status: "running", created_at: "2026-08-29T00:01:00Z", updated_at: "2026-08-29T00:01:00Z" }
  ],
  "CHAT-B": [
    ...Array.from({ length: 60 }, (_, index) => ({ id: `TARGET-HISTORY-${index}`, role: index % 2 ? "assistant" : "user", kind: "text", content: `Target history ${index} ${"independent reading position ".repeat(3)}`, status: "completed", created_at: `2026-08-28T00:00:${String(index).padStart(2, "0")}Z`, updated_at: `2026-08-28T00:00:${String(index).padStart(2, "0")}Z` })),
    { id: "TARGET-MESSAGE", role: "assistant", kind: "text", content: "Target transcript", status: "completed", created_at: "2026-08-28T00:01:00Z", updated_at: "2026-08-28T00:01:00Z" }
  ]
} : chatContentOverflowTest ? {
  "CHAT-OVERFLOW": [
    { id: "OVERFLOW-MESSAGE", role: "assistant", kind: "text", content: `$arckit-tech 已形成稳定结果：\n\n\`\`\`json\n${oversizedStructuredResult}\n\`\`\``, status: "completed", created_at: "2026-09-01T00:01:00Z", updated_at: "2026-09-01T00:01:00Z" }
  ]
} : {};
let selectedChatSessionId = chatStreamPerformanceTest ? "CHAT-A" : chatContentOverflowTest ? "CHAT-OVERFLOW" : "";
let failedFeedbackV2ImagePreview = false;
const memberAddAccountId = process.env.ARCORBIT_MEMBER_ADD_UUID_FIXTURE === "1" ? "22d52ac6-1cf7-41a9-8314-a1cc0b95de2c" : "7";
const automation = {
  enabled: false, queue_paused: false, source_status: "healthy", synced_at: "2026-08-18T00:00:00Z",
  user: { id: memberAddAccountId, name: "Glare" },
  local_projects: [{ id: "local-11", name: "ArcOrbit Local", path: "/repo/arcorbit" }],
  projects: [
    { id: "11", name: "ArcOrbit", local_project_id: "local-11", participating: true, eligible: true, source_status: "healthy", task_counts: { pending: 1 } },
    { id: "12", name: "Workshop Todo", local_project_id: "", participating: false, eligible: false, source_status: "healthy", task_counts: { pending: 0 } },
    { id: "21", name: "Personal Lab", local_project_id: "", participating: false, eligible: false, source_status: "healthy", task_counts: { pending: 1 } }
  ],
  tasks: [
    { id: "W-RUNNING", project_id: "11", project_name: "ArcOrbit", title: "Running work", content: "Inspect the associated Runtime", state: "in_progress", state_label: "进行中", acceptance_feedback_items: [], eligible: false, local_project_path: "/repo/arcorbit" },
    { id: "W-COMPLETED", project_id: "11", project_name: "ArcOrbit", title: "Completed work", content: "Ready for acceptance check", state: "completed", state_label: "已完成", acceptance_feedback_items: [{ feedback_id: "AF-WRAP", original_feedback: `验收问题${"UnbrokenAcceptanceIssue".repeat(18)}`, progress: `进展${"UnbrokenProgress".repeat(12)}`, status: "queued" }], eligible: false },
    { id: "W-ACCEPTED", project_id: "11", project_name: "ArcOrbit", title: "Accepted work", content: "Already accepted", state: "accepted", state_label: "已验收", acceptance_feedback_items: [], eligible: false }
  ], queue: [], todo_queue: [],
  blocked_pending_tasks: [], state_counts: { pending: 2 },
  active_executions: [
    { execution_id: "EXECUTION-OUTSIDE", workspace_key: "local-21", task_id: "T-21", project_id: "21", task_title: `Outside Workset active execution\n${"👩‍💻".repeat(65)}`, phase: "remote_completion_pending", case_id: "CASE-OUTSIDE", run_id: "RUN-OUTSIDE" },
    { execution_id: "EXECUTION-W-RUNNING", workspace_key: "local-11", task_id: "W-RUNNING", project_id: "11", task_title: "Running work", phase: "running", case_id: "CASE-W-RUNNING", run_id: "RUN-W-RUNNING" }
  ],
  active_execution: { execution_id: "EXECUTION-OUTSIDE", workspace_key: "local-21", task_id: "T-21", project_id: "21", task_title: `Outside Workset active execution\n${"👩‍💻".repeat(65)}`, phase: "remote_completion_pending", case_id: "CASE-OUTSIDE", run_id: "RUN-OUTSIDE" },
  active_task: { task_id: "T-21", project_id: "21", task_title: `Outside Workset active execution\n${"👩‍💻".repeat(65)}`, phase: "remote_completion_pending", case_id: "CASE-OUTSIDE", run_id: "RUN-OUTSIDE" },
  active_run: null,
  attention_items: [],
  recovery_items: [{ id: "RECOVERY-global", type: "multiple_active_tasks", task_id: "multiple", project_id: "", message: "Global recovery remains visible", freeze_scope: "global", responsibility: "operator", actions: ["retry_sync"] }],
  recent_completions: [{ task_id: "W-COMPLETED", project_id: "11", run_id: "RUN-W-COMPLETED", title: "Completed work", completed_at: "2026-08-25T12:00:00Z" }],
  acceptance_feedback_queue: [
    { feedback_id: "AF-11", source_project_id: "11", source_task_id: "T-11", original_feedback: "Workset feedback", progress: "queued", status: "queued", queue_position: 1 },
    { feedback_id: "AF-21", source_project_id: "21", source_task_id: "T-21", original_feedback: "Outside feedback", progress: "queued", status: "queued", queue_position: 2 }
  ],
  acceptance_feedback_counts: { open: 2 }, health: { state: "ready", label: "待命", tone: "success" }
};
const projects = [
  { id: "11", name: "ArcOrbit", organization_id: "31", git_url: "https://example.test/arcorbit", current_user_id: "7", current_user_role: "owner", local_project_path: "/repo/arcorbit", participating: true, eligible: true },
  { id: "12", name: "Workshop Todo", organization_id: "31", git_url: "", current_user_id: "8", current_user_role: "member", local_project_path: "", participating: false, eligible: false },
  { id: "21", name: "Personal Lab", organization_id: "", git_url: "", current_user_id: "7", current_user_role: "owner", local_project_path: "", participating: false, eligible: false }
];
const members = [
  { id: "91", user_id: "7", organization_id: "31", username: "Glare", role: "owner", is_me: true, created_at: "2026-01-01" },
  { id: "92", user_id: "8", organization_id: "31", username: "Lin", role: "admin", is_me: false, created_at: "2026-02-01" }
];
const projectMembers = [
  { id: "101", user_id: "7", project_id: "11", project_name: "ArcOrbit", username: "Glare", role: "owner", duty: "产品与实现", is_me: true },
  { id: "102", user_id: "8", project_id: "11", project_name: "ArcOrbit", username: "Lin", role: "member", duty: "反馈运营", is_me: false },
  { id: "104", user_id: "9", project_id: "11", project_name: "ArcOrbit", username: "", role: "member", duty: "姓名缺失回归", is_me: false },
  { id: "103", user_id: "8", project_id: "12", project_name: "Workshop Todo", username: "Lin", role: "owner", duty: "产品", is_me: false }
];
const tags = [
  { id: "201", project_id: "11", project_name: "ArcOrbit", name: "[Bug](#ffff0000)" },
  { id: "202", project_id: "11", project_name: "ArcOrbit", name: "[Desktop](#ff6b7280)" },
  { id: "203", project_id: "12", project_name: "Workshop Todo", name: "[Docs](#ff2563eb)" }
];
const platform = {
  generated_at: "2026-08-18T00:00:00Z", source_status: "healthy", user: { id: memberAddAccountId, name: "Glare" },
  worksets: [{ id: "WORKSET-DEFAULT", name: "核心推进", project_ids: ["11", "12"] }],
  active_workset: { id: "WORKSET-DEFAULT", name: "核心推进", project_ids: ["11", "12"] },
  projects, organizations: [{ id: "31", name: "飞天橙子", description: "产品组织" }],
  organization_scopes: [{ id: "31", name: "飞天橙子", description: "产品组织", current_user_role: "owner", project_visibility: "all_projects", members, projects: projects.slice(0, 2), degraded: false }],
  personal_projects: [projects[2]], organization_members: members, project_members: projectMembers,
  product_workspaces: projects.slice(0, 2).map((project) => ({
    ...project,
    preference: {},
    task_counts: project.id === "11" ? { pending: 4, completed: 1, accepted: 1 } : { pending: 1 },
    feedback_count: 0,
    members: projectMembers.filter((member) => member.project_id === project.id),
    tasks: [],
    feedback_v1: [],
    feedback_management: feedbackV2ImageTest && project.id === "11"
      ? { status: "available", features: { messages: true, mark_read: true }, errors: {}, unread_count: 1, unread_feedback_ids: ["F-11-V2"] }
      : { status: "unavailable", features: {}, errors: {}, unread_count: 0, unread_feedback_ids: [] },
    tags: tags.filter((tag) => tag.project_id === project.id)
  })),
  members: projectMembers,
  tasks: [
    { id: "W-RUNNING", project_id: "11", project_name: "ArcOrbit", title: "Running work", content: "Inspect the associated Runtime", state: "in_progress", terminal: false, priority: 99, raw: { priority: 1 }, executor_id: "7", assignee: { id: "7", username: "Glare" }, tags: "" },
    { id: "W-11", project_id: "11", project_name: "ArcOrbit", title: "legacy unbounded task title", content: `Verify Work state scope\n${"👩‍💻".repeat(65)}`, state: "pending", terminal: false, priority: 99, raw: { priority: 1 }, executor_id: "7", assignee: null, tags: "201" },
    { id: "W-NAMELESS", project_id: "11", project_name: "ArcOrbit", title: "Member without a name", content: "Resolve a project member without exposing the id", state: "pending", terminal: false, priority: 97, raw: { priority: 1 }, executor_id: "9", assignee: null, tags: "" },
    { id: "W-UNKNOWN", project_id: "11", project_name: "ArcOrbit", title: "Unknown executor", content: "Keep an unresolved executor id internal", state: "pending", terminal: false, priority: 96, raw: { priority: 1 }, executor_id: "999", assignee: null, tags: "" },
    { id: "W-UNASSIGNED", project_id: "11", project_name: "ArcOrbit", title: "Unassigned task", content: "Show the unassigned state", state: "pending", terminal: false, priority: 95, raw: { priority: 1 }, executor_id: "", assignee: null, tags: "" },
    { id: "W-COMPLETED", project_id: "11", project_name: "ArcOrbit", title: "Completed work", content: "Ready for acceptance check", state: "completed", terminal: true, creator_id: "7", creator: { name: "测试提交者" }, priority: 99, raw: { priority: 1 }, executor_id: "7", assignee: { id: "7", username: "Glare" }, tags: "" },
    { id: "W-ACCEPTED", project_id: "11", project_name: "ArcOrbit", title: "Accepted work", content: "Already accepted", state: "accepted", terminal: true, priority: 99, raw: { priority: 1 }, executor_id: "7", assignee: { id: "7", username: "Glare" }, tags: "" },
    { id: "W-12", project_id: "12", project_name: "Workshop Todo", title: "Other project work", content: "Must be filtered", state: "pending", terminal: false, priority: 98, raw: { priority: 2 }, executor_id: "8", assignee: { id: "8", username: "Lin" }, tags: "203" }
  ],
  task_replacements: workAcceptanceReplacementTest ? [{
    id: "11:completed-newest",
    source_task_id: "completed-newest",
    source_project_id: "11",
    target_task_id: "W-12-NEW",
    target_project_id: "12",
    error: "Fixture source delete failed"
  }] : [],
  feedback_v1: [
    ...(feedbackV2ImageTest ? [{ id: "F-11-V2", short_id: "FB12", project_id: "11", project_name: "ArcOrbit", feedback_source: "v2", title: "V2 conversation feedback", content: "Validate bilateral message images", priority: "P2", ignored: false, linked_task_id: "", custom_user_id: "v2-customer", user_phone: "", user_email: "", file: "", created_at: "2026-08-20T10:00:00Z", updated_at: "2026-08-20T10:00:00Z", metadata: {} }] : []),
    { id: "F-11", short_id: "FB11", project_id: "11", project_name: "ArcOrbit", title: "Scoped feedback", content: "Visible in the selected product", priority: "P1", ignored: false, linked_task_id: "", custom_user_id: "customer-11", user_phone: "13800000011", user_email: "customer11@example.test", file: "https://example.test/feedback/F-11.png", created_at: "2026-08-19T10:00:00Z", updated_at: "2026-08-19T10:00:00Z", metadata: {} },
    { id: "F-11-LINKED", short_id: "FB10", project_id: "11", project_name: "ArcOrbit", title: "Already linked feedback", content: "Continue from the existing todo", priority: "P2", ignored: false, linked_task_id: "W-11", linked_task_state: "pending", custom_user_id: "customer-linked", user_phone: "", user_email: "", file: "", created_at: "2026-08-18T10:00:00Z", updated_at: "2026-08-18T10:00:00Z", metadata: { task_id: "W-11", task_state: "pending" } },
    { id: "F-12", short_id: "FB12", project_id: "12", project_name: "Workshop Todo", title: "Other feedback", content: "Must be filtered", priority: "P2", ignored: false, linked_task_id: "", created_at: "2026-08-19T08:00:00Z", updated_at: "2026-08-19T08:00:00Z", metadata: {} }
  ], tags,
  automation: { ...automation, acceptance_feedback_counts: { open: 0 } },
  capabilities: { organizations: "available", organization_governance: "available", project_members: "managed_with_permissions_except_direct_add", invitation_lifecycle: "create_once_no_list_or_revoke", feedback_v1: "read_write", feedback_v2: feedbackV2ImageTest ? "available" : "unavailable" }, errors: []
};

if (process.env.ARCORBIT_TODAY_SELECTION_TEST === "1") {
  platform.today_project_ids = [];
  platform.ui_preferences = { today: { selected_project_id: "all", drafts: {} } };
}

if (todayCreateIdentityMode) {
  const globalUserId = "8f14e45f-ea7f-4d31-9f15-0c9f8a7b6c5d";
  platform.user.id = globalUserId;
  automation.user.id = globalUserId;
  platform.active_workset.project_ids = ["11"];
  platform.worksets[0].project_ids = ["11"];
  platform.product_workspaces = platform.product_workspaces
    .filter((workspace) => workspace.id === "11")
    .map((workspace) => ({
      ...workspace,
      current_user_id: todayCreateIdentityMode === "missing" ? "" : "7",
      task_counts: {},
      tasks: []
    }));
  platform.tasks = [];
  automation.tasks = [];
  automation.queue = [];
  automation.todo_queue = [];
  automation.blocked_pending_tasks = [];
  automation.active_executions = [];
  automation.active_execution = null;
  automation.active_task = null;
  automation.active_run = null;
  automation.attention_items = [];
  automation.recovery_items = [];
  automation.recent_completions = [];
  automation.acceptance_feedback_queue = [];
  automation.acceptance_feedback_counts = { open: 0 };
}

if (autoChatFixture) {
  if (process.env.ARCORBIT_PRODUCT_WORKSPACE_ELECTRON_TEST === '1') projects[0].local_project_id = 'local-11';
  projects[2].local_project_id = "local-21";
  automation.projects[2].local_project_id = "local-21";
  automation.local_projects.push({ id: "local-21", name: "Personal Lab Local", path: "/repo/personal-lab" });
  platform.worksets.push({ id: "WORKSET-OTHER", name: "个人推进", project_ids: ["21"] });
  chatSessions.push({ id: "CHAT-T-21", project_id: "local-21", remote_project_id: "21", task_id: "T-21", title: "Outside Workset Chat", status: "completed" });
  chatMessages["CHAT-T-21"] = [{ id: "M-T-21", role: "assistant", content: "Outside Workset transcript", status: "completed" }];
}
if (process.env.ARCORBIT_CHAT_GIT_TEST === '1' || scheduledTasksFixture) { automation.projects[1].local_project_id='local-12'; automation.local_projects.push({id:'local-12',name:'无仓库项目',path:'/fixture/empty'}); }
if (chatFilesNavigationFixture) {
  for (const [id, name] of [["12", "Fixture B"], ["21", "Fixture C"]]) {
    const localId = "local-" + id;
    projects.find(project => project.id === id).local_project_id = localId;
    automation.projects.find(project => project.id === id).local_project_id = localId;
    automation.local_projects.push({id: localId, name, path: "/fixture/" + id});
  }
  platform.active_workset.project_ids = ["11", "12", "21"];
  platform.worksets[0].project_ids = ["11", "12", "21"];
  chatSessions.push({id: "CHAT-PROJECT-B", project_id: "local-12", title: "Project B session", status: "completed"});
}
const noOp = async () => ({});
const fileNavigationDrafts = new Map();
const testChatSnapshotValue = (requested = selectedChatSessionId) => ({
  generated_at: new Date().toISOString(),
  projects: chatFixtureEnabled ? automation.local_projects : [],
  sessions: chatSessions.map(session => ({ active: true, ...session })),
  selected_session_id: requested,
  messages: chatMessages[requested] || [],
  draft: chatFilesNavigationFixture ? fileNavigationDrafts.get(requested) || {project_id: "local-11", text: ""} : {project_id: "local-11", text: ""}
});
const testChatSnapshot = async (input = {}) => {
  calls.push(["chatSnapshot", input]);
  if (delayedSession && input.session_id === delayedSession) {
    const captured = structuredClone(testChatSnapshotValue(delayedSession));
    delayedSession = '';
    await new Promise(resolve=>{releaseSnapshot = resolve;});
    return captured;
  }
  if (scheduledTasksFixture) return ipcRenderer.invoke('test:scheduled-chat-snapshot', input);
  if (process.env.ARCORBIT_CHAT_SWITCH_STORAGE_FIXTURE === "1") return ipcRenderer.invoke("test:chat-switch-snapshot", input);
  if (chatSnapshotDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, chatSnapshotDelayMs));
  const requested = String(input.session_id || selectedChatSessionId || "");
  return testChatSnapshotValue(requested);
};
contextBridge.exposeInMainWorld("arckitDesktop", {
  ...(scheduledTasksFixture ? { scheduledTasks: (action, input) => ipcRenderer.invoke("arckit:scheduled-tasks", action, input) } : {}),
  ...(process.env.ARCORBIT_CHAT_FILES_FIXTURE === "1" ? {
    chatFiles: (action,input) => ipcRenderer.invoke('arckit:chat-files',action,input)
  } : autoChatFixture || releaseFixture ? {
    chatFiles: async (action, input) => ({
      workspace: input?.project_id, name: input?.project_id, entries: [], directory_revision: "1"
    })
  } : {}),
  ...(process.env.ARCORBIT_RELEASE_FIXTURE === "1" ? {
    releaseSnapshot: () => ipcRenderer.invoke("fixture:release-snapshot"),
    releaseDetail: id => ipcRenderer.invoke("fixture:release-detail", id),
    releaseCommand: (action,input) => ipcRenderer.invoke("fixture:release-command",action,input),
    releaseChat: input => ipcRenderer.invoke("fixture:release-chat",input),
    setTestReleaseReceipt: async receipt => {
      const id = 'CHAT-RELEASE';
      if (!chatSessions.some(session => session.id === id)) {
        chatSessions.push({id,project_id:'local-11',remote_project_id:'11',title:'Fixture release',status:'completed'});
      }
      selectedChatSessionId = id;
      chatMessages[id] = [{id:'M-RELEASE',kind:'tool',role:'tool',status:'completed',native_result:receipt}];
    },
    onReleaseEvent: listener => { const fn=(_e,event)=>listener(event);ipcRenderer.on("fixture:release-event",fn);return ()=>ipcRenderer.off("fixture:release-event",fn); }
  } : process.env.ARCORBIT_WORK_DETAIL_REFRESH_FIXTURE === '1' ? {
    releaseCommand: async (action,{project_id}) => {
      if (action !== 'publication.detail') throw Error('Unexpected Release fixture command');
      const project = platform.product_workspaces.find(item=>String(item.id)===project_id);
      return {project:{id:project_id,name:project?.name || '',path:project?.local_project_path || ''},definitions:[],publications:[]};
    }
  } : {}),
  ...(process.env.ARCORBIT_PRODUCT_FIXTURE === "1" ? {
    productSnapshot: input => ipcRenderer.invoke("fixture:product-snapshot", input),
    productDetail: id => ipcRenderer.invoke("fixture:product-detail", id),
    productCommand: (action,input) => ipcRenderer.invoke("fixture:product-command",action,input),
    productChat: input => ipcRenderer.invoke("fixture:product-chat",input),
    pickProductMaterial: input => ipcRenderer.invoke("fixture:product-pick",input),
    onProductEvent: listener => { const fn=(_e,event)=>listener(event);ipcRenderer.on("fixture:product-event",fn);return ()=>ipcRenderer.off("fixture:product-event",fn); }
  } : {}),
  getWindowState: async () => ({ maximized: false, minimized: false }),
  minimizeWindow: noOp,
  toggleMaximizeWindow: async () => ({ maximized: false, minimized: false }),
  closeWindow: noOp,
  onWindowState: () => () => {},
  getSetupReadiness: async () => ({ status: "ready", first_install: false, checks: [], distribution: {}, counts: {} }),
  continueFromSetup: noOp,
  getSettings: async () => {
    if (settingsBarrier) {
      const barrier = settingsBarrier;
      barrier.markReached();
      await barrier.release;
      if (settingsBarrier === barrier) settingsBarrier = null;
    }
    return { task_source: { enabled: true, auth_mode: "nebula", ...(autoChatFixture?{base_url:'https://example.test'}:{}) }, codex_proxy: {}, codex: codexSettings };
  },
  getProductFeedbackStatus: async () => ({
    integration_mode: "sdk-webview", sdk_auth_mode: "apiKey", notifications_enabled: true,
    credential_strategy: "operator-injected", configured: true, project_id: 107, unread_count: 0
  }),
  openProductFeedback: async () => ({ status: "opened", mode: "submit" }),
  refreshProductFeedbackUnread: async () => ({ status: "ready", unread_count: 0 }),
  getAuthStatus: async () => ({ status: "authenticated", authenticated: true, identity: "glare@example.test", masked_identity: "g***@example.test" }),
  setTestChatNativeTaskCount: async count => { chatNativeTaskCount = count; },
  setTestChatNativeDelay: async ms => { chatNativeDelayMs = ms; },
  chatNativeCatalog: async input => { calls.push(['chatNativeCatalog', input]); if(chatNativeDelayMs)await new Promise(resolve=>setTimeout(resolve,chatNativeDelayMs)); const value={project_id:input.project_id,capabilities:[{id:'create',kind:'native',label:'创建待办'},{id:'summarize',kind:'native',label:'整理为待办'}],skills:[{id:'fixture-skill',kind:'skill',label:'测试已启用技能',project_id:input.project_id}],files:[{id:'README.md',path:'README.md',kind:'file',label:'README.md',project_id:input.project_id}],tasks:[{id:'TASK-1',title:'待办上下文',content:'待办上下文',state:'pending_review',project_id:input.project_id,session_id:'CHAT-B'}]};if(chatNativeTaskCount>1)value.tasks=Array.from({length:chatNativeTaskCount},(_,i)=>({...value.tasks[0],id:'TASK-'+i,title:'待办上下文 '+i}));value.filter_members=[{user_id:'7',username:'成员甲'},{user_id:'8',username:'成员乙'}];value.filter_tags=[{id:'ui',name:'界面'}];const f=input.task_filters||{};value.task_list=value.tasks.filter(t=>(!f.states?.length||f.states.includes(t.state))&&(!f.search_key||t.content.includes(f.search_key))&&(!f.priorities?.length||f.priorities.includes('1')));return value;},
  runActivitySnapshot:async id=>({run:{id,activity:id==='old-run'?{current_step:'Historical step'}:{}}}),
  ...(autoChatFixture?{
    projectWorkbenchDetail:async task_id=>{
      const task={id:task_id,state:'pending_review'};
      const executions=(automation.active_executions||[]).filter(row=>row.task_id===task_id);
      const history=task_id==='T-21'?[{task_id,project_id:'21',history_id:'older',run_id:'old-run',status:'completed',started_at:'2026-12-02T00:00:00Z'}]:[];
      const decisions=task_id==='T-21'?[{id:'review',reason:'Review history option',options:[{id:'a',label:'Ready',description:'Option A'}],recommended_option:'a',selected_option:'a',review_status:'pending',execution_status:'adopted',assumptions:[],missing_information:[],evidence:[],feedback:[]}]:[];
      return {task,executions,history,decisions,recovery:[],attention:[],scene:{revision:1,content_history:[]}};
    },
    chatConsultationsList:async()=>[{id:1,subject:'Inbox request',viewer_id:7,requester_id:8,expert_id:7,waiting_for_id:7,unread:true,revision:1}],
  }:{}),
  chatNativeOpen: async input => {calls.push(['chatNativeOpen',input]);if((input.task_id==='W-RUNNING' || autoChatFixture)){
    const id='CHAT-'+input.task_id; if(!chatSessions.some(s=>s.id===id))chatSessions.push({id,project_id:input.project_id,task_id:input.task_id,title:'Running work',status:'completed'});
    return {session_id:id};
  }return {session_id:'CHAT-B'}},
  chatSnapshot: testChatSnapshot,
  createChat: async (input = {}) => {
    calls.push(["createChat", input]);
    if (scheduledTasksFixture) return ipcRenderer.invoke('test:scheduled-chat-draft', input);
    if (chatFilesNavigationFixture) {
      const {session_id = "", ...draft} = input;
      fileNavigationDrafts.set(session_id, draft);
      selectedChatSessionId = session_id;
      return input.response === "ack" ? {saved: true, session_id, project_id: draft.project_id} : testChatSnapshotValue();
    }
    if (process.env.ARCORBIT_CHAT_SWITCH_STORAGE_FIXTURE === "1") return ipcRenderer.invoke("test:chat-switch-draft", input);
    if (process.env.ARCORBIT_CHAT_DRAFT_STORAGE_FIXTURE === "1") return ipcRenderer.invoke("test:chat-draft-save", input);
    return codexSettingsFixture || autoChatFixture ? testChatSnapshotValue("") : {};
  },
  selectChat: async ({ session_id: sessionId }) => {
    selectedChatSessionId = String(sessionId || "");
    calls.push(["selectChat", { session_id: selectedChatSessionId }]);
    if (scheduledTasksFixture) return ipcRenderer.invoke('test:scheduled-chat-select', { session_id: selectedChatSessionId });
    if (process.env.ARCORBIT_CHAT_SWITCH_STORAGE_FIXTURE === "1") return ipcRenderer.invoke("test:chat-switch-select", { session_id: selectedChatSessionId });
    return testChatSnapshotValue(selectedChatSessionId);
  },
  setChatActivity: async ({ session_id, active }) => {
    const session = chatSessions.find(item => item.id === session_id);
    if (!session) throw new Error('Unknown fixture Chat session');
    calls.push(['setChatActivity', { session_id, active }]);
    session.active = active;
    return { session_id, active };
  },
  deleteChat: noOp, renameChat: noOp,
  interruptChat: noOp, decideChatApproval: noOp,
  sendChatMessage: async (input = {}) => {
    calls.push(["sendChatMessage", input]);
    if (input.product_context && autoChatFixture) {
      if (input.text === "模拟超时" && calls.filter(([op,arg]) => op === "sendChatMessage" && arg.text === input.text).length === 1) throw Error("连接超时");
      if (input.text === "后台回复") await new Promise(resolve => setTimeout(resolve,350));
      const id = input.session_id || (input.product_context.product_id === "11" ? "CHAT-FEEDBACK" : "CHAT-QUESTION");
      if (!input.session_id) chatSessions.push({id,project_id:input.project_id,remote_project_id:input.product_context.product_id,title:"产品临时提问",status:"completed"});
      chatMessages[id] = [{id:"M-Q",role:"assistant",content:"回答 " + input.text,status:"completed"}];
      const ref = input.native_context.refs.find(r => r.kind === "feedback");
      if (ref) chatMessages[id].push({id:"M-F",role:"tool",kind:"tool",status:"completed",content:"反馈已读取",
        native_result:{action:"feedback.read",status:"completed",product_action:true,project_id:ref.remote_project_id,feedback_id:ref.id}});
      return testChatSnapshotValue(id);
    }
    return scheduledTasksFixture ? ipcRenderer.invoke('test:scheduled-chat-send', input) : {};
  },
  automationSnapshot: async (input) => process.env.ARCORBIT_TODAY_ACCEPTANCE_FIXTURE === "1"
    ? ipcRenderer.invoke("test:today-acceptance:automation", input) : automation,
  selectAutomationExecution: async (executionId) => {
    calls.push(["selectAutomationExecution", executionId]);
    const execution = automation.active_executions.find((item) => item.execution_id === executionId);
    if (!execution) throw new Error(`Unknown execution ${executionId}`);
    automation.selected_execution_id = execution.execution_id;
    automation.active_execution = execution;
    automation.active_task = { ...execution, local_project_path: execution.project_id === "11" ? "/repo/arcorbit" : "" };
    automation.active_run = {
      id: execution.run_id,
      project_id: execution.project_id,
      task_id: execution.task_id,
      session_id: `SESSION-${execution.task_id}`,
      status: "running",
      activity: {}
    };
    return automation;
  },
  platformSnapshot: async (input) => {
    if (process.env.ARCORBIT_TODAY_ACCEPTANCE_FIXTURE === "1") return ipcRenderer.invoke("test:today-acceptance:platform", input);
    calls.push(["platformSnapshot", input]);
    const barrier = platformSnapshotBarrier;
    if (barrier) {
      barrier.markReached();
      await barrier.release;
      if (platformSnapshotBarrier === barrier) platformSnapshotBarrier = null;
    }
    return platform;
  },
  listCustomerCodeRepos: async () => ({ code: 0, data: [...knowledgeRepos] }),
  createCustomerCodeRepo: async (input) => {
    knowledgeRepoSequence += 1;
    const repo = {
      id: String(knowledgeRepoSequence),
      customer_id: input.customer_id,
      repo_url: input.repo_url || "",
      repo_path: input.repo_path || "",
      branch: input.branch || "main",
      auto_sync: Boolean(input.auto_sync),
      status: "ready",
      created_at: new Date().toISOString()
    };
    knowledgeRepos.push(repo);
    return { code: 0, data: repo };
  },
  syncCustomerCodeRepo: async (input) => {
    const repo = knowledgeRepos.find((item) => String(item.id) === String(input.repo_id));
    if (repo) repo.status = "ready";
    return { code: 0, data: { repo_id: input.repo_id, status: "ready" } };
  },
  deleteCustomerCodeRepo: async (input) => {
    const index = knowledgeRepos.findIndex((item) => String(item.id) === String(input.repo_id));
    if (index >= 0) knowledgeRepos.splice(index, 1);
    return { code: 0, data: null };
  },
  searchKnowledgeCode: async () => ({ code: 0, data: [] }),
  platformWorkQuery: async (input) => {
    calls.push(["platformWorkQuery", input]);
    const scenario = workQueryScenarios.shift() || null;
    const delayMs = scenario ? scenario.delay_ms : workQueryDelayMs;
    const sourceTasks = scenario ? scenario.tasks : platform.tasks;
    if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
    if (workQueryFailure) {
      const message = workQueryFailure;
      workQueryFailure = "";
      throw new Error(message);
    }
    const scoped = sourceTasks.filter((task) => (
      (input.project_id === "all" || String(task.project_id) === String(input.project_id))
      && (!input.search_key || `${task.title} ${task.content}`.toLowerCase().includes(String(input.search_key).toLowerCase()))
    ));
    const selected = scoped.filter((task) => task.state === input.state);
    const offset = Math.max(0, Number(input.offset) || 0);
    const limit = Math.max(1, Number(input.limit) || 80);
    const tasks = selected.slice(offset, offset + limit);
    const taskTrees = platform.product_workspaces
      .filter((workspace) => input.project_id === "all" || String(workspace.id) === String(input.project_id))
      .map((workspace) => {
        const matches = selected.filter((task) => String(task.project_id) === String(workspace.id));
        return { project_id: String(workspace.id), total: matches.length, matched_total: matches.length, tasks: [] };
      });
    return {
      schema_version: "arcorbit-work-query/v1",
      query_key: input.query_key,
      generated_at: new Date().toISOString(),
      source_status: "healthy",
      active_workset: platform.active_workset,
      projects: platform.projects.filter((project) => input.project_id === "all" || String(project.id) === String(input.project_id)),
      product_workspaces: platform.product_workspaces
        .filter((workspace) => input.project_id === "all" || String(workspace.id) === String(input.project_id))
        .map((workspace) => ({ ...workspace, tasks: tasks.filter((task) => String(task.project_id) === String(workspace.id)), task_counts: Object.fromEntries(taskStates.map((state) => [state, scoped.filter((task) => String(task.project_id) === String(workspace.id) && task.state === state).length])), task_tree: taskTrees.find((tree) => tree.project_id === String(workspace.id)) || null })),
      tasks,
      task_trees: taskTrees,
      tags: platform.tags.filter((tag) => input.project_id === "all" || String(tag.project_id) === String(input.project_id)),
      window: { offset, limit, returned: tasks.length, total: selected.length, has_more: offset + tasks.length < selected.length },
      errors: []
    };
  },
  onSetupEvent: () => () => {},
  onAutomationEvent: (listener) => { automationListeners.add(listener); return () => automationListeners.delete(listener); },
  onWorkSyncEvent: (listener) => { workSyncListeners.add(listener); return () => workSyncListeners.delete(listener); },
  onEvent: () => () => {}, onChatEvent: (listener) => {
    if (scheduledTasksFixture) {
      const handler=(_event,payload)=>listener(payload);
      ipcRenderer.on('test:scheduled-chat-event',handler);
      return ()=>ipcRenderer.off('test:scheduled-chat-event',handler);
    }
    chatListeners.add(listener);
    return () => chatListeners.delete(listener);
  }, onProductFeedbackUnread: () => () => {},
  setActiveWorkset: async (id) => { calls.push(["setActiveWorkset", id]); },
  syncAutomation: async () => { calls.push(["syncAutomation", {}]); return automation; },
  syncWork: noOp,
  setAutomationEnabled: noOp, setQueuePaused: noOp,
  getFeedbackV2Messages: async (input) => {
    calls.push(["getFeedbackV2Messages", input]);
    const messages = [{
      id: "M-F-11-V2-1", sender_type: "customer", content: "V2 message with a screenshot", created_at: "2026-08-20T10:05:00Z",
      attachments: [{ id: "A-F-11-V2-1", type: "image", object_key: "feedback/F-11-V2/reply.png", file_name: "reply.png", mime_type: "image/png" }]
    }];
    if (process.env.ARCORBIT_KB_DETAIL_FIXTURE === "1") {
      messages.push({ id: "M-F-11-V2-DRAFT", sender_type: "system", state: "pending_review", content: "【进展草稿】已定位到登录按钮事件绑定问题，修复验证中。", metadata: JSON.stringify({ source_files: ["src/auth/login.ts"] }), created_at: "2026-08-20T10:06:00Z" });
      messages.push({ id: "M-F-11-V2-2", sender_type: "developer", content: "收到，正在处理，稍后同步进展。", created_at: "2026-08-20T10:07:00Z" });
    }
    return messages;
  },
  markFeedbackV2Read: async (input) => { calls.push(["markFeedbackV2Read", input]); return { marked_count: 1 }; },
  updateWorkset: async (input) => { calls.push(["updateWorkset", input]); platform.active_workset.project_ids = input.project_ids; return input; },
  executePlatformAction: async (command, input) => {
    calls.push([command, input]);
    if (command === "project.member.candidates") return { status: "ready", candidates: [...members, { id: "501", user_id: "99", organization_id: "31", username: "New Member", role: "member" }], members: projectMembers.filter((member) => member.project_id === input.project_id) };
    if (command === "project.member.add") {
      const member = { id: "601", user_id: "99", project_id: input.project_id, username: "New Member", role: "member" };
      projectMembers.push(member);
      return { status: "completed", member };
    }

    if (command === "task.update" && taskUpdateFailure) {
      const message = taskUpdateFailure;
      taskUpdateFailure = "";
      throw new Error(message);
    }
    if (command === "task.update" && acceptanceActionBarrier) {
      const barrier = acceptanceActionBarrier;
      const task = platform.tasks.find((item) => String(item.id) === String(input.task_id));
      if (task) task.state = String(input.state);
      for (const listener of workSyncListeners) listener({ type: "work.changed", task_id: String(input.task_id) });
      barrier.markEventEmitted();
      await barrier.release;
      if (acceptanceActionBarrier === barrier) acceptanceActionBarrier = null;
      return task || { id: String(input.task_id), state: String(input.state) };
    }
    if (command === "task.update") {
      const task = platform.tasks.find((item) => String(item.id) === String(input.task_id));
      const automationTask = automation.tasks.find((item) => String(item.id) === String(input.task_id));
      for (const target of [task, automationTask].filter(Boolean)) {
        for (const key of ["content", "state", "executor_id", "father_id", "tags"]) {
          if (Object.hasOwn(input, key)) target[key] = input[key];
        }
        if (Object.hasOwn(input, "priority")) target.raw = { ...(target.raw || {}), priority: input.priority };
      }
      for (const listener of workSyncListeners) listener({ type: "work.changed", task_id: String(input.task_id) });
      return task || { id: String(input.task_id), state: String(input.state || input.expected_state || "") };
    }
    if (command === "task.attachments.list") return taskAttachments[String(input.task_id)] || [];
    if (command === "task.attachment.create") return { id: `TA-${String(input.task_id)}-NEW`, task_id: String(input.task_id), creator_id: "7", type: input.type, content: input.content };
    if (command === "task.replace_project") {
      if (taskReplacementScenario === "create_failure") throw new Error("Fixture target create failed");
      if (taskReplacementScenario === "delete_failure") {
        return {
          status: "partial",
          error: { code: "source_delete_failed", message: "Fixture source delete failed" },
          partial_result: {
            status: "source_delete_failed",
            replacement_id: "11:W-11",
            source_task_id: "W-11",
            source_project_id: "11",
            target_task_id: "W-12-NEW",
            target_project_id: "12"
          }
        };
      }
      return { status: "completed", source_task_id: "W-11", source_project_id: "11", target_task_id: "W-12-NEW", target_project_id: "12" };
    }
    if (command === "task.replace_project.retry_delete") {
      return { status: "completed", outcome: "source_deleted", source_task_id: "W-11", source_project_id: "11", target_task_id: "W-12-NEW", target_project_id: "12" };
    }
    if (command === "task.replace_project.keep_both") {
      return { status: "completed", outcome: "kept_both", source_task_id: "W-11", source_project_id: "11", target_task_id: "W-12-NEW", target_project_id: "12" };
    }
    if (command === "task.create") {
      const projectId = String(input.project_id);
      const project = projects.find((item) => item.id === projectId);
      const workspace = platform.product_workspaces.find((item) => String(item.id) === projectId);
      const member = projectMembers.find((item) => item.project_id === projectId && String(item.user_id) === String(input.executor_id));
      const taskState = String(input.state || "pending_review");
      const task = {
        id: `W-LOCAL-${++createdTaskSequence}`,
        project_id: projectId,
        project_name: project?.name || `Project ${projectId}`,
        content: input.content,
        state: taskState,
        terminal: false,
        priority: 0,
        raw: { priority: input.priority },
        executor_id: String(input.executor_id || ""),
        assignee: member ? { id: String(member.user_id), username: member.username } : null,
        tags: input.tags || "",
        created_at: "2026-08-24T12:00:00Z",
        updated_at: "2026-08-24T12:00:00Z"
      };
      platform.tasks.push(task);
      if (workspace) workspace.task_counts[taskState] = Number(workspace.task_counts[taskState] || 0) + 1;
      if (String(input.executor_id) === String(workspace?.current_user_id || automation.user.id)) {
        automation.tasks.push({
          ...task,
          state_label: taskState === "pending" ? "待处理" : "待评审",
          local_project_path: "/repo/arcorbit",
          eligible: taskState === "pending",
          eligibility_reason: taskState === "pending" ? "任务可进入自动领取" : "任务当前不是待处理状态",
          acceptance_feedback_items: []
        });
        for (const listener of automationListeners) listener({ type: "automation.changed", reason: "project-refresh", projectId });
      }
      return task;
    }
    if (command.endsWith(".invite")) return { invite_code: "ABCD1234", invite_link: "https://example.test/invite/ABCD1234", role: input.role, expires_at: "2026-08-19T00:00:00Z", max_uses: Number(input.max_uses), used_count: 0 };
    if (command === "tag.create") {
      const tag = { id: String(204 + tags.length), project_id: String(input.project_id), project_name: projects.find((project) => project.id === String(input.project_id))?.name || "", name: input.name };
      tags.push(tag);
      return tag;
    }
    if (command === "tag.update") {
      const tag = tags.find((item) => item.id === String(input.tag_id));
      if (tag) tag.name = input.name;
      return tag || {};
    }
    if (command === "tag.delete") {
      const index = tags.findIndex((item) => item.id === String(input.tag_id));
      if (index >= 0) tags.splice(index, 1);
      return { deleted: index >= 0 };
    }
    return { ok: true };
  },
  previewImage: async (input) => {
    calls.push(["previewImage", input]);
    if (feedbackV2ImageTest && input.source === "feedback-v2" && !failedFeedbackV2ImagePreview) {
      failedFeedbackV2ImagePreview = true;
      throw new Error("Fixture V2 image preview failed once");
    }
    return { data_url: "data:image/png;base64,AQID" };
  },
  openImageViewer: async (input) => { calls.push(["openImageViewer", input]); return { opened: true }; },
  openFeedbackAttachment: async (value) => { calls.push(["openFeedbackAttachment", value]); return { opened: true }; },
  previewWorkTaskAttachment: async (input) => {
    calls.push(["previewWorkTaskAttachment", input]);
    if (workDetailRefreshTest) await new Promise((resolve) => setTimeout(resolve, 500));
    return { data_url: "data:image/png;base64,AQID" };
  },
  pickWorkTaskAttachment: async () => null,
  openWorkTaskAttachment: async (input) => { calls.push(["openWorkTaskAttachment", input]); return { opened: true }; },
  openWorkExternalLink: async (value) => { calls.push(["openWorkExternalLink", value]); return { opened: true }; },
  getTestCalls: async () => calls,
  setTestChatSnapshotDelay: async (value) => { chatSnapshotDelayMs = Math.max(0, Number(value) || 0); },
  emitTestChatStream: async ({ count = 200, interval_ms: intervalMs = 1 } = {}) => {
    if (chatStreamTimer) clearInterval(chatStreamTimer);
    chatStreamEmitted = 0;
    chatStreamTimer = setInterval(() => {
      chatStreamEmitted += 1;
      const message = chatMessages["CHAT-A"]?.find((item) => item.id === "STREAM-MESSAGE");
      if (message) {
        message.content += "x";
        message.updated_at = new Date().toISOString();
        for (const listener of chatListeners) listener({ type: "chat.message.changed", session_id: "CHAT-A", messages: [{ ...message }] });
      }
      if (chatStreamEmitted >= count) {
        clearInterval(chatStreamTimer);
        chatStreamTimer = null;
      }
    }, Math.max(1, Number(intervalMs) || 1));
    return { started: true };
  },
  getTestChatStreamState: async () => ({ emitted: chatStreamEmitted, active: Boolean(chatStreamTimer) }),
  holdSessionRead: id=>{delayedSession=id;},
  hasHeldRead: ()=>Boolean(releaseSnapshot),
  finishHeldRead: ()=>{releaseSnapshot();releaseSnapshot=undefined;},
  revokeTestSession: async id => {
    const index = chatSessions.findIndex(s=>s.id===id);
    if (index < 0) throw Error('Missing session');
    chatSessions.splice(index,1);
    for (const listener of chatListeners) listener({type:'chat.session.deleted',session_id:id});
  },
  emitTestChatEvent: async (event) => { for (const listener of chatListeners) listener(event); },
  setTestTaskReplacementScenario: async (value) => { taskReplacementScenario = String(value || "success"); },
  failNextTestTaskUpdate: async (message) => { taskUpdateFailure = String(message || "Fixture task update failed"); },
  setTestPlatformSnapshotDelay: async (value) => { workQueryDelayMs = Math.max(0, Number(value) || 0); },
  queueTestPlatformWorkQueries: async (scenarios) => {
    workQueryScenarios = (Array.isArray(scenarios) ? scenarios : []).map((scenario) => ({
      delay_ms: Math.max(0, Number(scenario?.delay_ms) || 0),
      tasks: Array.isArray(scenario?.tasks) ? scenario.tasks : []
    }));
  },
  failNextTestPlatformSnapshot: async (message) => { workQueryFailure = String(message || "Work query failed"); },
  setTestVisibleProjects: async (ids) => {
    platform.projects = projects.filter(project => ids.includes(project.id));
    platform.product_workspaces = platform.product_workspaces.filter(project => ids.includes(project.id));
  },
  setTestPlatformTasks: async (tasks) => {
    platform.tasks = Array.isArray(tasks) ? tasks : [];
    platform.product_workspaces = platform.product_workspaces.map((workspace) => {
      const workspaceTasks = platform.tasks.filter((task) => String(task.project_id) === String(workspace.id));
      const taskCounts = workspaceTasks.reduce((counts, task) => ({ ...counts, [task.state]: Number(counts[task.state] || 0) + 1 }), {});
      return { ...workspace, task_counts: taskCounts };
    });
  },
  pickProject: async () => ({ id: "local-new", name: "New Local", path: "/repo/new-local" }),
  setProjectParticipation: noOp,
  bindAutomationProject: async (remoteId, localId) => { calls.push(["bindAutomationProject", { remoteId, localId }]); return {}; },
  listRuns: async () => [], listMessages: async () => [],
  checkSetupReadiness: async () => ({ status: "ready", first_install: false, checks: [], distribution: {}, counts: {} }),
  applySetupPlan: noOp, recoverSetupUpgrade: noOp, planSetupRemoval: noOp, removeManagedSetupPaths: noOp,
  setTodayPreference: async (input) => {
    if (process.env.ARCORBIT_TODAY_ACCEPTANCE_FIXTURE === "1") return ipcRenderer.invoke("test:today-acceptance:preference", input);
    if (process.env.ARCORBIT_TODAY_SELECTION_TEST === "1") {
      calls.push(["setTodayPreference", input]);
      platform.ui_preferences.today = input;
    }
    return noOp();
  },
  submitAcceptanceFeedback: async (input) => process.env.ARCORBIT_TODAY_ACCEPTANCE_FIXTURE === "1"
    ? ipcRenderer.invoke("test:today-acceptance:submit", input) : noOp(), submitIntervention: noOp,
  resolveAutomationRecovery: async (input) => { calls.push(["resolveAutomationRecovery", input]); return {}; },
  updateAutomationTaskState: async (input) => { calls.push(["updateAutomationTaskState", input]); return {}; },
  handoffAutomationToCli: noOp, reopenAutomationCli: noOp, resumeAutomationRuntime: noOp, stopAutomationRun: noOp,
  sendAuthVerification: noOp, loginWithCode: noOp,
  logoutAuth: async () => workAcceptanceLogoutTest ? {
    authentication: { status: "logged_out", authenticated: false },
    requires_confirmation: false
  } : undefined,
  listCodexModels: async () => {
    calls.push(["listCodexModels"]);
    await new Promise((resolve) => setTimeout(resolve, 100));
    return codexCatalogFails ? { status: "unavailable", models: [] } : { status: "available", models: [
      { model: "gpt-6-astra", displayName: "Astra", reasoningEfforts: ["high", "medium"] },
      { model: "test-model", displayName: "Test model", reasoningEfforts: ["low", "max"] }
    ] };
  },
  setTestCodexFailures: async (input) => { codexSaveFails = input.save; codexCatalogFails = input.catalog; },
  updateSettings: async (input) => {
    calls.push(["updateSettings", input]);
    if (codexSaveFails) throw new Error("fixture disk failure");
    if (input.codex) codexSettings = { ...codexSettings, ...input.codex };
    return { task_source: { enabled: true, auth_mode: "nebula" }, codex_proxy: {}, codex: codexSettings };
  },
  setTestRecoveryItems: async (items) => { automation.recovery_items = items; },
  setTestActiveExecutions: async (items) => { automation.active_executions = Array.isArray(items) ? items : []; },
  ...(autoChatFixture ? {
    setTestAutoCompletion: async (item) => {
      automation.recent_completions = [item];
      for (const listener of automationListeners) listener({ type: 'automation.changed' });
    },
    setTestConversationExecution: async ({ id, projectId, title, turn, message }) => {
      let session = chatSessions.find(item => item.id === id);
      if (!session) {
        session = { id, project_id: projectId, title };
        chatSessions.push(session);
      }
      session.chat_turn = turn;
      session.status = turn.status;
      if (message) chatMessages[id] = [{ id: `M-${id}`, role: 'assistant', content: message, status: 'completed' }];
      for (const listener of chatListeners) listener({ type: 'chat.turn.completed', session_id: id });
    },
  } : {}),
  armTestPlatformSnapshotBarrier: async () => {
    let markReached;
    let release;
    platformSnapshotBarrier = {
      reached: new Promise((resolve) => { markReached = resolve; }),
      release: new Promise((resolve) => { release = resolve; }),
      markReached,
      releaseBarrier: release
    };
  },
  waitForTestPlatformSnapshotBarrier: async () => platformSnapshotBarrier?.reached,
  releaseTestPlatformSnapshotBarrier: async () => platformSnapshotBarrier?.releaseBarrier(),
  armTestAcceptanceActionBarrier: async () => {
    let markEventEmitted;
    let releaseBarrier;
    acceptanceActionBarrier = {
      eventEmitted: new Promise((resolve) => { markEventEmitted = resolve; }),
      release: new Promise((resolve) => { releaseBarrier = resolve; }),
      markEventEmitted,
      releaseBarrier
    };
  },
  waitForTestAcceptanceActionEvent: async () => acceptanceActionBarrier?.eventEmitted,
  releaseTestAcceptanceAction: async () => acceptanceActionBarrier?.releaseBarrier(),
  armTestSettingsBarrier: async () => {
    let markReached;
    let releaseBarrier;
    settingsBarrier = {
      reached: new Promise((resolve) => { markReached = resolve; }),
      release: new Promise((resolve) => { releaseBarrier = resolve; }),
      markReached,
      releaseBarrier
    };
  },
  waitForTestSettingsBarrier: async () => settingsBarrier?.reached,
  releaseTestSettingsBarrier: async () => settingsBarrier?.releaseBarrier(),
  setTestWorkRuntimeWorkspaceValid: async (valid) => {
    const localPath = valid ? "/repo/arcorbit" : "";
    const task = automation.tasks.find((item) => item.id === "W-RUNNING");
    const workspace = platform.product_workspaces.find((item) => item.id === "11");
    if (task) task.local_project_path = localPath;
    if (workspace) workspace.local_project_path = localPath;
  },
  emitTestAutomationEvent: async (event = { type: "automation.changed" }) => {
    for (const listener of automationListeners) listener(event);
  },
  emitTestWorkSyncEvent: async (event = { type: "work-sync.changed" }) => {
    for (const listener of workSyncListeners) listener(event);
  },
  ...(process.env.ARCORBIT_UNIFIED_CONVERSATION_FIXTURE === '1' ? require('./unified-conversation-preload.cjs') : {}),
  ...(process.env.ARCORBIT_CHAT_GIT_TEST === '1' ? {chatGit:(action,input)=>ipcRenderer.invoke('test:chat-git',action,input),onChatGitEvent:listener=>{const handler=(_e,state)=>listener(state);ipcRenderer.on('test:chat-git-event',handler);return()=>ipcRenderer.off('test:chat-git-event',handler);}} : {}),
  ...(process.env.ARCORBIT_AUTO_CONVERSATION_TEST === '1' ? require('./automation-conversation-preload.cjs')(automation) : {})
});
