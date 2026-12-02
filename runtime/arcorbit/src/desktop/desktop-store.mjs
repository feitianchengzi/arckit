import { normalizeNetworkSettings, publicNetworkSettings } from '../network-settings.mjs';
import { buildNetworkEnv } from '../network-context.mjs';
import { beginStallOperation, traceStallOperation } from './stall-operations.mjs';
import { normalizeChatContext } from '../chat-context.mjs';
import { normalizeCodexSettings } from "../codex-model-settings.mjs";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { authProjection, DEFAULT_WORKSHOP_BASE_URL, normalizeTaskSourceSettings } from "../task-source-adapter.mjs";
import { taskDisplayTitle } from "../task-display-title.mjs";
import { normalizeWorkInspectorWidth, WORK_INSPECTOR_DEFAULT_WIDTH } from "./work-inspector-preference.mjs";

export const DESKTOP_STORE_VERSION = 18;
const TASK_REHYDRATION_VERSION = 16;
const PARTITION_MANIFEST_VERSION = "desktop-state-partitions/v1";
const MESSAGE_PARTITION_VERSION = "desktop-session-messages/v1";
const MESSAGE_INDEX_VERSION = "desktop-session-message-index/v1";
const TASK_PARTITION_VERSION = "desktop-task-projection/v1";

