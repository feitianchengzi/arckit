export function createChatPageTabs({coordinator, getTitle, changed, scoped = () => false, canOpen = () => true}) {
  const retained = [];
  const drafts = new Map();
  let temporary = null;
  let active = null;
  let navigation = Promise.resolve();
  let navigating = false;
  let generation = 0;

  function list() {
    return [...retained, ...(temporary ? [temporary] : [])].filter(canOpen);
  }

  function capture() {
    const {owner, draft, native_context, configuration, auto_associate_task} = coordinator.getState();
    if (!active || owner.project_id !== active.project || owner.session_id !== active.session) return;
    active.input = {draft, native_context: structuredClone(native_context), configuration: {...configuration}, auto_associate_task};
  }

  function hasInput(input) {
    return Boolean(input?.draft || input?.native_context?.capability || input?.native_context?.refs?.length);
  }

  function park(page) {
    if (!page || page.session || !hasInput(page.input)) return;
    const parked = drafts.get(page.project) || [];
    parked.push(page.input);
    drafts.set(page.project, parked);
  }

  function activateOwner() {
    const {owner} = coordinator.getState();
    if (!owner.project_id) {
      active = null;
      return;
    }
    const matches = page => page?.project === owner.project_id && page.session === owner.session_id;
    if (!matches(active)) {
      const existing = owner.session_id && retained.find(matches);
      if (existing) active = existing;
      else if (matches(temporary)) active = temporary;
      else replaceTemporary(owner);
    }
    active.title = getTitle() || '新对话';
    capture();
  }

  function replaceTemporary(owner) {
    park(temporary);
    temporary = {id: temporary?.id || crypto.randomUUID(), project: owner.project_id, session: owner.session_id, retained: false};
    active = temporary;
  }

  let dismissed = false;
  function sync() {
    if (!navigating && !dismissed) activateOwner();
  }

  function adoptDraftSession(previous, owner) {
    if (!active || active.session || active.project !== previous.project_id || owner.project_id !== active.project) return;
    active.session = owner.session_id;
    capture();
  }

  function navigate(operation) {
    const requestedGeneration = generation;
    const result = navigation.catch(() => {}).then(async () => {
      if (requestedGeneration !== generation) return;
      dismissed = false;
      capture();
      navigating = true;
      try {
        const apply = await operation();
        if (requestedGeneration === generation) apply?.();
      } finally {
        if (requestedGeneration === generation) {
          navigating = false;
          sync();
          changed();
        }
      }
    });
    navigation = result;
    return result;
  }

  async function loadPage(page) {
    if (!canOpen(page)) throw Error('该 Chat 已不在当前可访问范围内。');
    if (active === page) return;
    if (page.session) await coordinator.selectSession(page.session);
    else await coordinator.newDraft(page.project, page.input?.configuration, page.input);
  }

  function select(id) {
    return navigate(async () => {
      const page = list().find(item => item.id === id);
      if (!page) return;
      await loadPage(page);
      return () => { active = page; };
    });
  }

  function openSession(session) {
    return navigate(async () => {
      const page = list().find(item => item.session === session);
      if (page) await loadPage(page);
      else await coordinator.selectSession(session);
      if (page) return () => { active = page; };
    });
  }

  function newPage(project, configuration, initialInput) {
    return navigate(async () => {
      if (!canOpen({project, session: ''})) throw Error('请选择当前范围内的项目。');
      const parked = drafts.get(project);
      const input = initialInput || parked?.at(-1);
      if (!initialInput && temporary?.project === project && !temporary.session && (!input || hasInput(temporary.input))) {
        await loadPage(temporary);
        return () => { active = temporary; };
      }
      await coordinator.newDraft(project, input?.configuration || configuration, input);
      return () => {
        const {owner} = coordinator.getState();
        if (owner.project_id !== project || owner.session_id) return;
        if (!initialInput && input) {
          parked.pop();
          if (!parked.length) drafts.delete(project);
        }
        replaceTemporary(owner);
      };
    });
  }

  function changeDraftWorkspace(project) {
    return navigate(async () => {
      const page = active;
      await coordinator.changeDraftWorkspace(project);
      return () => {
        const {owner} = coordinator.getState();
        if (page && !page.session && !owner.session_id && owner.project_id === project) page.project = project;
      };
    });
  }

  function retain(id) {
    return navigate(async () => {
      const page = list().find(item => item.id === id);
      if (!page) return;
      if (page.retained) await loadPage(page);
      return () => {
        if (page.retained) {
          park(temporary);
          temporary = page;
          temporary.retained = false;
          retained.splice(retained.indexOf(page), 1);
          active = page;
        } else {
          page.retained = true;
          retained.push(page);
          temporary = null;
        }
      };
    });
  }

  function close(id) {
    return navigate(async () => {
      const pages = list().filter(item => !scoped() || item.project === active?.project || item.id === id);
      const page = pages.find(item => item.id === id);
      if (!page) return;
      let next = active;
      if (active === page) {
        next = pages.filter(item => item !== page).at(-1) || null;
        if (next) await loadPage(next);
        else if (!scoped()) await coordinator.newDraft(page.project, coordinator.getState().configuration);
      }
      return () => {
        park(page);
        if (page === temporary) temporary = null;
        else retained.splice(retained.indexOf(page), 1);
        active = next;
        dismissed = scoped() && !next;
      };
    });
  }

  return {
    sync, capture, adoptDraftSession, select, openSession, newPage, changeDraftWorkspace, retain, close, list,
    reveal() { dismissed = false; sync(); },
    current: () => active && canOpen(active) ? active.id : '',
    reset() {
      dismissed = false;
      generation += 1;
      retained.length = 0;
      drafts.clear();
      active = temporary = null;
      navigating = false;
    }
  };
}
