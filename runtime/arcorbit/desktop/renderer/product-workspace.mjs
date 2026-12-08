const stageForPage = {
  scheduled: 'scheduled',
  idea: 'idea',
  'idea-add': 'idea',
  work: 'work',
  tasks: 'work',
  command: 'command',
  release: 'release',
  operations: 'operations',
  feedback: 'feedback'
};

export function productStage(page) {
  return Object.hasOwn(stageForPage, page) ? stageForPage[page] : '';
}

export function isProductWorkspacePage(page) {
  return Boolean(productStage(page)) || ['product-directory', 'product-detail'].includes(page);
}

function groupProjects(projects, organizations) {
  const groups = new Map();
  for (const project of projects) {
    const organizationId = String(project.organization_id || project.raw?.organization_id || '');
    const organization = organizations.find(item => String(item.id) === organizationId);
    const id = organizationId && organizationId !== '0' ? organizationId : 'personal';
    if (!groups.has(id)) {
      groups.set(id, { name: organization?.name || (id === 'personal' ? '个人项目' : '组织项目'), projects: [] });
    }
    groups.get(id).projects.push(project);
  }
  return [...groups];
}

export function createProductWorkspace({ root, getProjects, getOrganizations, selectProject, openDirectory }) {
  const catalog = root.querySelector('#productWorkspaceCatalog');
  const list = root.querySelector('#productWorkspaceProjects');
  const stages = root.querySelector('#productWorkspaceStages');
  const toggle = root.querySelector('#productCatalogToggle');
  const drawer = root.querySelector('#productWorkspaceDetail');
  const drawerBody = root.querySelector('#productWorkspaceDetailBody');
  const drawerTitle = root.querySelector('#productWorkspaceDetailTitle');
  const drawerClose = root.querySelector('#productWorkspaceDetailClose');
  const narrow = matchMedia('(max-width: 740px)');
  const stageSelect = root.querySelector('#productStageSelect');
  const stageButtons = [...stages.querySelectorAll('[data-page]')];
  stageSelect.append(new Option('产品功能', ''), ...stageButtons.map(button =>
    new Option(button.querySelector('strong').textContent, button.dataset.page)
  ));
  stageSelect.options[0].disabled = true;
  stageSelect.addEventListener('change', () => {
    stageButtons.find(button => button.dataset.page === stageSelect.value)?.click();
  });
  let groupsKey, selection, scopeKey, opened;
  const groupOpen = new Map();
  const detailScroll = new WeakMap();

  function updateDetailBackground() {
    stages.inert = Boolean(opened);
    catalog.inert = Boolean(opened && narrow.matches);
    if (opened) opened.view.inert = narrow.matches;
  }

  function closeDetails(restoreFocus = true) {
    if (!opened) return;
    const { source, marker, focus, view, kind } = opened;
    detailScroll.set(source, [...source.querySelectorAll('.workspace-pane-scroll, .feedback-inspector-scroll, .feedback-message-list, .release-overview, #releaseTranscript')]
      .map(node => [node, node.scrollTop]));
    opened = null;
    source.hidden = true;
    marker.replaceWith(source);
    drawer.hidden = true;
    delete drawer.dataset.kind;
    view.inert = false;
    updateDetailBackground();
    if (restoreFocus) {
      const candidate = focus?.();
      const stage = stageButtons.find(button => button.dataset.page === kind);
      const target = candidate?.isConnected && candidate.getClientRects().length ? candidate : narrow.matches ? stageSelect : stage;
      target?.focus({ preventScroll: true });
    }
  }

  function openDetails(kind, title, focus) {
    const view = root.querySelector('.app-view.is-active');
    if (!view || view.dataset.pageView !== kind) return;
    if (opened?.kind === kind) {
      if (focus) opened.focus = focus;
      return;
    }
    closeDetails(false);
    const source = view.querySelector('[data-product-detail]');
    if (!source) return;
    const marker = document.createComment('product detail');
    source.replaceWith(marker);
    drawerBody.append(source);
    source.hidden = false;
    opened = { kind, source, marker, focus, view };
    drawer.dataset.kind = kind;
    drawerTitle.textContent = title;
    drawer.hidden = false;
    closeCatalog();
    updateDetailBackground();
    for (const [node, scrollTop] of detailScroll.get(source) || []) {
      if (source.contains(node)) node.scrollTop = scrollTop;
    }
    drawerClose.focus({ preventScroll: true });
  }

  drawerClose.addEventListener('click', () => closeDetails());
  narrow.addEventListener('change', updateDetailBackground);
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !opened || event.defaultPrevented || document.querySelector('dialog[open]')) return;
    event.preventDefault();
    closeDetails();
  });

  function closeCatalog() {
    catalog.classList.remove('is-open');
    toggle.setAttribute('aria-expanded', 'false');
  }

  toggle.addEventListener('click', () => {
    const open = catalog.classList.toggle('is-open');
    toggle.setAttribute('aria-expanded', String(open));
  });
  root.querySelector('#productDirectoryButton').onclick = () => {
    const compact = catalog.classList.contains('is-open');
    closeCatalog();
    if (compact) toggle.focus();
    openDirectory();
  };
  list.addEventListener('click', event => {
    const button = event.target.closest('[data-workspace-product]');
    if (!button) return;
    const compact = catalog.classList.contains('is-open');
    closeCatalog();
    if (compact) toggle.focus();
    selectProject(button.dataset.workspaceProduct);
  });
  catalog.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !catalog.classList.contains('is-open')) return;
    event.preventDefault();
    closeCatalog();
    toggle.focus();
  });

  function renderList(projects, currentId) {
    const groups = groupProjects(projects, getOrganizations());
    const key = JSON.stringify(groups.map(([id, group]) => [id, group.name, group.projects.map(p => [p.id, p.name])]));
    if (key !== groupsKey) {
      const focused = list.contains(document.activeElement) ? document.activeElement : null;
      const focusId = focused?.dataset.workspaceProduct;
      const focusGroup = focused?.closest('details')?.dataset.organization;
      groupsKey = key;
      selection = null;
      const fragment = document.createDocumentFragment();
      for (const [id, group] of groups) {
        const details = document.createElement('details');
        details.dataset.organization = id;
        details.open = groupOpen.get(id) ?? true;
        const summary = document.createElement('summary');
        summary.textContent = group.name;
        details.append(summary);
        for (const project of group.projects) {
          const button = document.createElement('button');
          button.type = 'button';
          button.dataset.workspaceProduct = String(project.id);
          button.textContent = project.name;
          button.title = project.name;
          details.append(button);
        }
        details.addEventListener('toggle', () => groupOpen.set(id, details.open));
        fragment.append(details);
      }
      if (!groups.length) {
        const empty = document.createElement('p');
        empty.textContent = '当前产品集没有产品';
        fragment.append(empty);
      }
      list.replaceChildren(fragment);
      const nextFocus = focusId
        ? [...list.querySelectorAll('[data-workspace-product]')].find(button => button.dataset.workspaceProduct === focusId)
        : [...list.querySelectorAll('details')].find(group => group.dataset.organization === focusGroup)?.querySelector('summary');
      nextFocus?.focus({ preventScroll: true });
    }
    if (selection !== currentId) {
      selection = currentId;
      for (const button of list.querySelectorAll('[data-workspace-product]')) {
        const selected = button.dataset.workspaceProduct === currentId;
        if (selected) {
          button.setAttribute('aria-current', 'true');
          button.closest('details').open = true;
        } else {
          button.removeAttribute('aria-current');
        }
      }
    }
  }

  return {
    closeDetails,
    openDetails,
    isDetailOpen: kind => opened?.kind === kind,
    render(page, currentId, referencedProject, nextScopeKey) {
      if (opened && (opened.kind !== page || scopeKey !== nextScopeKey)) closeDetails(false);
      scopeKey = nextScopeKey;
      const active = isProductWorkspacePage(page);
      root.classList.toggle('product-workspace-active', active);
      catalog.hidden = stages.hidden = !active;
      if (!active) { closeCatalog(); return; }
      const projects = getProjects();
      const visible = referencedProject && !projects.some(p => String(p.id) === String(referencedProject.id))
        ? [...projects, referencedProject] : projects;
      const project = visible.find(item => String(item.id) === currentId);
      toggle.textContent = project?.name || '选择产品';
      renderList(visible, currentId);
      const stage = productStage(page);
      stageSelect.value = stage;
      for (const button of stageButtons) {
        if (button.dataset.page === stage) button.setAttribute('aria-current', 'page');
        else button.removeAttribute('aria-current');
      }
    }
  };
}