export function createDesktopStore({ dataDir, runsDir, storePath, io = {} }) {
  let storeQueue = Promise.resolve();
  let loadPromise = null;
  let messageLoadPromise = null;
  let currentStore = null;
  let currentMessages = null;
  let messageIndex = null;
  let partitionRefs = null;
  let stateRevision = 0;
  const readStoreJson = io.readJson || readJsonWithRetry;
  const writeStoreJson = io.writeJson || writeJson;

  async function ensureStore() {
    await mkdir(dataDir, { recursive: true });
    await mkdir(runsDir, { recursive: true });
    if (!existsSync(storePath)) {
      await persistStore(normalizeStore({
        version: DESKTOP_STORE_VERSION,
        projects: [],
        runs: [],
        sessions: {},
        messages: {},
        settings: defaultSettings(),
        automation: defaultAutomationState(),
        platform: defaultPlatformState(),
        chat: defaultChatState()
      }), { messages: {}, writeMessages: true, forceTaskProjection: true });
    }
  }

  async function readStoreFile() {
    await ensureStore();
    const control = await readStoreJson(storePath);
    if (validPartitionManifest(control.partitions)) {
      partitionRefs = normalizePartitionManifest(control.partitions);
      const taskProjection = await readStoreJson(partitionPath(partitionRefs.task_projection_file));
      if (taskProjection?.schema_version !== TASK_PARTITION_VERSION) {
        throw new Error(`Unsupported Desktop Task Projection partition: ${taskProjection?.schema_version || "<missing>"}`);
      }
      const normalized = normalizeStore({
        ...control,
        messages: {},
        platform: {
          ...(control.platform || {}),
          task_sync: taskProjection.task_sync || {}
        }
      });
      normalized.messages = {};
      return normalized;
    }

    const migrated = normalizeStore(control);
    currentMessages = migrated.messages;
    await persistStore(migrated, { messages: currentMessages, writeMessages: true, forceTaskProjection: true });
    migrated.messages = {};
    return migrated;
  }

  async function ensureLoaded() {
    if (currentStore) return currentStore;
    if (!loadPromise) {
      loadPromise = readStoreFile()
        .then((store) => {
          currentStore = freezeState(store);
          stateRevision = 1;
          return store;
        })
        .finally(() => {
          loadPromise = null;
        });
    }
    return loadPromise;
  }

  async function readControlStore() {
    await storeQueue;
    return structuredClone(await ensureLoaded());
  }

  // Project before copying. Selectors receive a committed, immutable revision.
  async function queryControlStore(select) {
    const view = await captureStateView();
    return structuredClone(select(view.state));
  }

  async function readStore() {
    await storeQueue;
    const state = await ensureLoaded();
    const messages = await ensureMessagesLoaded();
    return structuredClone({ ...state, messages });
  }

  const readStoreWithMessages = readStore;

  const chatMetadata = state => ({
    projects: state.projects, sessions: state.sessions, settings: state.settings,
    chat: state.chat, automation: { project_bindings: state.automation?.project_bindings || {} }
  });
  async function readChatMetadata() {
    await storeQueue;
    return structuredClone(chatMetadata(await ensureLoaded()));
  }

  let approvalSource = null;
  let approvalMessages = {};

  // Project before cloning: a Chat snapshot needs one transcript and pending
  // approvals, not every transcript or the task projection. Use the commit queue
  // so control metadata and message identities come from the same revision.
  async function readChatSnapshotStore(input = {}) {
    const operation = storeQueue.then(async () => {
      const state = await ensureLoaded();
      const messages = await ensureMessagesLoaded();
      if (approvalSource !== messages) {
        approvalMessages = Object.fromEntries(Object.entries(messages).flatMap(([id, items]) => {
          const pending = items.filter(item => item.kind === "approval" && item.status === "pending");
          return pending.length ? [[id, pending]] : [];
        }));
        approvalSource = messages;
      }
      const selectedId = String(Object.prototype.hasOwnProperty.call(input, "session_id")
        ? input.session_id || "" : state.chat?.selected_session_id || "");
      return structuredClone({
        ...chatMetadata(state),
        messages: { ...approvalMessages, ...(selectedId ? { [selectedId]: messages[selectedId] || [] } : {}) }
      });
    });
    storeQueue = operation.then(() => {}, () => {});
    return operation;
  }

  async function captureStateView() {
    await storeQueue;
    const state = await ensureLoaded();
    return {
      schema_version: "desktop-state-view/v1",
      revision: stateRevision,
      state
    };
  }

  async function updateControlStore(updater) {
    return queueUpdate(updater, { includeMessages: false });
  }

  async function updateStore(updater) {
    return queueUpdate(updater, { includeMessages: true });
  }

  const updateStoreWithMessages = updateStore;

  // High-frequency message commits own one session, not every conversation.
  // The index and control pointer commit last; failed writes never publish a draft.
  async function updateChatSession(sessionId, mutation) {
    const operation = storeQueue.catch(() => {}).then(async () => {
      const state = await ensureLoaded();
      const messages = await ensureMessagesLoaded();
      const located = findSessionById(state, sessionId);
      if (!located) throw new Error(`Unknown Chat session: ${sessionId}`);
      const session = structuredClone(located.session);
      const draft = { sessions: { [located.project_id]: [session] },
        messages: { [sessionId]: structuredClone(messages[sessionId] || []) } };
      await mutation(session, draft);
      const next = { ...state, sessions: { ...state.sessions, [located.project_id]:
        state.sessions[located.project_id].map(item => item.id === sessionId
          ? normalizeDesktopSession(session, located.project_id) : item) } };
      const changed = !isDeepStrictEqual(messages[sessionId] || [], draft.messages[sessionId]);
      const generation = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
      let refs = partitionRefs;
      let index = messageIndex;
      const written = [];
      try {
        if (changed) {
          const file = `desktop-session-messages.${generation}-session.json`;
          await writeStoreJson(partitionPath(file), { schema_version: MESSAGE_PARTITION_VERSION,
            messages: { [sessionId]: draft.messages[sessionId] } });
          written.push(file);
          index = { schema_version: MESSAGE_INDEX_VERSION,
            base_file: messageIndex?.base_file || partitionRefs.message_file,
            session_files: { ...messageIndex?.session_files, [sessionId]: file } };
          const indexFile = `desktop-session-messages.${generation}-index.json`;
          await writeStoreJson(partitionPath(indexFile), index);
          written.push(indexFile);
          refs = { ...partitionRefs, generation, message_file: indexFile };
        }
        await writeStoreJson(storePath, controlSnapshot(next, refs));
      } catch (error) {
        await Promise.all(written.map(file => rm(partitionPath(file), { force: true }).catch(() => {})));
        throw error;
      }
      const previousRefs = partitionRefs;
      const previousIndex = messageIndex;
      currentStore = freezeState(next);
      partitionRefs = refs;
      messageIndex = index;
      if (changed) currentMessages = { ...messages, [sessionId]: draft.messages[sessionId] };
      stateRevision += 1;
      if (changed && previousIndex) {
        await cleanupReplacedPartition(previousRefs.message_file, refs.message_file);
        await cleanupReplacedPartition(previousIndex.session_files[sessionId], index.session_files[sessionId]);
      }
      return structuredClone(session);
    });
    storeQueue = operation.then(() => {}, () => {});
    return operation;
  }

  // Chat drafts change only session/chat metadata. Keep the same serialization
  // queue and atomic control-file commit without traversing unrelated task data.
  async function updateChatMetadata(updater) {
    const operation = storeQueue.catch(() => {}).then(async () => {
      const state = await ensureLoaded();
      const draft = structuredClone({ sessions: state.sessions, chat: state.chat });
      const updated = await updater(draft, structuredClone(state.settings)) || draft;
      const sessions = Object.fromEntries(Object.entries(updated.sessions || {}).map(([projectId, items]) => [
        projectId, (items || []).map(item => normalizeDesktopSession(item, projectId)).filter(Boolean)
      ]));
      const next = { ...state, sessions, chat: normalizeChatState(updated.chat) };
      await writeStoreJson(storePath, controlSnapshot(next, partitionRefs));
      currentStore = freezeState(next);
      stateRevision += 1;
      return structuredClone({ sessions, chat: next.chat });
    });
    storeQueue = operation.then(() => {}, () => {});
    return operation;
  }

  async function queueUpdate(updater, { includeMessages }) {
    const operation = storeQueue.catch(() => {}).then(async () => {
      const state = await ensureLoaded();
      const messages = includeMessages ? await ensureMessagesLoaded() : {};
      const store = structuredClone({ ...state, messages });
      const next = await updater(store) || store;
      const persisted = normalizeStore(next);
      const persistedMessages = includeMessages ? persisted.messages : null;
      await persistStore(persisted, {
        messages: persistedMessages,
        writeMessages: includeMessages,
        normalizedInput: true
      });
      persisted.messages = {};
      currentStore = freezeState(persisted);
      if (includeMessages) currentMessages = persistedMessages;
      stateRevision += 1;
      return includeMessages
        ? structuredClone({ ...persisted, messages: persistedMessages })
        : structuredClone(persisted);
    });
    storeQueue = operation.then(() => {}, () => {});
    return operation;
  }

  // Work Sync owns this branch. Existing task bodies stay immutable and shared;
  // the mutator may replace tasks or change project metadata, never edit a task.
  async function updateTaskSync(mutator) {
    const operation = storeQueue.catch(() => {}).then(async () => {
      const state = await ensureLoaded();
      const previous = state.platform.task_sync;
      const draft = {
        ...previous,
        errors: [...previous.errors],
        task_replacements: { ...previous.task_replacements },
        projects: Object.fromEntries(Object.entries(previous.projects).map(([id, project]) =>
          [id, { ...project }]))
      };
      await mutator(draft, state);
      // Normalize only metadata and changed task objects. No traversal of old bodies.
      const metadata = normalizeTaskSyncState({ ...draft, projects: {} });
      const projects = Object.fromEntries(Object.entries(draft.projects).map(([id, project]) => {
        const old = previous.projects[id];
        const header = normalizeTaskSyncProject({ ...project, tasks: [], tags: [] }, id);
        const tasks = project.tasks === old?.tasks ? old.tasks
          : (Array.isArray(project.tasks) ? project.tasks : [])
            .map(task => normalizeStoredTask(structuredClone(task))).filter(Boolean);
        return [id, { ...header, project: project.project === old?.project ? old.project : structuredClone(header.project),
          tasks, tags: project.tags === old?.tags ? old.tags
            : structuredClone(Array.isArray(project.tags) ? project.tags.filter(tag => tag && typeof tag === "object") : []) }];
      }));
      const sync = freezeState({ ...structuredClone(metadata), projects });
      const next = { ...state, platform: { ...state.platform, task_sync: sync } };
      const generation = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
      const refs = { ...partitionRefs, generation, task_projection_file: `desktop-task-projection.${generation}.json` };
      try {
        await writeStoreJson(partitionPath(refs.task_projection_file), {
          schema_version: TASK_PARTITION_VERSION, generation, task_sync: sync
        });
        await writeStoreJson(storePath, controlSnapshot(next, refs));
      } catch (error) {
        await rm(partitionPath(refs.task_projection_file), { force: true }).catch(() => {});
        throw error;
      }
      const previousFile = partitionRefs.task_projection_file;
      partitionRefs = refs;
      currentStore = freezeState(next);
      stateRevision += 1;
      await cleanupReplacedPartition(previousFile, refs.task_projection_file);
      return { revision: stateRevision };
    });
    storeQueue = operation.then(() => {}, () => {});
    return operation;
  }

  async function ensureMessagesLoaded() {
    if (currentMessages) return currentMessages;
    if (!messageLoadPromise) {
      messageLoadPromise = readStoreJson(partitionPath(partitionRefs.message_file))
        .then(async (partition) => {
          if (partition?.schema_version === MESSAGE_INDEX_VERSION) {
            const base = await readStoreJson(partitionPath(partition.base_file));
            if (base?.schema_version !== MESSAGE_PARTITION_VERSION) throw new Error("Unsupported message index base");
            const messages = { ...base.messages };
            for (const [id, file] of Object.entries(partition.session_files || {})) {
              const entry = await readStoreJson(partitionPath(file));
              if (entry?.schema_version !== MESSAGE_PARTITION_VERSION || !Array.isArray(entry.messages?.[id])) throw new Error("Invalid session message partition");
              messages[id] = entry.messages[id];
            }
            messageIndex = partition;
            currentMessages = messages;
            return messages;
          }
          if (partition?.schema_version !== MESSAGE_PARTITION_VERSION) {
            throw new Error(`Unsupported Desktop Session Message partition: ${partition?.schema_version || "<missing>"}`);
          }
          currentMessages = partition.messages && typeof partition.messages === "object" ? partition.messages : {};
          return currentMessages;
        })
        .finally(() => {
          messageLoadPromise = null;
        });
    }
    return messageLoadPromise;
  }

  async function persistStore(store, { messages = null, writeMessages = false, forceTaskProjection = false, normalizedInput = false } = {}) {
    const normalized = normalizedInput ? store : normalizeStore(store);
    const previousRefs = partitionRefs;
    const nextRefs = previousRefs ? { ...previousRefs } : {
      schema_version: PARTITION_MANIFEST_VERSION,
      generation: "",
      message_file: "",
      task_projection_file: ""
    };
    const generation = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    const taskProjectionChanged = forceTaskProjection
      || !previousRefs
      || !currentStore
      || !isDeepStrictEqual(currentStore.platform?.task_sync, normalized.platform?.task_sync);
    const messagePartitionChanged = writeMessages && (
      !previousRefs || !currentMessages || !isDeepStrictEqual(currentMessages, messages || {})
    );
    const writtenPartitions = [];
    try {
      if (taskProjectionChanged) {
        nextRefs.task_projection_file = `desktop-task-projection.${generation}.json`;
        await writeStoreJson(partitionPath(nextRefs.task_projection_file), {
          schema_version: TASK_PARTITION_VERSION,
          generation,
          task_sync: normalized.platform.task_sync
        });
        writtenPartitions.push(nextRefs.task_projection_file);
      }
      if (messagePartitionChanged || !nextRefs.message_file) {
        nextRefs.message_file = `desktop-session-messages.${generation}.json`;
        await writeStoreJson(partitionPath(nextRefs.message_file), {
          schema_version: MESSAGE_PARTITION_VERSION,
          generation,
          messages: messages || {}
        });
        writtenPartitions.push(nextRefs.message_file);
      }
      nextRefs.schema_version = PARTITION_MANIFEST_VERSION;
      nextRefs.generation = generation;
      await writeStoreJson(storePath, controlSnapshot(normalized, nextRefs));
    } catch (error) {
      await Promise.all(writtenPartitions.map((file) => rm(partitionPath(file), { force: true }).catch(() => {})));
      throw error;
    }
    partitionRefs = nextRefs;
    await cleanupReplacedPartition(previousRefs?.task_projection_file, nextRefs.task_projection_file);
    await cleanupReplacedPartition(previousRefs?.message_file, nextRefs.message_file);
    if (messagePartitionChanged && messageIndex) {
      await Promise.all([messageIndex.base_file, ...Object.values(messageIndex.session_files)]
        .map(file => cleanupReplacedPartition(file, nextRefs.message_file)));
      messageIndex = null;
    }
    return normalized;
  }

  function partitionPath(file) {
    const name = String(file || "");
    if (!/^desktop-(?:task-projection|session-messages)\.[a-zA-Z0-9-]+\.json$/.test(name)) {
      throw new Error(`Invalid Desktop partition ref: ${name || "<missing>"}`);
    }
    return resolve(dataDir, name);
  }

  async function cleanupReplacedPartition(previous, current) {
    if (!previous || previous === current) return;
    await rm(partitionPath(previous), { force: true }).catch(() => {});
  }

  return {
    ensureStore,
    readStore,
    readControlStore,
    queryControlStore,
    updateTaskSync,
    readStoreWithMessages,
    readChatSnapshotStore,
    readChatMetadata,
    captureStateView,
    updateStore,
    updateControlStore,
    updateChatMetadata,
    updateChatSession,
    updateStoreWithMessages
  };
}

