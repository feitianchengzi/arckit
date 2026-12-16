import "../src/desktop-env.mjs";
import { randomUUID } from 'node:crypto';
import { createNetworkContext } from '../src/network-context.mjs';
import { configuredProxy } from '../src/network-settings.mjs';
import { tracedIpcHandler } from '../src/desktop/stall-operations.mjs';
import { createStallMonitor } from '../src/desktop/stall-monitor.mjs';
import { createTaskConversation } from '../src/task-conversation.mjs';
import { createChatNative } from '../src/chat-native.mjs';
import { createChatConsultations } from '../src/chat-consultations.mjs';
import { createChatFiles } from '../src/chat-files.mjs';
import { createChatGit } from '../src/chat-git.mjs';
import { createChatFilesLeaveGuard } from './chat-files-leave.mjs';
import { registerChatFilesIpc } from './chat-files-ipc.mjs';
import { createAppearance, appearanceBackground, registerAppearanceIpc } from '../src/desktop/appearance.mjs';
import { createSoftwareCapabilities } from '../src/workbench/software-capabilities.mjs';
import { createProjectWorkbench } from '../src/workbench/coordinator.mjs';
import { createWorkbenchAgentBridge } from '../src/workbench/agent-bridge.mjs';
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, net, powerMonitor, session, shell, utilityProcess, WebContentsView } from "electron";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { readFile, stat, writeFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

import { createDesktopRunManager } from "../src/desktop-run-manager.mjs";
import { createReleaseCoordinator } from "../src/release/release-coordinator.mjs";
import { createProductCoordinator } from "../src/product-coordinator.mjs";
import { createChatCoordinator } from "../src/chat-coordinator.mjs";
import { createAutomationCoordinator } from "../src/automation-coordinator.mjs";
import { createScheduledTaskService } from "../src/scheduling/service.mjs";
import { createScheduledTaskManagement } from "../src/scheduling/management.mjs";
import { createScheduledTaskDispatcher, scheduledWorkspaceBusy } from "../src/scheduling/dispatch.mjs";
import { createCodexExecutableResolver } from "../src/codex-executable-resolver.mjs";
import { activeCodexOwnersFromStore, codexProbeFromSetupSnapshot, createCodexSetupManager, runControlledProcess } from "../src/codex-setup-manager.mjs";
import {
  createCodexUpdateChecker,
  inspectCodexOwnerCapabilities,
  resolveCodexInstallationOwners
} from "../src/codex-installation-lifecycle.mjs";
import { createCodexOwnerReceiptStore } from "../src/codex-owner-receipt-store.mjs";
import { createInteractiveCodexCliLauncher } from "../src/interactive-cli-launcher.mjs";
import { createPlatformCoordinator } from "../src/platform-coordinator.mjs";
import { createSceneSkillProvisioningManager as createSkillProvisioningManager } from "../src/scene-skill-provisioning.mjs";
import { createSceneSkillManager } from "../src/scene-skill-manager.mjs";
import { createWorkshopTaskSource } from "../src/task-source-adapter.mjs";
import { canonicalArcOrbitUserDataPath } from "../src/desktop-user-data.mjs";
import { createElectronUtilityRuntimeHost } from "../src/electron-utility-runtime-host.mjs";
import { createProductFeedbackService } from "../src/product-feedback-service.mjs";
import { createProductFeedbackSurface } from "../src/product-feedback-window.mjs";
import { requireFeedbackAttachmentUrl } from "../src/feedback-attachment-url.mjs";
import { requireWorkExternalLinkUrl } from "../src/work-external-link.mjs";
import { WORK_TASK_FILE_MAX_BYTES, WORK_TASK_IMAGE_MAX_BYTES, requireTrustedResourceUrl } from "../src/work-task-attachment-resource.mjs";
import { createImageViewer } from "../src/work-task-image-viewer.mjs";
import { installMainWindowNavigationBoundary } from "../src/desktop-navigation-boundary.mjs";
import { checkCoordinatedDesktopSetupReadiness, combineDesktopSetupReadiness, shouldStartAutomationAfterSetupReadiness } from "../src/desktop-setup-readiness-context.mjs";
import { registerCodexSetupIpc } from "../src/desktop/codex-setup-ipc.mjs";
import { createWorkshopRealtimeAdapter } from "../src/workshop-realtime-adapter.mjs";
import { createWorkSyncCoordinator } from "../src/work-sync-coordinator.mjs";
import { mainWindowChromeOptions, mainWindowState, observeMainWindowState, performMainWindowAction } from "../src/main-window-controls.mjs";
import feedbackV2Ipc from "./feedback-v2-ipc.cjs";

const { settleFeedbackV2Ipc } = feedbackV2Ipc;

const desktopDir = dirname(fileURLToPath(import.meta.url));
const runtimeRoot = dirname(desktopDir);
// Headless read-only transport, before any Desktop state initialization.
// Packaged builds deliberately disable Electron RunAsNode.
if (process.argv.includes('--arcforge-catalog')) {
  const query = join(app.isPackaged ? process.resourcesPath : join(runtimeRoot,'dist-package/resources'), 'provisioning/arcforge-provider/dist/provider/catalog-query.js');
  await import(pathToFileURL(query).href);
  await new Promise(resolve => process.stdout.write('', resolve));
  app.exit(process.exitCode || 0);
  await new Promise(() => {});
}
const rendererLoadSmoke = process.argv.includes("--renderer-load-smoke");
const rendererSmokeUserData = String(process.env.ARCORBIT_RENDERER_SMOKE_USER_DATA || "").trim();

if (rendererLoadSmoke && rendererSmokeUserData) {
  if (!isAbsolute(rendererSmokeUserData)) throw new Error("ARCORBIT_RENDERER_SMOKE_USER_DATA must be an absolute path.");
  app.setPath("userData", resolve(rendererSmokeUserData));
} else {
  app.setPath("userData", canonicalArcOrbitUserDataPath(app.getPath("appData")));
}

let mainWindow;
let appearance;
let runManager;
let networkContext;
let automationCoordinator;
let scheduledTaskService;
let scheduledTaskManagement;
let scheduledTaskDispatcher;
let scheduledTaskAccountScope;
let scheduledTaskTimer;
let scheduledTaskReconciliation;
let chatCoordinator;
let chatNative;
let chatConsultations;
let chatFiles;
let chatGit;
const chatFilesLeave=createChatFilesLeaveGuard(()=>mainWindow);
let projectWorkbench;
let workbenchAgentBridge;
let productCoordinator;
let releaseCoordinator;
let platformCoordinator;
let workshopService;
let stallMonitor;
let skillProvisioningManager;
let sceneSkillManager;
let codexSetupManager;
let productFeedbackService;
let imageViewer;
let workshopRealtimeAdapter;
let consultationRealtimeAdapter;
let reconcileConsultationRealtime;
let workSyncCoordinator;
let quitAfterCleanup = false;
let syncTimer;
let realtimeSubscriptionTimer;
let productFeedbackUnreadTimer;
let automationStarted = false;
let stopObservingMainWindowState = () => {};

app.whenReady().then(async () => {
  stallMonitor = createStallMonitor({
    directory: join(app.getPath("userData"), "diagnostics", "stalls"),
    version: app.getVersion(), getMetrics: () => app.getAppMetrics()
  });
  powerMonitor.on('suspend', () => stallMonitor?.suspend());
  powerMonitor.on('resume', () => stallMonitor?.resume());
  appearance = await createAppearance({ path: join(app.getPath("userData"), "appearance.json"), nativeTheme });
  appearance.subscribe(snapshot => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setBackgroundColor(appearanceBackground(snapshot));
      mainWindow.webContents.send("arckit:appearance-changed", snapshot);
    }
  });
  const codexExecutableResolver = createCodexExecutableResolver();
  const runtimeHost = createElectronUtilityRuntimeHost(utilityProcess);
  if (process.argv.includes("--runtime-host-smoke")) {
    await runRuntimeHostSmoke(runtimeHost);
    return;
  }
  runManager = createDesktopRunManager({
    getTaskAgentEnvironment: input => workbenchAgentBridge?.environment(input) || {},
    getTaskChatAccountScope: view => workbenchAccountScope(view),
    runtimeRoot,
    runtimeCwd: app.isPackaged ? process.resourcesPath : runtimeRoot,
    dataDir: join(app.getPath("userData"), "runtime"),
    runtimeHost,
    resolveSceneSkills: (scene, projectRoot) => sceneSkillManager.resolveScene(scene, projectRoot),
    getCodexExecutable: () => codexExecutableResolver.getResolved()
  });
  // Warm legacy ownership metadata off the main thread before a history click.
  void runManager.warmConversationIndex().catch(() => {});
  networkContext = createNetworkContext({
    getSettings: () => runManager.getInternalSettings(), applicationSession: session.defaultSession,
    requestFactory: options => net.request(options),
    makeTestSession: () => session.fromPartition(`proxy-test-${randomUUID()}`)
  });
  try { await networkContext.applyApplication(); }
  catch { console.error('应用代理配置未应用，请在网络与代理设置中修复。'); }
  void networkContext.status().catch(() => {});
  powerMonitor.on('resume', () => networkContext.invalidate());
  app.on('login', async (event, webContents, _details, authInfo, callback) => {
    if (!authInfo.isProxy) return;
    event.preventDefault();
    try {
      // Only the application session can use application proxy credentials.
      if (webContents && webContents.session !== session.defaultSession) return callback();
      const config = configuredProxy(await runManager.getInternalSettings(), 'application');
      if (config.mode !== 'manual') return callback();
      const url = new URL(config.manual_url);
      if (url.hostname !== authInfo.host || Number(url.port || (url.protocol === 'https:' ? 443 : 80)) !== authInfo.port) return callback();
      callback(decodeURIComponent(url.username), decodeURIComponent(url.password));
    } catch { callback(); }
  });
  workshopService = createWorkshopTaskSource({
    fetchImpl: (url, init) => networkContext.fetch(url, init),
    readSettings: () => runManager.getTaskSourceSettings(),
    saveSettings: (settings) => runManager.replaceTaskSourceSettings(settings)
  });
  workSyncCoordinator = createWorkSyncCoordinator({
    runManager,
    taskSource: workshopService,
    platformSource: workshopService.platform
  });
  const productFeedbackSurface = createProductFeedbackSurface({
    BrowserWindow,
    WebContentsView,
    shellFile: join(desktopDir, "product-feedback/index.html"),
    shellPreload: join(desktopDir, "product-feedback/preload.cjs"),
    getParentWindow: () => mainWindow,
    onUnreadCount: (count) => productFeedbackService?.acceptUnreadCount(count)
  });
  productFeedbackService = createProductFeedbackService({
    getAuthStatus: () => workshopService.getAuthStatus(),
    getCurrentUser: () => workshopService.getCurrentUser(),
    surface: productFeedbackSurface,
    projectId: process.env.ARCORBIT_FEEDBACK_PROJECT_ID,
    apiKey: process.env.ARCORBIT_FEEDBACK_API_KEY
  });
  productFeedbackService.onUnreadCount((count) => {
    if (!mainWindow?.isDestroyed()) mainWindow.webContents.send("arckit:product-feedback-unread", count);
  });
  const resourcesRoot = app.isPackaged ? process.resourcesPath : join(runtimeRoot, "dist-package", "resources");
  skillProvisioningManager = createSkillProvisioningManager({
    resourcesRoot,
    dataRoot: app.getPath("userData"),
    sourceRoot: app.isPackaged ? '' : resolve(runtimeRoot, '../..'),
    catalogCommand: {executable: process.execPath, args: [...(app.isPackaged ? [] : [fileURLToPath(import.meta.url)]), '--arcforge-catalog']},
    codexProbe: async () => codexProbeFromSetupSnapshot(codexSetupManager.getSnapshot())
  });
  sceneSkillManager = createSceneSkillManager({
    dataRoot: app.getPath('userData'), catalog: skillProvisioningManager.catalog,
    getProjectRoots: async () => (await runManager.readDesktopStore()).projects.map(project => project.path)
  });
  sceneSkillManager.onEvent(snapshot => { if (!mainWindow?.isDestroyed()) mainWindow?.webContents.send('arckit:engineering-event', snapshot); });
  const getApplicationNetworkContext = async () => ({
    env: await networkContext.environment(process.env, 'application'),
    fetchImpl: (url, init) => networkContext.fetch(url, init)
  });
  codexSetupManager = createCodexSetupManager({
    probeExecutable: (input) => codexExecutableResolver.probe(input),
    preferStandalone: () => codexExecutableResolver.preferStandalone(),
    activeOwners: async () => activeCodexOwnersFromStore(await runManager.readDesktopStore()),
    getNetworkContext: getApplicationNetworkContext,
    getAgentNetworkContext: async () => ({ env: await networkContext.environment(process.env, 'codex') }),
    ownerResolver: (installations, context) => resolveCodexInstallationOwners({ installations, ...context }),
    capabilityInspector: (context) => inspectCodexOwnerCapabilities(context),
    updateChecker: createCodexUpdateChecker({ processRunner: runControlledProcess }),
    receiptStore: createCodexOwnerReceiptStore(join(app.getPath("userData"), "codex-owner-receipts.json")),
    recheckReadiness: ({ codexProbe }) => skillProvisioningManager.check({ quiet: true, codexProbeResult: codexProbe })
  });
  const taskConversation = createTaskConversation({ runManager, automation: () => automationCoordinator,
    validateInput: (input, session) => chatNative.supplement(input, session) });
  chatCoordinator = createChatCoordinator({
    conversation: taskConversation,
    runManager,
    acceptedSessionKinds:['chat','automation-task'],
    authorizeSession:(session,context)=>chatNative?.authorizeSession(session,context) ?? true,
    getAccountScope: () => workbenchAccountScope(),
    authorizeProductQuestion: input => chatNative.authorizeProductQuestion(input),
    getTurnContext: input => chatNative.turnContext(input),
    onTurnSettled:async ({sessionId,requestId,cancelled})=>{await chatNative?.settled(sessionId);await projectWorkbench?.settleChat({sessionId,requestId,cancelled});},
    getCodexExecutable: () => codexExecutableResolver.getResolved(),
    setupReadinessPreflight: async (projectRoot) => {
      await codexSetupManager.assertReady();
      return skillProvisioningManager.assertReady(projectRoot);
    }
  });
  chatCoordinator.onEvent((event) => {
    if (event.type === 'chat.turn.completed') void chatGit?.refreshAll();
    if (!mainWindow?.isDestroyed()) mainWindow.webContents.send("arckit:chat-event", event);
  });
  runManager.onEvent(event => {
    const sessionId = event.session_id || event.owner?.session_id || event.run?.session_id || '';
    if (['run.started', 'run.finished'].includes(event.type)) chatCoordinator.notifyExecution(sessionId);
    else if (['run.activity_changed', 'run.conversation_changed'].includes(event.type)) chatCoordinator.notifyConversation(sessionId);
  });
  automationCoordinator = createAutomationCoordinator({
    runManager,
    workSync: workSyncCoordinator,
    taskSource: workshopService,
    setupReadinessPreflight: async (projectRoot) => {
      await codexSetupManager.assertReady();
      return skillProvisioningManager.assertReady(projectRoot);
    },
    cliLauncher: createInteractiveCodexCliLauncher({
      getCodexExecutable: () => codexExecutableResolver.getResolved(),
      getEnvironment: () => networkContext.environment(process.env, 'codex')
    })
  });
  workshopRealtimeAdapter = createWorkshopRealtimeAdapter({
    getSocketOptions: async () => ({ agent: networkContext.websocketAgent }),
    taskSource: workshopService,
    readProjectState: (projectId) => workSyncCoordinator.getRealtimeCursor(projectId),
    writeProjectState: (projectId, update) => workSyncCoordinator.updateRealtimeProjectState(projectId, update),
    onInvalidate: async (projectId, { event_types: eventTypes = [] } = {}) => {
      if (eventTypes.some(type => ['consultation.changed', 'task.deleted', 'project.deleted', 'project_member.deleted'].includes(type))) {
        notifyConsultationChange();
      }
      const taskEvents = eventTypes.filter(type => type !== 'consultation.changed');
      if (!eventTypes.length || taskEvents.length) {
        await workSyncCoordinator.invalidateProjectState(projectId, { event_types: taskEvents });
      }
    },
    // 桥3：客户反馈消息经硬关联门控注入同一线程；派发失败由适配器内部消化。
    onFeedbackEvent: async (_projectId, event) => {
      try {
        await automationCoordinator.handleCustomerFeedbackEvent(event?.data || {});
      } catch (error) {
        console.error(`[Main] customer feedback steer failed: ${error?.message || error}`);
      }
    }
  });
  workshopRealtimeAdapter.onEvent((event) => {
    if (!mainWindow?.isDestroyed()) mainWindow.webContents.send("arckit:work-sync-event", { type: "work.sync", ...event });
  });
  platformCoordinator = createPlatformCoordinator({
    runManager,
    platformSource: workshopService.platform,
    workSync: workSyncCoordinator,
    automationCoordinator
  });
  const workbenchAccountScope = async (view) => {
    const auth = await workshopService.getAuthStatus();
    if (!auth.authenticated) return '';
    const settings = await runManager.getTaskSourceSettings();
    const captured = view?.state?.settings?.task_source;
    if (captured && ["base_url", "user_id", "session_id", "auth_state"].some(key => captured[key] !== settings[key])) return "";
    const userId = await workSyncCoordinator.querySnapshot(work => work.user?.id, {}, view);
    if (!userId || (settings.user_id && String(settings.user_id) !== String(userId))) return "";
    return `${settings.base_url}:${userId}`;
  };
  scheduledTaskService = createScheduledTaskService({ dataDir: join(app.getPath("userData"), "scheduled-tasks") });
  scheduledTaskAccountScope = workbenchAccountScope;
  const softwareCapabilities=createSoftwareCapabilities({platform:()=>platformCoordinator,release:()=>releaseCoordinator,product:()=>productCoordinator,engineering:()=>sceneSkillManager,getAccountScope:workbenchAccountScope,
    confirm:async request=>(await dialog.showMessageBox(mainWindow,{type:'question',title:'Agent 请求调用软件能力',message:`${request.name} · 事情 #${request.task_id}`,detail:JSON.stringify(request.input,null,2),buttons:['取消','允许一次'],defaultId:0,cancelId:0})).response===1});
  projectWorkbench = createProjectWorkbench({
    dataDir: join(app.getPath('userData'), 'project-workbench'), runManager, chatCoordinator,
    getAgentEnvironment:input=>workbenchAgentBridge.environment(input),revokeAgentEnvironment:id=>workbenchAgentBridge.revoke(id),
    softwareCapabilities:softwareCapabilities.list,callSoftware:softwareCapabilities.call,
    workSync: workSyncCoordinator, platform: platformCoordinator, automation: automationCoordinator,
    getAccountScope: workbenchAccountScope,
    getCodexExecutable: () => codexExecutableResolver.getResolved(),
    setupReadinessPreflight: async root => { await codexSetupManager.assertReady(); return skillProvisioningManager.assertReady(root); },
    resolveSceneSkills: root => sceneSkillManager.resolveScene('chat', root)
  });
  projectWorkbench.onEvent(event => {
    if (event.type === 'decision.changed' && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('arckit:work-sync-event', event);
    }
  });
  chatConsultations=createChatConsultations({
    platform: workshopService.platform, runManager, getAccountScope: workbenchAccountScope,
    onChange: notifyConsultationChange,
    confirm: async preview => (await dialog.showMessageBox(mainWindow, {
      type: 'question', title: preview.title,
      message: [preview.to, preview.subject].filter(Boolean).join(' · ') || preview.title,
      detail: [preview.related_task_id ? `关联待办 #${preview.related_task_id}` : '', preview.content || ''].filter(Boolean).join('\n\n'),
      buttons: ['取消', '确认'], defaultId: 0, cancelId: 0,
    })).response === 1,
  });
  let inboxScope = '';
  let inboxCursor = 0;
  consultationRealtimeAdapter = createWorkshopRealtimeAdapter({
    taskSource: {
      realtimeConnection: workshopService.consultationRealtimeConnection,
      listProjectEvents: workshopService.listConsultationEvents,
    },
    getSocketOptions: async () => ({ agent: networkContext.websocketAgent }),
    readProjectState: async scope => ({ cursor: scope === inboxScope ? inboxCursor : 0 }),
    writeProjectState: async (scope, update) => {
      if (scope === inboxScope && update.cursor !== undefined) inboxCursor = update.cursor;
    },
    onInvalidate: async (scope, { event_types: types }) => {
      if (types.some(type => type.startsWith('system.')) && scope === inboxScope) {
        const snapshot = await chatConsultations.list({ scope });
        if (scope === inboxScope) notifyConsultationChange({ scope, snapshot });
      }
    },
    onEvents: async (scope, events) => {
      if (scope !== inboxScope || scope !== await workbenchAccountScope()) return;
      const requests = events.filter(event => event.event === 'consultation.updated' &&
        event.data?.id && event.data.project_id === event.project_id).map(event => event.data);
      if (!requests.length) return;
      const summaries = await chatConsultations.decorate(requests, scope);
      if (scope === inboxScope) notifyConsultationChange({ scope, requests: summaries });
    },
  });
  reconcileConsultationRealtime = async () => {
    const scope = await workbenchAccountScope();
    if (scope === inboxScope) return;
    inboxScope = scope;
    inboxCursor = 0;
    await consultationRealtimeAdapter.updateProjects(scope ? [scope] : []);
  };
  chatNative=createChatNative({
    productPlatform:{
      async runEvidence(id,workspace,task) {
        const run = await runManager.getRun(id);
        if (!run || !task || run.project_id !== workspace || String(run.task_id) !== String(task)) throw Error('执行记录归属已变化。');
        const result = await runManager.readRunResult(id);
        return {id,status:run.status,summary:result?.summary,evidence:result?.evidence,commit_hash:result?.commit_hash};
      },
      feedback:id=>platformCoordinator.projectFeedback(id),
      convert:input=>platformCoordinator.convertFeedbackV2ToTask(input),
      reply:input=>platformCoordinator.sendFeedbackV2Reply(input),
      messages:input=>platformCoordinator.getFeedbackV2Messages(input),
      idea:(id,tool,args)=>productCoordinator.tool(id,{tool,arguments:args}),
      async materials(project) {
        const snapshot = await productCoordinator.snapshot();
        const item = snapshot.records.find(p=>String(p.remote_project_id)===project);
        if (!item) throw Error('当前产品没有可访问的 Idea 资料。');
        const detail = await productCoordinator.detail(item.id);
        if (String(detail.remote_project_id)!==project) throw Error('资料所属产品已变化。');
        return {id:item.id,record:detail.record,plan:detail.plan,approved_digest:detail.approved_digest};
      }
    },
    release:(...args)=>releaseCoordinator.projectTool(...args),consultations:chatConsultations,listProjectMembers:id=>workshopService.platform.listProjectMembers(id),runManager,workSync:workSyncCoordinator,workbench:projectWorkbench,automation:automationCoordinator,chat:chatCoordinator,getAccountScope:workbenchAccountScope,resolveSceneSkills:root=>sceneSkillManager.resolveScene('chat',root),
    scheduledPlans:{
      projects: scope => scheduledTaskManagement.projects(scope),
      createFromChat: (input, context) => scheduledTaskManagement.createFromChat(input, context)
    }
  });
  scheduledTaskDispatcher = createScheduledTaskDispatcher({
    service: scheduledTaskService,
    async authorize({ accountScope, projectId, workspaceId }) {
      if (quitAfterCleanup) return false;
      const view = await runManager.captureDesktopStateView();
      if (await workbenchAccountScope(view) !== accountScope ||
          view.state.automation.project_bindings?.[projectId] !== workspaceId ||
          !view.state.projects.some(project => project.id === workspaceId)) return false;
      return workSyncCoordinator.querySnapshot(work => (
        work.project_catalog || work.projects || []
      ).some(project => String(project.id) === projectId), {}, view);
    },
    async workspaceBusy(workspaceId, sessionId) {
      return scheduledWorkspaceBusy(await runManager.readDesktopChatMetadata(), workspaceId, sessionId);
    },
    createTask: (input, scope) => workshopService.platform.createScheduledTask(input, scope),
    openTask: (input, scope) => chatNative.openScheduledTask(input, scope),
    sendScheduled: input => chatCoordinator.sendScheduled(input),
    readTurn: input => chatCoordinator.readScheduledTurn(input),
    completeTask: input => chatNative.completeScheduledTask(input),
    startAuto: input => chatNative.startScheduledAuto(input),
    observeAuto: (input, executionId) => chatNative.observeScheduledAuto(input, executionId),
    stopTurn: input => chatCoordinator.stopScheduled(input)
  });
  scheduledTaskManagement = createScheduledTaskManagement({
    service: scheduledTaskService,
    async getContext() {
      const view = await runManager.captureDesktopStateView();
      const scope = await workbenchAccountScope(view);
      if (!scope) return null;
      const local = new Map(view.state.projects.map(project => [project.id, project.name]));
      const projects = await workSyncCoordinator.querySnapshot(work => (
        work.project_catalog?.length ? work.project_catalog : work.projects || []
      ).map(project => {
        const workspaceId = view.state.automation.project_bindings?.[project.id];
        return {
          id: String(project.id), name: project.name,
          workspace_id: local.has(workspaceId) ? workspaceId : '',
          workspace_name: local.get(workspaceId) || ''
        };
      }), {}, view);
      return { scope, projects };
    },
    openTask: (input, scope) => chatNative.openScheduledTask(input, scope),
    controlRun: (scope, runId, operation) => scheduledTaskDispatcher.control(scope, runId, operation)
  });
  chatFiles=createChatFiles({runManager,getAccountScope:workbenchAccountScope,
    authorizeSession:(session,context)=>chatNative.authorizeSession(session,context),
    confirmOpen:async path=>(await dialog.showMessageBox(mainWindow,{
      type:'question',message:'用系统默认应用打开文件？',detail:path+'\n请仅打开来源可信的文件。',
      buttons:['取消','打开'],defaultId:0,cancelId:0
    })).response===1,
    openItem:async path=>{const error=await shell.openPath(path);if(error)throw Error(error);},
    trashItem:path=>shell.trashItem(path),revealItem:path=>shell.showItemInFolder(path)});
  chatFiles.onEvent(event => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('arckit:chat-files-event', event);
  });
  chatGit = createChatGit({ runManager, getAccountScope: workbenchAccountScope,
    authorizeSession: (session, context) => chatNative.authorizeSession(session, context) });
  chatGit.onEvent(event => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('arckit:chat-git-event', event);
  });
  workbenchAgentBridge = createWorkbenchAgentBridge({coordinator:projectWorkbench,getAccountScope:workbenchAccountScope});
  runManager.onEvent(event => { if(event.type==='run.finished') workbenchAgentBridge.revoke(event.run?.id || event.runId); });
  releaseCoordinator = createReleaseCoordinator({
    dataDir: join(app.getPath("userData"), "release"),
    lazygitPath: join(app.isPackaged ? process.resourcesPath : join(runtimeRoot,"build-tools",`${process.platform}-${process.arch}`), ...(app.isPackaged ? ["lazygit"] : []), process.platform === "win32" ? "lazygit.exe" : "lazygit"),
    getPlatform: () => platformCoordinator.getSnapshot({ sections: [] }),
    getAccountScope: async () => {
      const auth = await workshopService.getAuthStatus();
      if (!auth.authenticated) return "";
      const settings = await runManager.getTaskSourceSettings();
      let claims = {};
      try { claims = JSON.parse(Buffer.from(String(settings.access_token || "").split(".")[1] || "", "base64url").toString()); } catch {}
      const id = settings.user_id || claims.user_id || claims.sub || settings.username;
      return id ? `${settings.base_url}:${id}` : "";
    },
    getSettings: () => runManager.getInternalSettings(),
    getCodexExecutable: () => codexExecutableResolver.getResolved(),
    assertCodexReady: () => codexSetupManager.assertReady(),
    resolveSceneSkills: root => sceneSkillManager.resolveScene("chat", root),
    spawnHost: () => utilityProcess.fork(join(runtimeRoot, "src/release/process-host.mjs"), [], { serviceName: "ArcOrbit Terminal", stdio: "pipe" }),
    confirm: async ({title, message, detail}) => (await dialog.showMessageBox(mainWindow, {type:"warning", title, message, detail, buttons:["取消", "执行"], defaultId:0, cancelId:0})).response === 1,
    openPath: async path => { const error = await shell.openPath(path); if(error) throw new Error(error); },
    revealPath: path => shell.showItemInFolder(path),
    openExternal: url => shell.openExternal(url)
  });
  releaseCoordinator.onEvent(event => {
    if (event.type === 'changed') void chatGit?.refreshAll();
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("arckit:release-event", event);
  });
  const productSkillRoot = app.isPackaged
    ? join(process.resourcesPath, "provisioning", "arckit-skills", "definition", "skills", "arckit-product-assets")
    : resolve(runtimeRoot, "../../definition/skills/arckit-product-assets");
  const productProtocol = await import(pathToFileURL(join(productSkillRoot, "scripts/product-assets.mjs")).href);
  productCoordinator = createProductCoordinator({
    dataDir: join(app.getPath("userData"), "products"),
    privateRoot: app.getPath("userData"),
    protocol: productProtocol,
    resolveSceneSkills: root => sceneSkillManager.resolveScene('chat', root),
    getPlatform: () => platformCoordinator.getSnapshot({ sections: ["organizations"] }),
    getAccountScope: async () => {
      const auth = await workshopService.getAuthStatus();
      if (!auth.authenticated) return "";
      const settings = await runManager.getTaskSourceSettings();
      let claims = {};
      try { claims = JSON.parse(Buffer.from(String(settings.access_token || "").split(".")[1] || "", "base64url").toString()); } catch {}
      const id = settings.user_id || claims.user_id || claims.sub || settings.username;
      return id ? `${settings.base_url}:${id}` : "";
    },
    executePlatform: (action, input) => platformCoordinator.executeAction(action, input),
    getSettings: () => runManager.getInternalSettings(),
    getCodexExecutable: () => codexExecutableResolver.getResolved(),
    assertCodexReady: () => codexSetupManager.assertReady(),
    bindWorkspace: async (remoteId, path) => {
      const local = await runManager.addProject(path);
      await automationCoordinator.bindProject(remoteId, local.id);
      await checkCombinedSetupReadiness();
    }
  });
  productCoordinator.onEvent(event => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("arckit:product-event", event);
  });
  imageViewer = createImageViewer({
    BrowserWindow,
    dialog,
    writeFile,
    shellFile: join(desktopDir, "image-viewer/index.html"),
    preloadFile: join(desktopDir, "image-viewer/preload.cjs"),
    loadImage: loadImageResource,
    getParentWindow: () => mainWindow
  });
  runManager.onEvent((event) => {
    if (!mainWindow?.isDestroyed()) {
      mainWindow.webContents.send("arckit:event", event);
    }
  });
  automationCoordinator.onEvent((event) => {
    if (!mainWindow?.isDestroyed()) {
      mainWindow.webContents.send("arckit:automation-event", event);
    }
    scheduleRealtimeSubscriptions();
  });
  workSyncCoordinator.onEvent((event) => {
    if (!mainWindow?.isDestroyed()) mainWindow.webContents.send("arckit:work-sync-event", event);
    if (event.type === "work.changed") {
      automationCoordinator.handleTaskProjectionChanged({ ...event, includeSnapshot: false }).catch((error) => console.error("Automation local projection handling failed:", error));
    }
    scheduleRealtimeSubscriptions();
  });
  skillProvisioningManager.onEvent(() => publishSetupReadiness());
  codexSetupManager.onEvent(() => publishSetupReadiness());
  registerAppearanceIpc({ ipcMain, appearance, getWindow: () => mainWindow });
  registerIpc();
  await runManager.warmRunSummaryIndex({ limit: 20 });
  await createWindow({ show: !rendererLoadSmoke });
  if (rendererLoadSmoke) {
    await runRendererLoadSmoke();
    return;
  }
  startProductFeedbackUnreadSync();
  const readiness = await checkCombinedSetupReadiness();
  if (shouldStartAutomationAfterSetupReadiness(readiness)) {
    startAutomation();
  }
}).catch((error) => {
  console.error("ArcOrbit startup failed:", error);
  app.exit(1);
});

