const emptyContext=()=>({capability:null,refs:[]});
function normalizeOwner(value = {}) {
  return {
    session_id: String(value.session_id || ""),
    project_id: String(value.project_id || "")
  };
}

function errorMessage(error) {
  return error?.message || String(error);
}

export function createChatStateCoordinator({
  api,
  normalizeSnapshot = (value) => value,
  createRequestId,
  onDraftSession = () => {},
  delayMs = 350,
  setTimer = setTimeout,
  clearTimer = clearTimeout
} = {}) {
  for (const method of ["createChat", "selectChat", "deleteChat", "renameChat", "interruptChat", "decideChatApproval", "sendChatMessage", "chatSnapshot"]) {
    if (typeof api?.[method] !== "function") throw new TypeError(`Chat state coordinator requires api.${method}.`);
  }
  if (typeof createRequestId !== "function") throw new TypeError("Chat state coordinator requires a request id factory.");

  let value = {
    snapshot: normalizeSnapshot({}),
    owner: normalizeOwner(),
    draft: "",
    auto_associate_task:true,
    native_context:emptyContext(),
    configuration: { model: "", reasoning_effort: "" },
    retry_client_request_id: "",
    sending: false,
    refreshing: false,
    error: ""
  };
  let ownerEpoch = 0;
  let sendEpoch = 0;
  let refreshEpoch = 0;
  let streamRevision = 0;
  const recentStreamPatches = new Map();
  let draftRevision = 0;
  let pendingDraft = null;
  let draftTimer = null;
  let persistenceTail = Promise.resolve();

  function sessionById(snapshot, sessionId) {
    return (snapshot.sessions || []).find((session) => session.id === sessionId) || null;
  }

  function currentProjectId() {
    return sessionById(value.snapshot, value.owner.session_id)?.project_id
      || value.owner.project_id
      || value.snapshot.draft?.project_id
      || value.snapshot.projects?.[0]?.id
      || "";
  }

  function draftPayload(text = value.draft) {
    const payload = {
      session_id: value.owner.session_id,
      project_id: currentProjectId(),
      text: String(text || ""),
      auto_associate_task:value.auto_associate_task !== false,
      ...(value.native_context.capability || value.native_context.refs.length ? {native_context:structuredClone(value.native_context)} : {})
    };
    if (value.configuration.model && value.configuration.reasoning_effort) Object.assign(payload, value.configuration);
    return payload;
  }

  function configurationFor(snapshot, owner = value.owner) {
    const session = sessionById(snapshot, owner.session_id);
    const source = session || snapshot.draft || {};
    return {
      model: String(source.model || ""),
      reasoning_effort: String(source.reasoning_effort || "")
    };
  }

  function clearDraftTimer() {
    if (draftTimer === null) return;
    clearTimer(draftTimer);
    draftTimer = null;
  }

  function enqueueDraft(payload) {
    const request = persistenceTail.catch(() => {}).then(() => api.createChat({ ...payload, response: "ack" }));
    persistenceTail = request;
    return request;
  }

  function persistPendingDraft() {
    if (!pendingDraft) return persistenceTail;
    const payload = pendingDraft;
    pendingDraft = null;
    clearDraftTimer();
    return enqueueDraft(payload);
  }

  function scheduleDraft() {
    pendingDraft = draftPayload();
    clearDraftTimer();
    draftTimer = setTimer(() => {
      draftTimer = null;
      persistPendingDraft().catch(() => {});
    }, delayMs);
  }

  function beginOwnerTransition() {
    ownerEpoch += 1;
    return ownerEpoch;
  }

  function observeOwner() {
    return ownerEpoch;
  }

  function isCurrent(epoch, sessionId = null) {
    return epoch === ownerEpoch && (sessionId === null || sessionId === value.owner.session_id);
  }

  function adoptSnapshot(snapshotValue, { epoch, strategy = "authoritative", sessionId = null } = {}) {
    if (!isCurrent(epoch, sessionId)) return false;
    const snapshot = normalizeSnapshot(snapshotValue);
    const previous = value;
    const snapshotSelection = String(snapshot.selected_session_id || "");
    const previousSession = sessionById(snapshot, previous.owner.session_id);

    if (strategy === "preserve-owner" && (previousSession || (!previous.owner.session_id && previous.owner.project_id))) {
      value = {
        ...previous,
        snapshot,
        configuration: configurationFor(snapshot, previous.owner),
        owner: previousSession
          ? { session_id: previous.owner.session_id, project_id: previousSession.project_id || "" }
          : previous.owner
      };
      return true;
    }

    if (strategy === "adopt-session-preserve-draft" && snapshotSelection && sessionById(snapshot, snapshotSelection)) {
      const session = sessionById(snapshot, snapshotSelection);
      value = {
        ...previous,
        snapshot,
        configuration: configurationFor(snapshot, { session_id: snapshotSelection, project_id: session?.project_id || "" }),
        owner: { session_id: snapshotSelection, project_id: session?.project_id || "" }
      };
      onDraftSession(previous.owner, value.owner);
      return true;
    }

    const selectedSession = sessionById(snapshot, snapshotSelection);
    value = {
      ...previous,
      snapshot,
      owner: selectedSession
        ? { session_id: snapshotSelection, project_id: selectedSession.project_id || "" }
        : { session_id: "", project_id: String(snapshot.draft?.project_id || snapshot.projects?.[0]?.id || "") },
      configuration: configurationFor(snapshot, selectedSession
        ? { session_id: snapshotSelection, project_id: selectedSession.project_id || "" }
        : { session_id: "", project_id: String(snapshot.draft?.project_id || "") }),
      auto_associate_task:(selectedSession || snapshot.draft)?.auto_associate_task !== false,
      native_context:structuredClone(snapshot.draft?.native_context || emptyContext()),
      draft: String(snapshot.draft?.text || "")
    };
    draftRevision += 1;
    return true;
  }

  function adoptDraftOwnerTransition(snapshot, { epoch, acceptedDraftRevision }) {
    return adoptSnapshot(snapshot, {
      epoch,
      strategy: draftRevision === acceptedDraftRevision ? "authoritative" : "preserve-owner"
    });
  }

  async function flushDraft() {
    return persistPendingDraft();
  }

  async function initialize(snapshot) {
    const epoch = beginOwnerTransition();
    adoptSnapshot(snapshot, { epoch });
  }

  async function newDraft(projectId = currentProjectId(), configuration = value.configuration, input = {}) {
    const epoch = beginOwnerTransition();
    const previous = value;
    value = {
      ...value,
      owner: { session_id: "", project_id: String(projectId || "") },
      draft: String(input.draft || ""),
      auto_associate_task:input.auto_associate_task !== false,
      native_context:structuredClone(input.native_context || emptyContext()),
      configuration: {
        model: String(configuration?.model || ""),
        reasoning_effort: String(configuration?.reasoning_effort || "")
      },
      retry_client_request_id: "",
      error: ""
    };
    draftRevision += 1;
    const acceptedDraftRevision = draftRevision;
    try {
      await flushDraft();
      if (!isCurrent(epoch)) return;
      const snapshot = await api.createChat(draftPayload());
      adoptDraftOwnerTransition(snapshot, { epoch, acceptedDraftRevision });
      return snapshot;
    } catch (error) {
      if (isCurrent(epoch) && draftRevision === acceptedDraftRevision) value = previous;
      throw error;
    }
  }

  async function changeDraftWorkspace(projectId) {
    const epoch = beginOwnerTransition();
    const draft = value.draft;
    value.native_context={...value.native_context,refs:[]};
    value = {
      ...value,
      owner: { session_id: "", project_id: String(projectId || "") },
      retry_client_request_id: "",
      error: ""
    };
    const acceptedDraftRevision = draftRevision;
    await flushDraft();
    const snapshot = await api.createChat(draftPayload(draft));
    adoptDraftOwnerTransition(snapshot, { epoch, acceptedDraftRevision });
    return snapshot;
  }

  async function selectSession(sessionId) {
    const epoch = beginOwnerTransition();
    await flushDraft();
    const snapshot = await api.selectChat({ session_id: String(sessionId || "") });
    adoptSnapshot(snapshot, { epoch });
    return snapshot;
  }

  async function deleteCurrentSession() {
    const sessionId = value.owner.session_id;
    if (!sessionId) return null;
    const epoch = beginOwnerTransition();
    value = { ...value, error: "" };
    await flushDraft();
    const result = await api.deleteChat({ session_id: sessionId });
    adoptSnapshot(result.snapshot, { epoch });
    return result;
  }

  async function applySessionMutation(operation) {
    const sessionId = value.owner.session_id;
    if (!sessionId) return null;
    const epoch = observeOwner();
    const snapshot = await operation(sessionId);
    adoptSnapshot(snapshot, { epoch, strategy: "preserve-owner", sessionId });
    return snapshot;
  }

  async function renameCurrentSession(title) {
    return applySessionMutation((sessionId) => api.renameChat({ session_id: sessionId, title: String(title || "") }));
  }

  async function interruptCurrentSession() {
    return applySessionMutation((sessionId) => api.interruptChat({ session_id: sessionId }));
  }

  async function decideApproval(requestId, decision) {
    return applySessionMutation((sessionId) => api.decideChatApproval({
      session_id: sessionId,
      request_id: String(requestId || ""),
      decision: String(decision || "")
    }));
  }

  async function refresh({ quiet = false, resetOwner = false } = {}) {
    const epoch = resetOwner ? beginOwnerTransition() : observeOwner();
    const sessionId = resetOwner ? null : value.owner.session_id;
    const currentRefresh = ++refreshEpoch;
    const acceptedStreamRevision = streamRevision;
    value = { ...value, refreshing: true, ...(!quiet ? { error: "" } : {}) };
    try {
      const snapshot = await api.chatSnapshot({ session_id: value.owner.session_id || "" });
      if (currentRefresh === refreshEpoch) {
        const adopted = adoptSnapshot(snapshot, {
          epoch,
          strategy: resetOwner ? "authoritative" : "preserve-owner",
          sessionId
        });
        if (adopted && streamRevision > acceptedStreamRevision && value.owner.session_id) {
          applyRecentStreamPatches(value.owner.session_id, acceptedStreamRevision);
        }
      }
      return snapshot;
    } catch (error) {
      if (!quiet && currentRefresh === refreshEpoch && isCurrent(epoch, sessionId)) value = { ...value, error: errorMessage(error) };
      throw error;
    } finally {
      if (currentRefresh === refreshEpoch) value = { ...value, refreshing: false };
    }
  }

  function setDraft(text) {
    value = { ...value, draft: String(text || "") };
    draftRevision += 1;
    scheduleDraft();
  }

  function setConfiguration(configuration = {}) {
    value = {
      ...value,
      configuration: {
        model: String(configuration.model || ""),
        reasoning_effort: String(configuration.reasoning_effort || "")
      }
    };
    draftRevision += 1;
    scheduleDraft();
  }

  function prepareRetry() {
    const lastUser = [...(value.snapshot.messages || [])].reverse().find((message) => message.role === "user" && message.kind === "text");
    value = {
      ...value,
      draft: lastUser?.task_text ?? lastUser?.content ?? value.draft,
      native_context:structuredClone(lastUser?.native_context || value.native_context || emptyContext()),
      retry_client_request_id: sessionById(value.snapshot, value.owner.session_id)?.retry_client_request_id || ""
    };
    draftRevision += 1;
  }

  function applyStreamEvent(event = {}) {
    const sessionId = String(event.session_id || "");
    if (event.type !== "chat.message.changed" || !sessionId || sessionId !== value.owner.session_id || !Array.isArray(event.messages)) return false;
    const normalizedPatch = normalizeSnapshot({ messages: event.messages }).messages || [];
    streamRevision += 1;
    const sessionPatches = recentStreamPatches.get(sessionId) || new Map();
    for (const message of normalizedPatch) sessionPatches.set(message.id, { revision: streamRevision, message });
    recentStreamPatches.set(sessionId, sessionPatches);
    while (sessionPatches.size > 500) sessionPatches.delete(sessionPatches.keys().next().value);
    applyMessagePatch(sessionId, normalizedPatch);
    return true;
  }

  function applyRecentStreamPatches(sessionId, afterRevision) {
    const messages = [...(recentStreamPatches.get(sessionId)?.values() || [])]
      .filter((entry) => entry.revision > afterRevision)
      .map((entry) => entry.message);
    if (messages.length) applyMessagePatch(sessionId, messages);
  }

  function applyMessagePatch(sessionId, normalizedPatch) {
    const messages = value.snapshot.selected_session_id === sessionId ? [...(value.snapshot.messages || [])] : [];
    const indexes = new Map(messages.map((message, index) => [message.id, index]));
    for (const message of normalizedPatch) {
      const index = indexes.get(message.id);
      if (index === undefined) {
        indexes.set(message.id, messages.length);
        messages.push(message);
      } else {
        messages[index] = message;
      }
    }
    value = {
      ...value,
      snapshot: { ...value.snapshot, selected_session_id: sessionId, messages }
    };
  }

  async function send(override = null) {
    const startAuto=override?.start_auto === true;
    const autoAssociateTask=value.auto_associate_task !== false;
    const nativeContext=structuredClone(override?.native_context || value.native_context);
    const draftText = override?.text ?? value.draft.trim();
    const text = startAuto ? draftText : draftText || (nativeContext.capability ? `请调用 ${nativeContext.capability.label}` : nativeContext.refs.length ? "请分析引用的上下文。" : "");
    const projectId = currentProjectId();
    if ((!text && !startAuto) || !projectId || value.sending) return null;
    const sessionId = value.owner.session_id;
    const session = sessionById(value.snapshot, sessionId);
    const retryId = value.retry_client_request_id;
    const configuration = { ...value.configuration };
    const acceptedDraftRevision = draftRevision;
    const retryMessage = retryId && value.snapshot.messages?.find(message => message.client_request_id === retryId && message.role === "user");
    const clientRequestId = retryId && retryId === String(session?.retry_client_request_id || "")
      && (retryMessage?.start_auto === true) === startAuto
      ? retryId
      : String(createRequestId());
    const epoch = sessionId ? observeOwner() : beginOwnerTransition();
    const currentSend = ++sendEpoch;
    value = { ...value, sending: true, error: "" };
    try {
      await flushDraft();
      if (!isCurrent(epoch, sessionId || null)) return null;
      if (!override?.preserve_draft && draftRevision === acceptedDraftRevision) {
        value = { ...value, draft: "",native_context:emptyContext() };
        draftRevision += 1;
      }
      const payload = {
        session_id: sessionId,
        project_id: projectId,
        text,
        ...(nativeContext.capability || nativeContext.refs.length ? {native_context:nativeContext} : {}),
        ...(override?.preserve_draft ? {preserve_draft:true} : {}),
        client_request_id: clientRequestId,
        auto_associate_task:autoAssociateTask,
        ...(startAuto ? {start_auto:true} : {})
      };
      if (configuration.model && configuration.reasoning_effort) Object.assign(payload, configuration);
      const snapshot = await api.sendChatMessage(payload);
      value = { ...value, retry_client_request_id: "" };
      const applied = adoptSnapshot(snapshot, {
        epoch,
        strategy: sessionId ? "preserve-owner" : "adopt-session-preserve-draft",
        sessionId: sessionId || null
      });
      if (applied && !sessionId && value.draft) {
        scheduleDraft();
        await flushDraft();
      }
      return snapshot;
    } catch (error) {
      if (isCurrent(epoch, sessionId || null)) {
        const restoredDraft = value.draft || text;
        value = {
          ...value,
          draft: restoredDraft,
          native_context: value.native_context.capability || value.native_context.refs.length ? value.native_context : nativeContext,
          error: errorMessage(error)
        };
        draftRevision += 1;
        try {
          const snapshot = await api.chatSnapshot({ session_id: value.owner.session_id || "" });
          adoptSnapshot(snapshot, { epoch, strategy: "preserve-owner", sessionId: value.owner.session_id || null });
        } catch {}
      }
      throw error;
    } finally {
      if (currentSend === sendEpoch) value = { ...value, sending: false };
    }
  }

  async function clearScopeSelection() {
    const epoch = beginOwnerTransition();
    await flushDraft();
    if (!isCurrent(epoch)) return;
    value = {...value, owner: normalizeOwner(), draft: "", auto_associate_task:true,
    native_context:emptyContext(), error: ""};
    draftRevision += 1;
  }

  function getState() {
    return value;
  }

  return {
    getState,
    clearScopeSelection,
    initialize,
    newDraft,
    changeDraftWorkspace,
    selectSession,
    deleteCurrentSession,
    renameCurrentSession,
    interruptCurrentSession,
    decideApproval,
    refresh,
    setAutoAssociateTask(enabled){
      if(sessionById(value.snapshot,value.owner.session_id)?.task_id || value.sending)return;
      value={...value,auto_associate_task:enabled!==false};
      draftRevision+=1;
      scheduleDraft();
    },
    setNativeContext(context){value={...value,native_context:structuredClone(context)};draftRevision+=1;scheduleDraft();},
    setDraft,
    setConfiguration,
    prepareRetry,
    applyStreamEvent,
    send,
    flushDraft
  };
}