function validPartitionManifest(value) {
  return value?.schema_version === PARTITION_MANIFEST_VERSION
    && typeof value.message_file === "string"
    && typeof value.task_projection_file === "string";
}

function normalizePartitionManifest(value) {
  return {
    schema_version: PARTITION_MANIFEST_VERSION,
    generation: String(value.generation || ""),
    message_file: String(value.message_file || ""),
    task_projection_file: String(value.task_projection_file || "")
  };
}

function controlSnapshot(store, partitions) {
  const { messages: _messages, ...control } = store;
  const { task_sync: _taskSync, ...platform } = control.platform || {};
  return {
    ...control,
    platform,
    partitions
  };
}

export function normalizeStore(store) {
  const requiresTaskRehydration = Number(store?.version || 0) < TASK_REHYDRATION_VERSION;
  const automation = normalizeAutomationState(store.automation || {});
  const hasPersistedChatSelection = Boolean(store.chat)
    && Object.prototype.hasOwnProperty.call(store.chat, "selected_session_id");
  const normalized = {
    version: DESKTOP_STORE_VERSION,
    projects: Array.isArray(store.projects) ? store.projects : [],
    runs: Array.isArray(store.runs) ? store.runs : [],
    sessions: store.sessions && typeof store.sessions === "object" ? { ...store.sessions } : {},
    messages: store.messages && typeof store.messages === "object" ? { ...store.messages } : {},
    settings: normalizeSettings(store.settings || {}),
    automation,
    platform: normalizePlatformState(store.platform || {}, automation, store.automation || {}, { requiresTaskRehydration }),
    chat: normalizeChatState(store.chat || {})
  };
  for (const [projectIdValue, sessions] of Object.entries(normalized.sessions)) {
    normalized.sessions[projectIdValue] = Array.isArray(sessions)
      ? sessions.map((session) => normalizeDesktopSession(session, projectIdValue)).filter(Boolean)
      : [];
  }
  for (const project of normalized.projects) {
    const legacyMessages = Array.isArray(normalized.messages[project.id]) ? normalized.messages[project.id] : null;
    if (legacyMessages) {
      const session = ensureProjectSession(normalized, project.id);
      normalized.messages[session.id] = legacyMessages.map((message) => ({
        ...message,
        session_id: session.id
      }));
      delete normalized.messages[project.id];
    } else {
      normalized.sessions[project.id] ||= [];
    }
  }
  if (!hasPersistedChatSelection) {
    normalized.chat.selected_session_id = Object.values(normalized.sessions).flat()
      .filter((session) => session.kind === "chat")
      .sort((left, right) => String(right.updated_at).localeCompare(String(left.updated_at)))[0]?.id || "";
  }
  normalized.runs = normalized.runs.map((run) => {
    const { activity: _activity, ...runRecord } = run || {};
    if (run?.session_id) {
      return runRecord;
    }
    const session = ensureProjectSession(normalized, runRecord.project_id);
    return { ...runRecord, session_id: session.id };
  });
  return normalized;
}