async function runRuntimeHostSmoke(runtimeHost) {
  const runtimeBin = join(runtimeRoot, "bin/arcorbit.mjs");
  const projectOptionIndex = process.argv.indexOf("--runtime-host-smoke-project");
  const projectRoot = projectOptionIndex >= 0 ? process.argv[projectOptionIndex + 1] : "";
  if (projectOptionIndex >= 0 && !projectRoot) throw new Error("--runtime-host-smoke-project requires a path.");
  const runtimeArgs = projectRoot
    ? ["init-project", "--project", projectRoot, "--name", "ArcOrbit Runtime Host Smoke", "--intent", "Verify packaged utility Runtime and trusted ledger APIs."]
    : ["help"];
  const child = runtimeHost.spawn(runtimeBin, runtimeArgs, {
    cwd: app.isPackaged ? process.resourcesPath : runtimeRoot,
    env: { ...process.env }
  });
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk) => { stdout += chunk; });
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  await new Promise((resolvePromise, rejectPromise) => {
    child.on("error", rejectPromise);
    child.on("close", (code) => code === 0 ? resolvePromise() : rejectPromise(new Error(stderr || `Utility Runtime exited with ${code}.`)));
  });
  process.stdout.write(`${JSON.stringify({ schema_version: "arcorbit-runtime-host-smoke/v1", status: "passed", command: runtimeArgs[0], runtime_output: stdout.trim() })}\n`);
  app.quit();
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("before-quit", async (event) => {
  if (quitAfterCleanup || !runManager) {
    return;
  }
  event.preventDefault();
  if (!await chatFilesLeave.request()) return;
  if (quitAfterCleanup) return;
  quitAfterCleanup = true;
  try {
    clearInterval(scheduledTaskTimer);
    await scheduledTaskReconciliation;
    if (syncTimer) {
      clearInterval(syncTimer);
      syncTimer = null;
    }
    if (realtimeSubscriptionTimer) {
      clearTimeout(realtimeSubscriptionTimer);
      realtimeSubscriptionTimer = null;
    }
    workshopRealtimeAdapter?.stop();
    consultationRealtimeAdapter?.stop();
    workSyncCoordinator?.stop();
    powerMonitor.removeListener("resume", handleSystemResume);
    if (productFeedbackUnreadTimer) {
      clearInterval(productFeedbackUnreadTimer);
      productFeedbackUnreadTimer = null;
    }
    await stallMonitor?.close();
    automationCoordinator?.dispose();
    await chatCoordinator?.close();
    chatFiles?.close();
    chatGit?.close();
    await chatNative?.close();
    await projectWorkbench?.close();
    workbenchAgentBridge?.close();
    await releaseCoordinator?.close();
    await productCoordinator?.close();
    productFeedbackService?.close();
    imageViewer?.close({ force: true });
    await skillProvisioningManager?.waitForIdle();
    await codexSetupManager?.waitForIdle();
    await runManager.abortActiveRuns({
      reason: "ArcOrbit is quitting; active runs were aborted."
    });
  } catch (error) {
    console.error("Failed to abort active runs during Desktop shutdown:", error);
  } finally {
    app.quit();
  }
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow().catch((error) => {
      console.error("ArcOrbit window restoration failed:", error);
    });
  }
});