export function defaultPlatformState() {
  return {
    active_workset_id: "WORKSET-DEFAULT",
    today_project_ids: [],
    worksets: [{
      id: "WORKSET-DEFAULT",
      name: "当前产品集",
      project_ids: [],
      created_at: "",
      updated_at: ""
    }],
    workspace_preferences: {},
    ui_preferences: {
      work_inspector_width_px: WORK_INSPECTOR_DEFAULT_WIDTH,
      today: { selected_project_id: "all", selected_mode: "", selected_item_id: "", drafts: {} }
    },
    task_sync: defaultTaskSyncState(),
    feedback_v2: {
      status: "unavailable",
      endpoint_origin: "",
      checked_at: "",
      features: {},
      error: ""
    }
  };
}

export function defaultChatState() {
  return {
    selected_session_id: "",
    draft: { project_id: "", text: "", model: "", reasoning_effort: "", updated_at: "" }
  };
}

export function normalizeChatState(value = {}) {
  const draft = value.draft && typeof value.draft === "object" && !Array.isArray(value.draft) ? value.draft : {};
  return {
    consultations: value.consultations && typeof value.consultations === "object" ? value.consultations : {},
    consultation_pending: value.consultation_pending && typeof value.consultation_pending === "object" ? value.consultation_pending : {},
    task_sources:value.task_sources && typeof value.task_sources=== "object" ? value.task_sources : {},
    selected_session_id: String(value.selected_session_id || ""),
    draft: {
      project_id: String(draft.project_id || ""),
      text: String(draft.text || "").slice(0, 100_000),
      native_context:normalizeChatContext(draft.native_context),
      start_auto:draft.start_auto === true,
      auto_associate_task:draft.start_auto === true || draft.auto_associate_task !== false,
      model: String(draft.model || ""),
      reasoning_effort: String(draft.reasoning_effort || ""),
      updated_at: String(draft.updated_at || "")
    }
  };
}

function normalizeDesktopSession(value, projectIdValue) {
  if (!value || typeof value !== "object" || Array.isArray(value) || !value.id) return null;
  const kind = value.kind === "chat" ? "chat" : value.kind === "automation-task" ? "automation-task" : "legacy";
  const activeStatuses = new Set(["starting", "running", "waiting_approval", "interrupting"]);
  const status = [...activeStatuses, "draft", "completed", "interrupted", "failed"].includes(value.status) ? value.status : "completed";
  return {
    ...value,
    id: String(value.id),
    project_id: String(value.project_id || projectIdValue),
    kind,
    // Older background task sessions had no visibility flag. CHAT identities
    // originate in the interactive composer and remain visible after linking.
    chat_hidden: typeof value.chat_hidden === "boolean"
      ? value.chat_hidden
      : kind === "automation-task" && !String(value.id).startsWith("CHAT-"),
    title: kind === "automation-task"
      ? normalizeAutomationSessionTitle(value.title)
      : String(value.title || (kind === "chat" ? "New chat" : "Automation")),
    thread_id: String(value.thread_id || ""),
    turn_id: String(value.turn_id || ""),
    retry_client_request_id: ["chat", "automation-task"].includes(kind) ? String(value.retry_client_request_id || "") : "",
    status,
    error: String(value.error || ""),
    draft: String(value.draft || "").slice(0, 100_000),
    created_at: String(value.created_at || ""),
    updated_at: String(value.updated_at || value.created_at || "")
  };
}

function normalizeAutomationSessionTitle(value) {
  const title = String(value || "Automation");
  const prefix = "待办 · ";
  return title.startsWith(prefix)
    ? `${prefix}${taskDisplayTitle(title.slice(prefix.length), "Automation")}`
    : taskDisplayTitle(title, "Automation");
}

export function normalizePlatformState(value = {}, automation = defaultAutomationState(), legacyAutomation = automation, { requiresTaskRehydration = false } = {}) {
  const defaults = defaultPlatformState();
  const migratedProjectIds = Object.keys(automation.project_bindings || {}).sort(compareScalarIds);
  const inputWorksets = Array.isArray(value.worksets) ? value.worksets : [];
  const worksets = inputWorksets.map(normalizeWorkset).filter(Boolean);
  if (worksets.length === 0) {
    worksets.push({
      ...defaults.worksets[0],
      project_ids: migratedProjectIds
    });
  }
  const activeId = String(value.active_workset_id || "").trim();
  const activeWorksetId = worksets.some((workset) => workset.id === activeId)
    ? activeId
    : worksets[0].id;
  const todayProjectIds = Array.isArray(value.today_project_ids)
    ? [...new Set(value.today_project_ids.map((item) => String(item || "").trim()).filter(Boolean))]
    : [...(worksets.find((workset) => workset.id === activeWorksetId)?.project_ids || [])];
  const preferences = value.workspace_preferences && typeof value.workspace_preferences === "object" && !Array.isArray(value.workspace_preferences)
    ? value.workspace_preferences
    : {};
  const feedbackV2 = value.feedback_v2 && typeof value.feedback_v2 === "object" && !Array.isArray(value.feedback_v2)
    ? value.feedback_v2
    : {};
  const feedbackStatuses = new Set(["unavailable", "checking", "available", "degraded"]);
  const uiPreferences = value.ui_preferences && typeof value.ui_preferences === "object" && !Array.isArray(value.ui_preferences)
    ? value.ui_preferences
    : {};
  const todayPreference = uiPreferences.today && typeof uiPreferences.today === "object" && !Array.isArray(uiPreferences.today)
    ? uiPreferences.today
    : {};
  const todayDrafts = todayPreference.drafts && typeof todayPreference.drafts === "object" && !Array.isArray(todayPreference.drafts)
    ? Object.fromEntries(Object.entries(todayPreference.drafts).slice(0, 200).map(([id, draft]) => [String(id).slice(0, 240), String(draft || "").slice(0, 100_000)]).filter(([id]) => id))
    : {};
  return {
    active_workset_id: activeWorksetId,
    today_project_ids: todayProjectIds,
    worksets,
    workspace_preferences: Object.fromEntries(Object.entries(preferences).map(([projectId, preference]) => {
      const item = preference && typeof preference === "object" && !Array.isArray(preference) ? preference : {};
      return [String(projectId), {
        pinned: Boolean(item.pinned),
        color: safeColorToken(item.color),
        last_opened_at: String(item.last_opened_at || "")
      }];
    })),
    ui_preferences: {
      work_inspector_width_px: normalizeWorkInspectorWidth(uiPreferences.work_inspector_width_px),
      today: {
        selected_project_id: String(todayPreference.selected_project_id || "all").slice(0, 120),
        selected_mode: ["intervention", "configuration"].includes(todayPreference.selected_mode) ? todayPreference.selected_mode : "",
        selected_item_id: String(todayPreference.selected_item_id || "").slice(0, 240),
        drafts: todayDrafts
      }
    },
    task_sync: normalizeTaskSyncState(value.task_sync, legacyAutomation, { requiresRehydration: requiresTaskRehydration }),
    feedback_v2: {
      status: feedbackStatuses.has(feedbackV2.status) ? feedbackV2.status : defaults.feedback_v2.status,
      endpoint_origin: String(feedbackV2.endpoint_origin || ""),
      checked_at: String(feedbackV2.checked_at || ""),
      features: booleanMap(feedbackV2.features),
      error: String(feedbackV2.error || "")
    }
  };
}

export function defaultTaskSyncState() {
  return {
    session_epoch: 0,
    identity_key: "",
    user: null,
    project_catalog: [],
    projects: {},
    task_replacements: {},
    source_status: "logged_out",
    rehydration_required: false,
    last_reconciled_at: "",
    errors: []
  };
}

export function normalizeTaskSyncState(value = {}, legacyAutomation = {}, { requiresRehydration = false } = {}) {
  const current = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const legacySnapshot = legacyAutomation?.snapshot && typeof legacyAutomation.snapshot === "object"
    ? legacyAutomation.snapshot
    : {};
  const legacyRealtime = legacyAutomation?.realtime?.projects && typeof legacyAutomation.realtime.projects === "object"
    ? legacyAutomation.realtime.projects
    : {};
  const inputProjects = current.projects && typeof current.projects === "object" && !Array.isArray(current.projects)
    ? current.projects
    : {};
  const legacyProjectIndex = new Map((legacySnapshot.projects || [])
    .filter((project) => project?.id !== undefined)
    .map((project) => [String(project.id), project]));
  for (const projectId of Object.keys(legacyRealtime)) {
    if (!legacyProjectIndex.has(String(projectId))) legacyProjectIndex.set(String(projectId), { id: String(projectId), name: String(projectId) });
  }
  for (const task of legacySnapshot.tasks || []) {
    const projectId = String(task?.project_id || "");
    if (projectId && !legacyProjectIndex.has(projectId)) legacyProjectIndex.set(projectId, { id: projectId, name: projectId });
  }
  const migratedProjects = Object.fromEntries([...legacyProjectIndex.entries()].map(([projectId, project]) => {
    return [projectId, {
      project,
      tasks: (legacySnapshot.tasks || []).filter((task) => String(task?.project_id || "") === projectId),
      tags: [],
      trusted: false,
      revision: 0,
      synced_at: String(legacySnapshot.synced_at || ""),
      ...(legacyRealtime[projectId] || {})
    }];
  }).filter(Boolean));
  const projects = Object.fromEntries(Object.entries({ ...migratedProjects, ...inputProjects }).map(([projectId, item]) => {
    const project = item && typeof item === "object" && !Array.isArray(item) ? item : {};
    const normalized = normalizeTaskSyncProject(project, projectId);
    if (requiresRehydration) normalized.trusted = false;
    return [String(projectId), normalized];
  }));
  const projectCatalogInput = Array.isArray(current.project_catalog) && current.project_catalog.length > 0
    ? current.project_catalog
    : Array.isArray(legacySnapshot.projects) ? legacySnapshot.projects : [];
  const sourceStatuses = new Set(["logged_out", "unconfigured", "syncing", "healthy", "degraded", "unauthenticated", "error"]);
  const replacementInput = current.task_replacements && typeof current.task_replacements === "object" && !Array.isArray(current.task_replacements)
    ? current.task_replacements
    : {};
  return {
    session_epoch: nonNegativeInteger(current.session_epoch),
    identity_key: String(current.identity_key || ""),
    user: current.user && typeof current.user === "object" ? current.user : legacySnapshot.user || null,
    project_catalog: projectCatalogInput.filter((project) => project && typeof project === "object" && project.id !== undefined),
    projects,
    task_replacements: Object.fromEntries(Object.entries(replacementInput)
      .map(([key, replacement]) => {
        const normalized = normalizeTaskReplacement(replacement, key);
        return normalized ? [normalized.id, normalized] : null;
      })
      .filter(Boolean)),
    source_status: requiresRehydration && (current.identity_key || current.user || projectCatalogInput.length > 0 || Object.keys(projects).length > 0)
      ? "syncing"
      : sourceStatuses.has(current.source_status)
        ? current.source_status
        : sourceStatuses.has(legacySnapshot.source_status) ? legacySnapshot.source_status : "logged_out",
    rehydration_required: Boolean(requiresRehydration || current.rehydration_required),
    last_reconciled_at: String(current.last_reconciled_at || legacySnapshot.synced_at || ""),
    errors: Array.isArray(current.errors)
      ? current.errors.map(normalizeAutomationError).slice(0, 50)
      : Array.isArray(legacySnapshot.errors) ? legacySnapshot.errors.map(normalizeAutomationError).slice(0, 50) : []
  };
}