async function createWindow({ show = true } = {}) {
  mainWindow = new BrowserWindow({
    show: false,
    ...mainWindowChromeOptions(process.platform),
    width: 1280,
    height: 820,
    minWidth: 1040,
    minHeight: 700,
    title: "ArcOrbit",
    backgroundColor: appearanceBackground(appearance.snapshot()),
    webPreferences: {
      preload: join(desktopDir, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.on('hide', () => stallMonitor?.rendererReset());
  mainWindow.on('minimize', () => stallMonitor?.rendererReset());
  mainWindow.webContents.on('did-start-loading', () => stallMonitor?.rendererReset());
  mainWindow.on('closed', () => stallMonitor?.rendererReset());
  chatFilesLeave.install(mainWindow, {isQuitting: () => quitAfterCleanup, resumeQuit: () => app.quit()});
  mainWindow.webContents.on('did-start-loading', () => { chatFiles?.close(); chatGit?.close(); });
  mainWindow.on('closed', () => { chatFiles?.close(); chatGit?.close(); });
  const rendererEntry = join(desktopDir, "renderer/index.html");
  const rendererUrl = pathToFileURL(rendererEntry).href;
  installMainWindowNavigationBoundary(mainWindow.webContents, rendererUrl);
  stopObservingMainWindowState();
  stopObservingMainWindowState = observeMainWindowState(mainWindow, (state) => {
    if (!mainWindow?.isDestroyed()) mainWindow.webContents.send("arckit:window-state-changed", state);
  });
  mainWindow.once("closed", () => {
    stopObservingMainWindowState();
    stopObservingMainWindowState = () => {};
    mainWindow = null;
  });
  await mainWindow.loadFile(rendererEntry);
  if (show) mainWindow.show();
}

async function runRendererLoadSmoke() {
  const snapshot = await mainWindow.webContents.executeJavaScript(`({
    title: document.title,
    preload_api: Boolean(window.arckitDesktop?.getSetupReadiness),
    setup_surface: Boolean(document.getElementById("setupReadiness")),
    chat_files_surface: Boolean(globalThis.arcorbitChatFiles?.prepareLeave),
    theme: document.documentElement.dataset.theme,
    appearance_preload: window.arckitDesktop?.initialAppearance,
    stylesheet_count: document.styleSheets.length
  })`);
  if (snapshot.title !== "ArcOrbit" || !snapshot.preload_api || !snapshot.setup_surface || !snapshot.chat_files_surface || snapshot.stylesheet_count < 1 || snapshot.theme !== appearance.snapshot().resolved || snapshot.appearance_preload?.preference !== appearance.snapshot().preference) {
    throw new Error(`Packaged Renderer load smoke failed: ${JSON.stringify(snapshot)}`);
  }
  process.stdout.write(`${JSON.stringify({ schema_version: "arcorbit-renderer-load-smoke/v1", status: "passed", ...snapshot })}\n`);
  app.quit();
}

async function checkCombinedSetupReadiness(input) {
  return checkCoordinatedDesktopSetupReadiness({
    input,
    readDesktopStore: () => runManager.readDesktopStore(),
    checkCodex: () => codexSetupManager.check(),
    checkSkills: (setupInput) => skillProvisioningManager.check(setupInput)
  });
}

async function refreshAfterCodexOperation(operation) {
  const codex = await operation();
  return combinedSetupReadiness(undefined, codex);
}

function publishSetupReadiness() {
  if (mainWindow?.isDestroyed()) return;
  mainWindow.webContents.send("arckit:setup-event", combinedSetupReadiness());
}

function combinedSetupReadiness(
  skills = skillProvisioningManager?.getSnapshot(),
  codex = codexSetupManager?.getSnapshot()
) {
  return combineDesktopSetupReadiness(skills, codex);
}

function registerIpc() {
  const handle = (name, handler) => ipcMain.handle(name, name.startsWith('arckit:stall-') ? handler : tracedIpcHandler(name, handler));
  ipcMain.on('arckit:stall-heartbeat', (event, active, sentAt, longestTask) => {
    if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame) return;
    stallMonitor?.rendererBeat(active === true && mainWindow.isVisible() && !mainWindow.isMinimized(), sentAt, longestTask);
  });
  handle('arckit:stall-overview', (event, range) => { assertMainRenderer(event); return stallMonitor.overview(range); });
  handle('arckit:stall-analysis', (event, range) => { assertMainRenderer(event); return stallMonitor.analysis(range); });
  handle('arckit:stall-prompt', event => { assertMainRenderer(event); return stallMonitor.promptSettings(); });
  handle('arckit:stall-prompt-save', (event, template) => { assertMainRenderer(event); return stallMonitor.savePrompt(template); });
  handle('arckit:stall-clear', (event, tokens) => { assertMainRenderer(event); return stallMonitor.clear(tokens); });
  handle('arckit:workspace-surface', (event,surface) => {
    assertMainRenderer(event);if(!['workbench','chat','legacy'].includes(surface))throw new Error('Unknown workspace surface.');
    const minimum=surface!=='legacy'?[390,640]:[1100,720];mainWindow.setMinimumSize(...minimum);
    const [width,height]=mainWindow.getSize();if(width<minimum[0]||height<minimum[1])mainWindow.setSize(Math.max(width,minimum[0]),Math.max(height,minimum[1]));
  });
  handle('arckit:project-workbench-detail', (event,id,options) => {
    assertMainRenderer(event);
    return projectWorkbench.detail(String(id), { chatControls: options?.view === 'chat-controls' });
  });
  handle('arckit:project-workbench-command', (event,action,input) => { assertMainRenderer(event); return projectWorkbench.command(action,input); });
  handle('arckit:automation-decision-reviews', (event, projectIds) => {
    assertMainRenderer(event);
    return projectWorkbench.pendingDecisionReviews(projectIds);
  });
  handle('arckit:engineering-snapshot', event => { assertMainRenderer(event); return sceneSkillManager.snapshot(); });
  handle('arckit:engineering-update', (event, input) => { assertMainRenderer(event); return sceneSkillManager.update(input); });
  handle("arckit:release-snapshot", async event => { assertMainRenderer(event); return releaseCoordinator.snapshot(); });
  handle("arckit:release-detail", async (event, id) => { assertMainRenderer(event); return releaseCoordinator.detail(String(id)); });
  handle("arckit:release-command", async (event, action, input = {}) => { assertMainRenderer(event); return releaseCoordinator.command(action, input); });
  handle("arckit:release-chat", async (event, input) => { assertMainRenderer(event); return releaseCoordinator.chatAction(input); });
  handle("arckit:window-state", async (event) => {
    assertMainRenderer(event);
    return mainWindowState(mainWindow);
  });
  handle("arckit:window-minimize", async (event) => {
    assertMainRenderer(event);
    return performMainWindowAction(mainWindow, "minimize");
  });
  handle("arckit:window-toggle-maximize", async (event) => {
    assertMainRenderer(event);
    return performMainWindowAction(mainWindow, "toggle-maximize");
  });
  handle("arckit:window-close", async (event) => {
    assertMainRenderer(event);
    return performMainWindowAction(mainWindow, "close");
  });
  handle("arckit:setup-status", async () => combinedSetupReadiness());
  handle("arckit:setup-check", async (_event, input) => checkCombinedSetupReadiness(input));
  handle("arckit:setup-apply", async (_event, input) => combinedSetupReadiness(await skillProvisioningManager.apply(input)));
  handle("arckit:setup-recover-upgrade", async (_event, input) => combinedSetupReadiness(await skillProvisioningManager.recoverSourceUpgrade(input)));
  handle("arckit:setup-removal-plan", async (_event, managedPaths) => skillProvisioningManager.planManagedRemoval(managedPaths));
  handle("arckit:setup-remove", async (_event, input) => combinedSetupReadiness(await skillProvisioningManager.removeManaged(input)));
  registerCodexSetupIpc({
    ipcMain,
    codexSetupManager,
    combinedSetupReadiness,
    checkCombinedSetupReadiness,
    refreshAfterCodexOperation,
    authorizeSender: assertMainRenderer,
    confirmAction: confirmCodexSetupAction
  });
  handle("arckit:setup-continue", async () => {
    const readiness = combinedSetupReadiness();
    if (readiness.status !== "ready") throw new Error("Arckit Setup Readiness is not ready.");
    startAutomation();
    return readiness;
  });
  handle("arckit:pick-project", async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ["openDirectory"],
      title: "Select a local project"
    });
    if (result.canceled || result.filePaths.length === 0) {
      return null;
    }
    return runManager.addProject(result.filePaths[0]);
  });

  handle("arckit:list-runs", async (_event, filter) => runManager.listRuns(filter));
  handle("arckit:list-messages", async (_event, projectId, sessionId) => sessionId ? chatCoordinator.readConversation(projectId, sessionId) : runManager.listMessages(projectId, sessionId));
  handle("arckit:product-snapshot", async (event, input = {}) => {
    assertMainRenderer(event);
    return input.refresh ? productCoordinator.refresh() : productCoordinator.snapshot();
  });
  handle("arckit:product-detail", async (event, id) => {
    assertMainRenderer(event); return productCoordinator.detail(String(id));
  });
  handle("arckit:product-command", async (event, action, input = {}) => {
    assertMainRenderer(event);
    // Renderer never supplies filesystem grants; native dialogs own those.
    if (input.material_path || input.workspace || input.scope) throw new Error("不允许指定产品工作环境。");
    return productCoordinator.command(action, input);
  });
  handle("arckit:product-pick-material", async (event, input = {}) => {
    assertMainRenderer(event);
    const result = await dialog.showOpenDialog(mainWindow, { properties: ["openDirectory", "createDirectory"], title: input.copy ? "选择复制材料的父目录" : "选择 Idea 材料目录" });
    if (result.canceled || !result.filePaths[0]) return null;
    if (input.copy) return productCoordinator.copyMaterial(String(input.id), result.filePaths[0]);
    return input.id ? productCoordinator.chooseMaterial(String(input.id), result.filePaths[0])
      : productCoordinator.command("create", { material_path: result.filePaths[0], organization_id: input.organization_id });
  });
  handle("arckit:product-pick-workspace", async (event, input = {}) => {
    assertMainRenderer(event);
    const result = await dialog.showOpenDialog(mainWindow, { properties: ["openDirectory", "createDirectory"], title: "选择正式 Git 工作目录（空文件夹或对应仓库）" });
    if (result.canceled || !result.filePaths[0]) return null;
    return productCoordinator.chooseWorkspace(String(input.id), result.filePaths[0]);
  });
  handle("arckit:product-open-asset", async (event, input) => {
    assertMainRenderer(event);
    const path = await productCoordinator.assetLocation(String(input.id), String(input.path));
    const error = await shell.openPath(path); if (error) throw new Error(error);
    return { opened: true };
  });
  handle("arckit:product-chat", async (event, input) => {
    assertMainRenderer(event); return productCoordinator.chatAction(input);
  });
  handle("arckit:chat-consultations-list", async (event) => { assertMainRenderer(event); return chatConsultations.list(); });
  handle("arckit:chat-consultations-detail", async (event, input = {}) => {
    assertMainRenderer(event);
    return chatConsultations.detail(input.id, { markRead: input.mark_read === true });
  });
  handle("arckit:chat-consultations-open", async (event, input = {}) => {
    assertMainRenderer(event);
    return chatConsultations.open(input.id);
  });
  handle("arckit:chat-native-catalog", async (event,input) => {assertMainRenderer(event);return chatNative.catalog(input || {});});
  handle("arckit:scheduled-tasks", async (event, action, input) => {
    assertMainRenderer(event);
    return scheduledTaskManagement.command(action, input || {});
  });
  registerChatFilesIpc({ipcMain,assertMainRenderer,files:chatFiles});
  handle('arckit:chat-git', (event, action, input) => {
    assertMainRenderer(event); return chatGit.command(action, input || {});
  });
  handle("arckit:chat-native-create", async (event,input) => {assertMainRenderer(event);return chatNative.createTask(input || {});});
  handle("arckit:chat-native-bind", async (event,input) => {assertMainRenderer(event);return chatNative.bindTask(input || {});});
  handle("arckit:chat-native-open", async (event,input) => {assertMainRenderer(event);return chatNative.openTask(input || {});});
  handle("arckit:chat-snapshot", async (event, input) => {
    assertMainRenderer(event);
    return chatCoordinator.getSnapshot(input);
  });
  handle("arckit:chat-create", async (event, input) => {
    assertMainRenderer(event);
    return chatCoordinator.createDraft(input);
  });
  handle("arckit:chat-select", async (event, input) => {
    assertMainRenderer(event);
    return chatCoordinator.select(input);
  });
  handle("arckit:chat-activity", async (event, input) => {
    assertMainRenderer(event);
    return chatCoordinator.setActivity(input);
  });
  handle("arckit:chat-rename", async (event, input) => {
    assertMainRenderer(event);
    return chatCoordinator.rename(input);
  });
  handle("arckit:chat-delete", async (event, input) => {
    assertMainRenderer(event);
    return chatCoordinator.delete(input);
  });
  handle("arckit:chat-send", async (event, input) => {
    assertMainRenderer(event);
    return chatCoordinator.send(input);
  });
  handle("arckit:chat-interrupt", async (event, input) => {
    assertMainRenderer(event);
    return chatCoordinator.interrupt(input);
  });
  handle("arckit:chat-approval-decision", async (event, input) => {
    assertMainRenderer(event);
    return chatCoordinator.decideApproval(input);
  });
  handle("arckit:get-settings", async () => runManager.getSettings());
  handle("arckit:list-codex-models", async () => runManager.listCodexModels());
  handle("arckit:update-settings", async (_event, input) => {
    const result = await networkContext.saveSettings(input, () => runManager.updateSettings(input));
    if (input.network?.application || input.codex_proxy) {
      await networkContext.applyApplication();
      await workshopRealtimeAdapter?.reconnectAll();
    }
    return result;
  });
  handle('arckit:network-status', async (_event, input) => networkContext.status({ refresh: input?.refresh === true }));
  handle('arckit:network-test', async (_event, input) => networkContext.test(input?.consumer));
  handle("arckit:product-feedback-status", async () => productFeedbackService.getStatus());
  handle("arckit:product-feedback-open", async (_event, mode) => productFeedbackService.open(mode));
  handle("arckit:product-feedback-refresh-unread", async () => productFeedbackService.refreshUnread());
  handle("arckit:product-feedback-mode", async (_event, mode) => productFeedbackService.switchMode(mode));
  handle("arckit:product-feedback-retry", async () => productFeedbackService.retry());
  handle("arckit:product-feedback-close", async () => productFeedbackService.close());
  handle("arckit:auth-status", async () => workshopService.getAuthStatus());
  handle("arckit:auth-send-verification", async (_event, input) => workshopService.sendVerification(input));
  handle("arckit:auth-login", async (_event, input) => {
    if (!await chatFilesLeave.request()) throw new Error("已取消账号切换，文件草稿保留。");
    const authentication = await workshopService.loginWithCode(input);
    chatFiles?.close();
    chatGit?.close();
    await workSyncCoordinator.reconcileStatus({ reason: "login" });
    productFeedbackService.refreshUnread().catch(() => {});
    return authentication;
  });
  handle("arckit:auth-logout", async (_event, input = {}) => {
    const snapshot = await automationCoordinator.getSnapshot();
    if (snapshot.active_executions?.length && !input.confirm_active_task) {
      return {
        requires_confirmation: true,
        active_task: snapshot.active_task,
        active_executions: snapshot.active_executions,
        authentication: await workshopService.getAuthStatus()
      };
    }
    if (!await chatFilesLeave.request()) throw new Error("已取消退出登录，文件草稿保留。");
    if (snapshot.active_executions?.length) {
      await automationCoordinator.stopAll();
    }
    await releaseCoordinator?.closeScope();
    chatFiles?.close();
    chatGit?.close();
    await projectWorkbench?.close();
    const authentication = await workshopService.logout();
    productFeedbackService.resetSession();
    await workSyncCoordinator.clearSession();
    await automationCoordinator.clearRemoteSession();
    return { requires_confirmation: false, authentication };
  });
  handle("arckit:automation-snapshot", async (_event, filter) => automationCoordinator.getSnapshot(filter));
  handle("arckit:run-activity-snapshot", async (_event, runId) => runManager.getRunActivitySnapshot(runId));
  handle("arckit:automation-select-execution", async (_event, executionId) => automationCoordinator.selectExecution(executionId));
  handle("arckit:automation-sync", async () => {
    await workSyncCoordinator.reconcileStatus({ dispatch: false, reason: "explicit-sync" });
    await reconcileRealtimeSubscriptions();
    await automationCoordinator.maybeStartNext();
    return automationCoordinator.getSnapshot();
  });
  handle("arckit:work-sync", async () => workSyncCoordinator.reconcile({ reason: "explicit-work-sync" }));
  handle("arckit:automation-enabled", async (_event, enabled) => automationCoordinator.setEnabled(enabled));
  handle("arckit:automation-pause", async (_event, paused) => automationCoordinator.setQueuePaused(paused));
  handle("arckit:automation-bind-project", async (_event, remoteProjectId, localProjectId) => (
    automationCoordinator.bindProject(remoteProjectId, localProjectId)
  ));
  handle("arckit:automation-project-participation", async (_event, remoteProjectId, participating) => (
    automationCoordinator.setProjectParticipation(remoteProjectId, participating)
  ));
  handle("arckit:automation-task-state", async (_event, input) => automationCoordinator.updateTaskState(input));
  handle("arckit:automation-intervene", async (_event, input) => automationCoordinator.submitIntervention(input));
  handle("arckit:automation-acceptance-feedback", async (_event, input) => automationCoordinator.submitAcceptanceFeedback(input));
  handle("arckit:automation-stop", async (_event, input) => automationCoordinator.stopCurrent(input));
  handle("arckit:automation-handoff-cli", async (_event, input) => automationCoordinator.handoffToCodexCli(input));
  handle("arckit:automation-reopen-cli", async (_event, input) => automationCoordinator.reopenCodexCli(input));
  handle("arckit:automation-resume-runtime", async (_event, input) => automationCoordinator.resumeRuntimeFromCodexCli(input));
  handle("arckit:automation-confirm-external-dependency", async (_event, input) => automationCoordinator.confirmExternalDependency(input));
  handle("arckit:automation-execution-manage", async (_event, input) => automationCoordinator.manageExecution(input));
  handle("arckit:automation-recovery", async (_event, input) => automationCoordinator.resolveRecovery(input));
  handle("arckit:platform-snapshot", async (_event, input) => platformCoordinator.getSnapshot(input));
  handle("arckit:platform-work-query", async (_event, input) => platformCoordinator.queryWork(input));
  handle("arckit:platform-workspace-preference", async (_event, projectId, input) => (
    platformCoordinator.setWorkspacePreference(projectId, input)
  ));
  handle("arckit:platform-work-inspector-width", async (_event, widthPx) => (
    platformCoordinator.setWorkInspectorWidth(widthPx)
  ));
  handle("arckit:platform-action", async (event, command, input) => {
    assertMainRenderer(event);
    if((command==='task.update' && input?.content!==undefined)||command==='task.replace_project'){
      const id=String(input.task_id||input.source_task_id||'');
      const runtime=await automationCoordinator.getSnapshot({});
      if((runtime.active_executions||[]).some(e=>String(e.task_id)===id))throw Error('Auto 尚未释放执行，请先暂停再编辑待办正文。');
    }
    return platformCoordinator.executeAction(command,input);
  });
  handle("arckit:feedback-v2-messages", async (event, input) => {
    assertMainRenderer(event);
    return settleFeedbackV2Ipc(() => platformCoordinator.getFeedbackV2Messages(input));
  });
  handle("arckit:feedback-v2-reply", async (event, input) => {
    assertMainRenderer(event);
    return settleFeedbackV2Ipc(() => platformCoordinator.sendFeedbackV2Reply(input));
  });
  handle("arckit:feedback-v2-read", async (event, input) => {
    assertMainRenderer(event);
    return settleFeedbackV2Ipc(() => platformCoordinator.markFeedbackV2Read(input));
  });
  handle("arckit:feedback-v2-ignore", async (event, input) => {
    assertMainRenderer(event);
    return settleFeedbackV2Ipc(() => platformCoordinator.ignoreFeedbackV2(input));
  });
  handle("arckit:feedback-v2-restore", async (event, input) => {
    assertMainRenderer(event);
    return settleFeedbackV2Ipc(() => platformCoordinator.restoreFeedbackV2(input));
  });
  handle("arckit:feedback-v2-update", async (event, input) => {
    assertMainRenderer(event);
    return settleFeedbackV2Ipc(() => platformCoordinator.updateFeedbackV2(input));
  });
  handle("arckit:feedback-v2-delete", async (event, input) => {
    assertMainRenderer(event);
    return settleFeedbackV2Ipc(() => platformCoordinator.deleteFeedbackV2(input));
  });
  handle("arckit:feedback-v2-convert", async (event, input) => {
    assertMainRenderer(event);
    return settleFeedbackV2Ipc(() => platformCoordinator.convertFeedbackV2ToTask(input));
  });
  handle("arckit:feedback-v2-attachment-open", async (event, input) => {
    assertMainRenderer(event);
    return settleFeedbackV2Ipc(async () => {
      const url = requireFeedbackAttachmentUrl(await platformCoordinator.getFeedbackV2AttachmentUrl(input));
      await shell.openExternal(url);
      return { opened: true };
    });
  });
  // 智能客服 — 检索（OpenHands Agent 调用）
  handle("arckit:feedback-retrieve", async (event, input) => {
    assertMainRenderer(event);
    return settleFeedbackV2Ipc(() => platformCoordinator.retrieveFeedback(input));
  });
  // 智能客服 — AI 分诊初判（后端写入 feedback.data.triage）
  handle("arckit:feedback-triage", async (event, input) => {
    assertMainRenderer(event);
    return settleFeedbackV2Ipc(() => platformCoordinator.runFeedbackTriage(input));
  });
  // 智能客服 — 草稿确认/驳回/创建
  handle("arckit:feedback-draft-confirm", async (event, input) => {
    assertMainRenderer(event);
    return settleFeedbackV2Ipc(() => platformCoordinator.confirmFeedbackDraft(input));
  });
  handle("arckit:feedback-draft-reject", async (event, input) => {
    assertMainRenderer(event);
    return settleFeedbackV2Ipc(() => platformCoordinator.rejectFeedbackDraft(input));
  });
  handle("arckit:feedback-draft-create", async (event, input) => {
    assertMainRenderer(event);
    return settleFeedbackV2Ipc(() => platformCoordinator.createFeedbackDraft(input));
  });
  // 客户代码仓库管理
  handle("arckit:customer-code-repos-list", async (event, projectId) => {
    assertMainRenderer(event);
    return platformCoordinator.listCustomerCodeRepos(projectId);
  });
  handle("arckit:customer-code-repo-create", async (event, input) => {
    assertMainRenderer(event);
    return platformCoordinator.createCustomerCodeRepo(input);
  });
  handle("arckit:customer-code-repo-sync", async (event, input) => {
    assertMainRenderer(event);
    return platformCoordinator.syncCustomerCodeRepo(input);
  });
  handle("arckit:customer-code-repo-delete", async (event, input) => {
    assertMainRenderer(event);
    return platformCoordinator.deleteCustomerCodeRepo(input);
  });
  // 知识库 — 检索测试（直查项目索引）
  handle("arckit:knowledge-search-code", async (event, input) => {
    assertMainRenderer(event);
    return platformCoordinator.searchProjectKnowledgeCode(input);
  });
  handle("arckit:feedback-attachment-open", async (event, value) => {
    assertMainRenderer(event);
    const url = requireFeedbackAttachmentUrl(value);
    await shell.openExternal(url);
    return { opened: true };
  });
  handle("arckit:work-external-link-open", async (event, value) => {
    assertMainRenderer(event);
    const url = requireWorkExternalLinkUrl(value);
    await shell.openExternal(url);
    return { opened: true };
  });
  handle("arckit:work-task-attachment-pick", async (event, input) => {
    assertMainRenderer(event);
    const kind = input?.kind === "image" ? "image" : input?.kind === "file" ? "file" : "";
    if (!kind) throw new TypeError("评论资源类型无效。");
    const result = await dialog.showOpenDialog(mainWindow, {
      title: kind === "image" ? "选择评论图片" : "选择评论文件",
      properties: ["openFile"],
      ...(kind === "image" ? { filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "gif", "webp"] }] } : {})
    });
    if (result.canceled || result.filePaths.length !== 1) return null;
    const filePath = result.filePaths[0];
    const fileInfo = await stat(filePath);
    const maxBytes = kind === "image" ? WORK_TASK_IMAGE_MAX_BYTES : WORK_TASK_FILE_MAX_BYTES;
    if (!fileInfo.isFile() || fileInfo.size <= 0 || fileInfo.size > maxBytes) throw new Error(`所选${kind === "image" ? "图片" : "文件"}大小超出限制。`);
    const fileName = filePath.split(/[\\/]/).pop() || "attachment";
    const mimeType = workAttachmentMimeType(fileName, kind);
    const bytes = new Uint8Array(await readFile(filePath));
    return platformCoordinator.uploadTaskAttachmentResource({
      project_id: input?.project_id,
      task_id: input?.task_id,
      kind,
      file: { file_name: fileName, mime_type: mimeType, size: bytes.byteLength, bytes }
    });
  });
  handle("arckit:work-task-attachment-preview", async (event, input) => {
    assertMainRenderer(event);
    const image = await loadImageResource({ ...input, source: "work-task" });
    return { data_url: image.data_url };
  });
  handle("arckit:image-preview", async (event, input) => {
    assertMainRenderer(event);
    const image = await loadImageResource(input);
    return { data_url: image.data_url };
  });
  handle("arckit:image-viewer-open", async (event, input) => {
    assertMainRenderer(event);
    return imageViewer.open(input);
  });
  handle("arckit:image-viewer-save", async (event) => {
    if (!imageViewer.owns(event.sender)) throw new Error("Image save is only available from the managed ArcOrbit image viewer.");
    return imageViewer.save(event.sender);
  });
  handle("arckit:image-viewer-close", (event) => {
    if (event.senderFrame !== event.sender.mainFrame) throw new Error("Image close is only available from the viewer main frame.");
    return imageViewer.requestClose(event.sender);
  });
  handle("arckit:image-viewer-retry", async (event) => {
    if (!imageViewer.owns(event.sender)) throw new Error("Image retry is only available from the managed ArcOrbit image viewer.");
    return imageViewer.retry(event.sender);
  });
  handle("arckit:work-task-attachment-open", async (event, input) => {
    assertMainRenderer(event);
    const url = requireTrustedResourceUrl(await platformCoordinator.getTaskAttachmentResourceUrl({ ...input, download: true }));
    await shell.openExternal(url);
    return { opened: true };
  });
}