function normalizeTaskReplacement(value, fallbackId) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const sourceTaskId = String(value.source_task_id || "").trim();
  const sourceProjectId = String(value.source_project_id || "").trim();
  const targetTaskId = String(value.target_task_id || "").trim();
  const targetProjectId = String(value.target_project_id || "").trim();
  if (!sourceTaskId || !sourceProjectId || !targetTaskId || !targetProjectId) return null;
  const id = String(value.id || fallbackId || `${sourceProjectId}:${sourceTaskId}`).trim();
  const status = value.status === "source_delete_failed" ? "source_delete_failed" : "source_delete_pending";
  return {
    id,
    status,
    source_task_id: sourceTaskId,
    source_project_id: sourceProjectId,
    target_task_id: targetTaskId,
    target_project_id: targetProjectId,
    error: String(value.error || "").slice(0, 1000),
    created_at: String(value.created_at || ""),
    updated_at: String(value.updated_at || value.created_at || "")
  };
}

function normalizeTaskSyncProject(value, projectId) {
  const statuses = new Set(["idle", "connecting", "recovering", "connected", "reconnecting", "degraded"]);
  const modes = new Set(["unknown", "resumable", "legacy"]);
  return {
    project: value.project && typeof value.project === "object"
      ? value.project
      : { id: String(projectId), name: String(projectId) },
    tasks: Array.isArray(value.tasks) ? value.tasks.map(normalizeStoredTask).filter(Boolean) : [],
    tags: Array.isArray(value.tags) ? value.tags.filter((tag) => tag && typeof tag === "object") : [],
    trusted: Boolean(value.trusted),
    revision: nonNegativeInteger(value.revision),
    synced_at: String(value.synced_at || value.last_refreshed_at || ""),
    state: statuses.has(value.state) ? value.state : "idle",
    mode: modes.has(value.mode) ? value.mode : "unknown",
    cursor: positiveSafeInteger(value.cursor),
    last_event_at: String(value.last_event_at || ""),
    last_refreshed_at: String(value.last_refreshed_at || value.synced_at || ""),
    updated_at: String(value.updated_at || ""),
    retry_at: String(value.retry_at || ""),
    connection_status: ["connected", "disconnected"].includes(value.connection_status) ? value.connection_status : "unknown",
    error: String(value.error || "")
  };
}

export function normalizeWorkset(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const id = String(value.id || "").trim();
  const name = String(value.name || "").trim().slice(0, 80);
  if (!id || !name) return null;
  const projectIds = Array.isArray(value.project_ids)
    ? [...new Set(value.project_ids.map((item) => String(item || "").trim()).filter(Boolean))]
    : [];
  return {
    id,
    name,
    project_ids: projectIds,
    created_at: String(value.created_at || ""),
    updated_at: String(value.updated_at || value.created_at || "")
  };
}

export function defaultSettings() {
  return {
    codex: normalizeCodexSettings(),
    network: normalizeNetworkSettings(),
    task_source: {
      enabled: true,
      base_url: DEFAULT_WORKSHOP_BASE_URL,
      service_name: "workshop",
      auth_mode: "nebula",
      access_token: "",
      refresh_token: "",
      token_type: "Bearer",
      access_token_expires_at: 0,
      refresh_token_expires_at: 0,
      last_login_activity_at: 0,
      auth_state: "logged_out",
      auth_error: "",
      user_id: "",
      username: "",
      app_id: "arckit-runtime",
      session_id: ""
    }
  };
}

export function normalizeSettings(settings = {}) {
  const defaults = defaultSettings();
  const taskSource = settings.task_source && typeof settings.task_source === "object"
    ? settings.task_source
    : {};
  return {
    codex: normalizeCodexSettings(settings.codex),
    network: normalizeNetworkSettings(settings),
    task_source: normalizeTaskSourceSettings({
      ...defaults.task_source,
      ...taskSource,
      service_name: safeIdentifier(taskSource.service_name, defaults.task_source.service_name),
      app_id: safeIdentifier(taskSource.app_id, defaults.task_source.app_id)
    })
  };
}

export function publicSettings(settings = {}) {
  const normalized = normalizeSettings(settings);
  const taskSource = normalized.task_source;
  const exposesDebugHeaders = taskSource.auth_mode === "headers";
  return {
    codex: normalized.codex,
    network: publicNetworkSettings(normalized.network),
    task_source: {
      enabled: taskSource.enabled,
      base_url: taskSource.base_url,
      service_name: taskSource.service_name,
      auth_mode: taskSource.auth_mode,
      user_id: exposesDebugHeaders ? taskSource.user_id : "",
      username: exposesDebugHeaders ? taskSource.username : "",
      app_id: taskSource.app_id,
      session_id: exposesDebugHeaders ? taskSource.session_id : "",
      access_token: "",
      access_token_configured: Boolean(taskSource.access_token),
      refresh_session_configured: Boolean(taskSource.refresh_token),
      authentication: authProjection(taskSource)
    }
  };
}

export function defaultAutomationState() {
  return {
    enabled: false,
    queue_paused: false,
    concurrency_limit: 3,
    project_bindings: {},
    project_participation: {},
    requested_tasks: {},
    active_executions: {},
    selected_execution_id: "",
    acceptance_feedback_items: [],
    attention_items: [],
    recovery_items: [],
    stopped_executions: [],
    recent_completions: []
  };
}

export function normalizeAutomationState(value = {}) {
  const activeExecutionsInput = value.active_executions && typeof value.active_executions === "object" && !Array.isArray(value.active_executions)
    ? value.active_executions
    : {};
  const activeExecutions = Object.fromEntries(Object.entries(activeExecutionsInput)
    .map(([laneKey, execution]) => {
      const normalized = normalizeActiveTask(execution, laneKey);
      return normalized ? [normalized.workspace_key, normalized] : null;
    })
    .filter(Boolean));
  const legacyActiveTask = normalizeActiveTask(value.active_task);
  if (legacyActiveTask && !activeExecutions[legacyActiveTask.workspace_key]) {
    activeExecutions[legacyActiveTask.workspace_key] = legacyActiveTask;
  }
  const activeFeedbackIds = new Set(Object.values(activeExecutions)
    .filter((execution) => execution.execution_kind === "acceptance_feedback")
    .map((execution) => execution.feedback_id));
  const feedbackItems = Array.isArray(value.acceptance_feedback_items)
    ? value.acceptance_feedback_items.map(normalizeAcceptanceFeedbackItem).filter(Boolean)
    : [];
  for (const item of feedbackItems) {
    if (item.status === "running" && !activeFeedbackIds.has(item.feedback_id)) {
      item.status = "queued";
      item.progress = "Runtime 重启后已重新排队";
      item.ready_at ||= item.updated_at || item.created_at;
    }
  }
  const attentionItems = Array.isArray(value.attention_items) ? value.attention_items.slice(0, 50).map((item) => item.kind === "external_dependency" ? { ...item, responsibility: "external" } : item) : [];
  for (const execution of Object.values(activeExecutions)) {
    if (execution.intervention_kind !== "external_dependency") continue;
    if (attentionItems.some((item) => String(item.task_id) === String(execution.task_id))) continue;
    attentionItems.push({
      id: `ATTENTION-${execution.task_id}`,
      task_id: execution.task_id,
      project_id: execution.project_id,
      run_id: execution.run_id || "",
      feedback_id: execution.feedback_id || "",
      kind: "external_dependency",
      responsibility: "external",
      reason: execution.intervention_reason || "存在 Automation 无法自行完成的外部依赖。",
      question: execution.intervention_resume_condition || "请协调依赖完成后确认，Automation 将重新检查并继续。",
      created_at: execution.intervention_started_at || ""
    });
  }
  return {
    enabled: Boolean(value.enabled),
    queue_paused: Boolean(value.queue_paused),
    concurrency_limit: Math.min(8, Math.max(1, Number.parseInt(value.concurrency_limit, 10) || 3)),
    project_bindings: stringMap(value.project_bindings),
    project_participation: booleanMap(value.project_participation),
    requested_tasks: stringMap(value.requested_tasks),
    active_executions: activeExecutions,
    selected_execution_id: selectExecutionId(value.selected_execution_id, activeExecutions),
    acceptance_feedback_items: feedbackItems,
    attention_items: attentionItems.slice(0, 50),
    recovery_items: Array.isArray(value.recovery_items)
      ? value.recovery_items.slice(0, 50).map((item) => ({ ...item, responsibility: item.responsibility || "runtime" }))
      : [],
    stopped_executions: Array.isArray(value.stopped_executions) ? value.stopped_executions : [],
    recent_completions: Array.isArray(value.recent_completions)
      ? value.recent_completions.map((item) => ({
          ...item,
          title: taskDisplayTitle(item?.title, item?.task_id)
        }))
      : []
  };
}

function normalizeStoredTask(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const content = String(value.content ?? value.title ?? "");
  const displayTitle = taskDisplayTitle(content, value.title || value.id);
  return {
    ...value,
    display_title: displayTitle,
    title: displayTitle,
    content
  };
}

function normalizeActiveTask(value, persistedLaneKey = "") {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const caseStatuses = new Set(["unbound", "unknown", "active", "resolved"]);
  const closeoutStatuses = new Set(["pending", "running", "completed", "failed"]);
  const remoteCompletionStatuses = new Set(["pending", "writing", "failed", "awaiting_sync"]);
  const caseId = String(value.case_id || "");
  const workspaceKey = String(value.workspace_key || value.local_project_id || value.local_project_path || persistedLaneKey || value.project_id || "").trim();
  if (!workspaceKey) return null;
  const executionId = String(value.execution_id || legacyExecutionId(value, workspaceKey));
  const legacyExternalWait = value.phase === "external_wait";
  return {
    ...value,
    phase: legacyExternalWait || value.intervention_kind === "external_dependency" ? "waiting_external" : value.phase,
    execution_id: executionId,
    workspace_key: workspaceKey,
    task_title: taskDisplayTitle(value.task_title, value.task_id),
    execution_kind: value.execution_kind === "acceptance_feedback" ? "acceptance_feedback" : "todo",
    feedback_id: String(value.feedback_id || ""),
    case_id: caseId,
    case_status: caseStatuses.has(value.case_status) ? value.case_status : caseId ? "unknown" : "unbound",
    case_resolved_at: String(value.case_resolved_at || ""),
    case_binding_source: String(value.case_binding_source || ""),
    case_binding_run_id: String(value.case_binding_run_id || ""),
    case_bound_at: String(value.case_bound_at || ""),
    thread_id: String(value.thread_id || ""),
    thread_bound_at: String(value.thread_bound_at || ""),
    intervention_kind: String(value.intervention_kind || (legacyExternalWait ? "external_dependency" : "")),
    intervention_reason: String(value.intervention_reason || (legacyExternalWait ? value.external_wait_reason : "") || ""),
    intervention_resume_condition: String(value.intervention_resume_condition || (legacyExternalWait ? value.external_wait_resume_condition : "") || ""),
    intervention_started_at: String(value.intervention_started_at || (legacyExternalWait ? value.external_wait_started_at : "") || ""),
    last_compaction_turn_id: String(value.last_compaction_turn_id || ""),
    closeout_status: closeoutStatuses.has(value.closeout_status)
      ? value.closeout_status
      : value.closeout_completed_at ? "completed" : "pending",
    closeout_completed_at: String(value.closeout_completed_at || ""),
    remote_completion_status: remoteCompletionStatuses.has(value.remote_completion_status)
      ? value.remote_completion_status
      : "pending"
  };
}

function legacyExecutionId(value, workspaceKey) {
  const identity = [workspaceKey, value.execution_kind || "todo", value.feedback_id || "", value.task_id || "", value.claimed_at || value.started_at || "legacy"].join("\0");
  return `EXEC-${createHash("sha256").update(identity).digest("hex").slice(0, 20)}`;
}

function selectExecutionId(selectedExecutionId, activeExecutions) {
  const requested = String(selectedExecutionId || "");
  const executions = Object.values(activeExecutions);
  if (executions.some((execution) => execution.execution_id === requested)) return requested;
  return executions.sort((left, right) => String(right.started_at || right.claimed_at || "").localeCompare(String(left.started_at || left.claimed_at || "")))[0]?.execution_id || "";
}