async function loadImageResource(input = {}) {
  let url;
  let validateUrl;
  if (input.source === "work-task") {
    url = requireTrustedResourceUrl(await platformCoordinator.getTaskAttachmentResourceUrl({ ...input, download: false }));
    validateUrl = requireTrustedResourceUrl;
  } else if (input.source === "feedback-v2") {
    url = requireFeedbackAttachmentUrl(await platformCoordinator.getFeedbackV2AttachmentUrl(input));
    validateUrl = requireFeedbackAttachmentUrl;
  } else if (input.source === "feedback-file") {
    url = requireFeedbackAttachmentUrl(await platformCoordinator.getFeedbackAttachmentUrl(input));
    validateUrl = requireFeedbackAttachmentUrl;
  } else {
    throw new TypeError("图片资源来源无效。");
  }
  const response = await networkContext.fetch(url);
  validateUrl(response.url);
  const declaredType = String(response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  const fileName = String(input.file_name || input.object_key || "image").split(/[\\/]/).pop() || "image";
  const allowedTypes = ["image/png", "image/jpeg", "image/gif", "image/webp"];
  if (declaredType && !allowedTypes.includes(declaredType)) throw new Error("图片响应类型无效。");
  const contentType = declaredType || workAttachmentMimeType(fileName, "image");
  const announcedSize = Number(response.headers.get("content-length") || 0);
  if (!response.ok || announcedSize > WORK_TASK_IMAGE_MAX_BYTES) throw new Error("图片预览不可用。");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.byteLength === 0 || bytes.byteLength > WORK_TASK_IMAGE_MAX_BYTES) throw new Error("图片预览大小无效。");
  return {
    bytes,
    content_type: contentType,
    file_name: fileName,
    data_url: `data:${contentType};base64,${Buffer.from(bytes).toString("base64")}`
  };
}

function assertMainRenderer(event) {
  if (event.sender !== mainWindow?.webContents) throw new Error("Main-window actions can only be invoked from the main ArcOrbit window.");
}

async function confirmCodexSetupAction(action, snapshot, intent = {}) {
  const loginMethod = {
    "chatgpt:browser": "将启动 Codex 官方系统浏览器登录流程。",
    "chatgpt:device": "将启动 Codex 官方设备码登录流程。",
    "api-key:": "将通过 child stdin 一次性提交当前 API Key；不会写入配置、日志或环境变量。",
    "access-token:": "将通过 child stdin 一次性提交当前 Enterprise Access Token；不会写入配置、日志或环境变量。"
  }[`${intent.method || ""}:${intent.flow || ""}`];
  const installMethod = { standalone: "OpenAI 官方 standalone installer", npm: "当前电脑已验证的 npm", homebrew: "当前电脑已验证的 Homebrew cask" }[intent.method] || "推荐方式";
  const updateOwner = snapshot?.installation?.owner || snapshot?.installation?.provenance || "当前 owner";
  const migrationMessage = snapshot?.installation?.owner === "standalone"
    ? "将重新执行官方 standalone installer，并在 fresh discovery 成功后记录 ArcOrbit 管理权。"
    : "将保留当前外部 Codex 安装，并另行安装官方 standalone 后切换 ArcOrbit 使用目标。";
  const messages = {
    install: ["安装 Codex", `将通过${installMethod}安装 Codex，完成后立即刷新完整 installation inventory。`],
    update: ["更新 Codex", `将通过 proven ${updateOwner} adapter 更新当前 active installation；活动 Chat 或 Automation 会阻止此操作。`],
    migrate: ["迁移到 standalone", migrationMessage],
    login: ["登录 Codex", loginMethod],
    logout: ["退出 Codex", "将调用 Codex CLI logout；活动 owner 会阻止此操作。"]
  };
  const [title, message] = messages[action] || [];
  if (!title) return false;
  const result = await dialog.showMessageBox(mainWindow, {
    type: "warning",
    title,
    message,
    detail: "该确认仅对当前 Setup 状态和本次操作有效。",
    buttons: ["取消", "继续"],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  });
  return result.response === 1;
}