export function normalizeAcceptanceFeedbackItem(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const feedbackId = String(value.feedback_id || "").trim();
  const taskId = String(value.source_task_id || "").trim();
  if (!feedbackId || !taskId) return null;
  const statuses = new Set(["queued", "running", "awaiting_human", "blocked", "resolved", "cancelled", "external_wait", "stopped"]);
  const status = value.status;
  return {
    feedback_id: feedbackId,
    idempotency_key: String(value.idempotency_key || ""),
    message_id: String(value.message_id || ""),
    original_feedback: String(value.original_feedback || ""),
    status: statuses.has(status) ? status : "queued",
    progress: String(value.progress || "等待执行"),
    source_project_id: String(value.source_project_id || ""),
    source_task_id: taskId,
    source_task_title: taskDisplayTitle(value.source_task_title, taskId),
    source_task_state: ["completed", "accepted"].includes(value.source_task_state) ? value.source_task_state : "completed",
    source_completion_at: String(value.source_completion_at || ""),
    source_run_id: String(value.source_run_id || ""),
    source_case_id: String(value.source_case_id || ""),
    local_project_id: String(value.local_project_id || ""),
    session_id: String(value.session_id || ""),
    thread_id: String(value.thread_id || ""),
    ready_at: String(value.ready_at || value.created_at || ""),
    current_run_id: String(value.current_run_id || ""),
    current_case_id: String(value.current_case_id || ""),
    evidence: Array.isArray(value.evidence) ? value.evidence.map(String).filter(Boolean).slice(0, 50) : [],
    result: String(value.result || ""),
    blocking_reason: String(value.blocking_reason || ""),
    intervention_kind: String(value.intervention_kind || (value.status === "external_wait" ? "external_dependency" : "")),
    created_at: String(value.created_at || ""),
    updated_at: String(value.updated_at || value.created_at || ""),
    archived_at: String(value.archived_at || ""),
    cancelled_at: String(value.cancelled_at || ""),
    resolved_at: String(value.resolved_at || "")
  };
}

export function buildRuntimeEnv(baseEnv, settings, consumer = 'codex') {
  return buildNetworkEnv(baseEnv, settings, consumer);
}

export function ensureProjectSession(store, projectIdValue) {
  store.sessions ||= {};
  store.messages ||= {};
  store.sessions[projectIdValue] ||= [];
  if (store.sessions[projectIdValue].length === 0) {
    const session = {
      id: `SESSION-${projectIdValue}-default`,
      project_id: projectIdValue,
      title: "Automation",
      kind: "automation-task",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    };
    store.sessions[projectIdValue].push(session);
    store.messages[session.id] ||= [];
  }
  return store.sessions[projectIdValue][0];
}

export function getSession(store, projectIdValue, sessionIdValue = "") {
  ensureProjectSession(store, projectIdValue);
  const session = sessionIdValue
    ? store.sessions[projectIdValue].find((item) => item.id === sessionIdValue)
    : store.sessions[projectIdValue][0];
  if (!session) {
    throw new Error(`Unknown session: ${sessionIdValue}`);
  }
  store.messages[session.id] ||= [];
  return session;
}

export function findSession(store, projectIdValue, sessionIdValue = "") {
  const sessions = store.sessions?.[projectIdValue] || [];
  const session = sessionIdValue
    ? sessions.find((item) => item.id === sessionIdValue)
    : sessions[0];
  if (!session) {
    return null;
  }
  store.messages[session.id] ||= [];
  return session;
}

export function deleteProjectSession(store, projectIdValue, sessionIdValue) {
  const sessions = store.sessions?.[projectIdValue] || [];
  const session = sessions.find((item) => item.id === sessionIdValue);
  if (!session) {
    return null;
  }
  store.sessions[projectIdValue] = sessions.filter((item) => item.id !== sessionIdValue);
  delete store.messages?.[sessionIdValue];
  return session;
}

export function findSessionById(store, sessionIdValue) {
  const id = String(sessionIdValue || "");
  for (const [projectIdValue, sessions] of Object.entries(store.sessions || {})) {
    const session = (sessions || []).find((item) => item.id === id);
    if (session) return { project_id: projectIdValue, session };
  }
  return null;
}

export function projectId(projectPath) {
  return createHash("sha256").update(resolve(projectPath)).digest("hex").slice(0, 16);
}

export async function writeJson(path, value) {
  await mkdir(dirname(path), { recursive: true });
  const tempPath = `${path}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
  try {
    const endSerialize = beginStallOperation('store.json.stringify');
    let serialized;
    try { serialized = `${JSON.stringify(value, null, 2)}\n`; endSerialize('ok', { chars: serialized.length }); }
    catch (error) { endSerialize('error'); throw error; }
    await traceStallOperation('store.file.write', () => writeFile(tempPath, serialized, "utf8"), { chars: serialized.length });
    await rename(tempPath, path);
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}

export async function appendText(path, text) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text, { encoding: "utf8", flag: "a" });
}

export async function appendJsonLine(path, value) {
  await appendText(path, `${JSON.stringify(value)}\n`);
}

async function readJsonWithRetry(path) {
  let lastError;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      const endRead = beginStallOperation('store.file.read');
      let text;
      try { text = await readFile(path, "utf8"); endRead('ok', { chars: text.length }); }
      catch (error) { endRead('error'); throw error; }
      return traceStallOperation('store.json.parse', () => JSON.parse(text), { chars: text.length });
    } catch (error) {
      lastError = error;
      if (!(error instanceof SyntaxError) || attempt === 3) {
        break;
      }
      await delay(25 * (attempt + 1));
    }
  }
  throw lastError;
}

function delay(ms) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms));
}

function safeIdentifier(value, fallback) {
  const text = String(value || "").trim();
  return /^[a-zA-Z0-9_-]+$/.test(text) ? text : fallback;
}

function stringMap(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  return Object.fromEntries(Object.entries(value)
    .map(([key, item]) => [String(key), String(item || "").trim()])
    .filter(([, item]) => item));
}

function booleanMap(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [String(key), Boolean(item)]));
}

function compareScalarIds(left, right) {
  return String(left).localeCompare(String(right), undefined, { numeric: true });
}

function safeColorToken(value) {
  const text = String(value || "").trim();
  return /^[a-z0-9-]{1,32}$/i.test(text) ? text : "";
}

function nonNegativeInteger(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 ? number : 0;
}

function positiveSafeInteger(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : 0;
}

function normalizeAutomationError(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {
      code: "task_source_error",
      status: 0,
      message: String(value || "Task source error"),
      project_id: "",
      section: ""
    };
  }
  return {
    code: String(value.code || "task_source_error"),
    status: Number(value.status || 0),
    message: String(value.message || "Task source error"),
    project_id: String(value.project_id || ""),
    ...(Number(value.retry_at) > 0 ? { retry_at: Number(value.retry_at) } : {}),
    ...(Number(value.retry_after_ms) > 0 ? { retry_after_ms: Number(value.retry_after_ms) } : {}),
    section: String(value.section || "")
  };
}

// Only objects traversed here are trusted as deeply frozen. Object.freeze alone
// on an external object does not establish the same guarantee for its children.
const frozenStateObjects = new WeakSet();
function freezeState(value) {
  if (!value || typeof value !== "object" || frozenStateObjects.has(value)) return value;
  frozenStateObjects.add(value);
  for (const child of Object.values(value)) freezeState(child);
  return Object.freeze(value);
}