function workAttachmentMimeType(fileName, kind) {
  const extension = String(fileName || "").split(".").pop()?.toLowerCase();
  const imageTypes = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp" };
  if (kind === "image") {
    if (!imageTypes[extension]) throw new TypeError("仅支持 PNG、JPEG、GIF 或 WebP 评论图片。");
    return imageTypes[extension];
  }
  return { pdf: "application/pdf", txt: "text/plain", md: "text/markdown", json: "application/json", zip: "application/zip" }[extension] || "application/octet-stream";
}

function startAutomation() {
  if (automationStarted) return;
  automationStarted = true;
  workSyncCoordinator.reconcileStatus({ dispatch: false, reason: "startup" })
    .then(async () => {
      await automationCoordinator.handleTaskProjectionChanged({ type: "work.changed", reason: "startup", resumeRecoverable: true, includeSnapshot: false });
      await reconcileRealtimeSubscriptions();
      await reconcileScheduledTasks();
      await automationCoordinator.maybeStartNext();
    })
    .catch((error) => console.error("Initial task sync failed:", error));
  syncTimer = setInterval(() => {
    workSyncCoordinator.reconcileStatus({ dispatch: true, reason: "periodic-reconciliation" })
      .then(() => reconcileRealtimeSubscriptions())
      .catch((error) => console.error("Periodic reconciliation failed:", error));
  }, 15 * 60_000);
  powerMonitor.on("resume", handleSystemResume);
  scheduledTaskTimer = setInterval(reconcileScheduledTasks, 15_000);
}

function reconcileScheduledTasks() {
  if (quitAfterCleanup) return;
  scheduledTaskReconciliation ||= (async () => {
    const scope = await scheduledTaskAccountScope();
    if (scope && !quitAfterCleanup) await scheduledTaskDispatcher.reconcile(scope);
  })().catch(error => console.error("Scheduled task reconciliation failed:", error))
    .finally(() => { scheduledTaskReconciliation = null; });
  return scheduledTaskReconciliation;
}

function scheduleRealtimeSubscriptions() {
  if (!automationStarted || realtimeSubscriptionTimer) return;
  realtimeSubscriptionTimer = setTimeout(() => {
    realtimeSubscriptionTimer = null;
    reconcileRealtimeSubscriptions().catch((error) => console.error("Realtime subscription reconciliation failed:", error));
  }, 0);
}

function notifyConsultationChange(update = {}) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('arckit:work-sync-event', { type: 'consultation.changed', ...update });
  }
}

async function reconcileRealtimeSubscriptions() {
  const projectIds = await workSyncCoordinator.realtimeProjectIds();
  await workshopRealtimeAdapter.updateProjects(projectIds);
  await reconcileConsultationRealtime?.();
}

function handleSystemResume() {
  workshopRealtimeAdapter?.reconnectAll();
  consultationRealtimeAdapter?.reconnectAll();
  workSyncCoordinator?.reconcileStatus({ dispatch: true, reason: "system-resume" })
    .then(async () => {
      await reconcileRealtimeSubscriptions();
      await reconcileScheduledTasks();
    })
    .catch((error) => console.error("Resume reconciliation failed:", error));
}

function startProductFeedbackUnreadSync() {
  if (productFeedbackUnreadTimer) return;
  productFeedbackService.refreshUnread().catch(() => {});
  productFeedbackUnreadTimer = setInterval(() => {
    productFeedbackService.refreshUnread().catch(() => {});
  }, 60_000);
}
