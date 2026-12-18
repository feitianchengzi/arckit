import { installSidebarResize, sidebarLimits } from './chat-resize.mjs';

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
  return Boolean(productStage(page)) || page === 'product-detail';
}

// One preview per product scope. Revisiting a pin leaves the preview intact.
export function createProductPageTabs() {
  const pinned = new Set();
  let preview = '';
  function list() {
    return [...pinned, ...(preview ? [preview] : [])];
  }
  return {
    list,
    isPinned: id => pinned.has(id),
    open(id) {
      if (!pinned.has(id)) preview = id;
    },
    togglePin(id) {
      if (pinned.delete(id)) preview = id;
      else if (preview === id) {
        pinned.add(id);
        preview = '';
      }
    },
    close(id) {
      if (preview === id) preview = '';
      else pinned.delete(id);
    },
    fallback: () => preview || [...pinned].at(-1)
  };
}

const nameOrder = new Intl.Collator('zh-Hans-CN-u-co-pinyin', { sensitivity: 'base' });

export function groupProjects(projects, organizations) {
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
  for (const group of groups.values()) {
    group.projects.sort((a, b) => nameOrder.compare(a.name, b.name) || String(a.id).localeCompare(String(b.id)));
  }
  return [...groups].sort(([aId, a], [bId, b]) => nameOrder.compare(a.name, b.name) || aId.localeCompare(bId));
}

export function createProductWorkspace({ root, getProjects, getOrganizations, onDetail, selectProject, getLocalIdeas, openLocalIdea, deleteLocalIdea, newIdea }) {
  const catalog = root.querySelector('#productWorkspaceCatalog');
  const list = root.querySelector('#productWorkspaceProjects');
  const stages = root.querySelector('#productWorkspaceStages');
  const drawer = root.querySelector('#productWorkspaceDetail');
  const drawerBody = root.querySelector('#productWorkspaceDetailBody');
  const drawerTitle = root.querySelector('#productWorkspaceDetailTitle');
  const drawerClose = root.querySelector('#productWorkspaceDetailClose');
  const drawerResize = root.querySelector('#productDetailResize');
  const narrow = matchMedia('(max-width: 760px)');
  const stageButtons = [...stages.querySelectorAll('[data-page]')];
  let groupsKey, selection, scopeKey, opened, active;
  const groupOpen = new Map();
  const detailScroll = new WeakMap();
  const panels = {
    left: {
      element: catalog, media: narrow, toggle: root.querySelector('#productCatalogToggle'),
      close: root.querySelector('#productCatalogClose'), resize: root.querySelector('#productCatalogResize')
    },
    right: {
      element: stages, media: matchMedia('(max-width: 1100px)'), toggle: root.querySelector('#productStagesToggle'),
      close: root.querySelector('#productStagesClose'), resize: root.querySelector('#productStagesResize')
    }
  };
  const expanded = panel => panel.media.matches ? panel.overlay : panel.desktop;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const rail = 34;
  const mainMinimum = 360;
  const detailMainMinimum = 280;
  const detailLimits = { initial: 540, min: 360, max: 720 };
  const detailWidthKey = 'arcorbit.product.detailWidth';
  let detailWidth = detailLimits.initial;
  try { detailWidth = Number(localStorage.getItem(detailWidthKey)) || detailWidth; } catch {}
  let detailMax = detailLimits.max;
  let effectiveDetailWidth = detailWidth;

  installSidebarResize(drawerResize, {
    side: 'right',
    size: () => effectiveDetailWidth,
    limits: () => ({ min: detailLimits.min, max: detailMax }),
    resize: value => {
      detailWidth = clamp(value, detailLimits.min, detailMax);
      updatePanels();
    },
    commit: () => { try { localStorage.setItem(detailWidthKey, String(detailWidth)); } catch {} }
  });

  function updatePanels() {
    if (!active) return;
    const { left, right } = panels;
    const available = root.clientWidth - mainMinimum;
    const leftInGrid = expanded(left) && !left.media.matches;
    const rightInGrid = expanded(right) && !right.media.matches;
    const leftLimits = sidebarLimits.left;
    const rightLimits = sidebarLimits.right;
    left.effective = clamp(left.width, leftLimits.min, leftLimits.max);
    right.effective = clamp(right.width, rightLimits.min, Math.min(rightLimits.max,
      right.media.matches ? root.clientWidth - rail : available - (leftInGrid ? leftLimits.min : rail)));
    if (leftInGrid) left.effective = Math.min(left.effective, Math.max(leftLimits.min, available - (rightInGrid ? right.effective : rail)));
    root.style.setProperty('--product-left-width', `${left.effective}px`);
    root.style.setProperty('--product-right-width', `${right.effective}px`);
    const leftColumn = leftInGrid ? left.effective : rail;
    const stagesColumn = rightInGrid ? right.effective : rail;
    detailMax = Math.min(detailLimits.max, root.clientWidth - leftColumn - detailMainMinimum);
    effectiveDetailWidth = clamp(detailWidth, detailLimits.min, detailMax);
    const fullDetail = Boolean(opened && (narrow.matches || detailMax < detailLimits.min));
    const rightColumn = opened ? (fullDetail ? 0 : effectiveDetailWidth) : stagesColumn;
    root.style.setProperty('--product-left-column', `${leftColumn}px`);
    root.style.setProperty('--product-right-column', `${rightColumn}px`);
    drawer.classList.toggle('is-full-width', fullDetail);
    const focus = document.activeElement;
    if (fullDetail && (focus === drawerResize || focus === left.toggle || catalog.contains(focus) || opened.view.contains(focus))) {
      drawerClose.focus({ preventScroll: true });
    }
    drawerResize.hidden = !opened || fullDetail;
    if (!drawerResize.hidden) {
      drawerResize.setAttribute('aria-valuenow', String(effectiveDetailWidth));
      drawerResize.setAttribute('aria-valuemin', String(detailLimits.min));
      drawerResize.setAttribute('aria-valuemax', String(detailMax));
    }
    catalog.inert = left.toggle.inert = fullDetail;
    if (opened) opened.view.inert = fullDetail;
    for (const [side, panel] of Object.entries(panels)) {
      const open = expanded(panel);
      const covered = side === 'right' && Boolean(opened);
      panel.element.hidden = !open || covered;
      panel.toggle.hidden = open || covered;
      panel.toggle.setAttribute('aria-expanded', String(open));
      panel.element.classList.toggle('is-overlay', panel.media.matches && open && !covered);
      const { min } = sidebarLimits[side];
      panel.resize.setAttribute('aria-valuenow', String(panel.effective));
      panel.resize.setAttribute('aria-valuemin', String(min));
      panel.resize.setAttribute('aria-valuemax', String(resizeMax(side)));
    }
    right.resize.hidden = narrow.matches || Boolean(opened) || !expanded(right);
  }

  function resizeMax(side) {
    const { left, right } = panels;
    const other = side === 'left' ? right : left;
    const otherWidth = expanded(other) && !other.media.matches ? other.effective : rail;
    const { min, max } = sidebarLimits[side];
    const available = panels[side].media.matches ? root.clientWidth - rail : root.clientWidth - mainMinimum - otherWidth;
    return clamp(available, min, max);
  }

  function setPanel(side, open, focus = false) {
    const panel = panels[side];
    if (panel.media.matches) panel.overlay = open;
    else panel.desktop = open;
    if (open && narrow.matches) panels[side === 'left' ? 'right' : 'left'].overlay = false;
    updatePanels();
    if (focus) (open ? panel.close : panel.toggle).focus({ preventScroll: true });
  }

  function closeOverlay(side, focus = false) {
    const panel = panels[side];
    if (panel.media.matches && panel.overlay) setPanel(side, false, focus);
  }

  for (const [side, panel] of Object.entries(panels)) {
    const { initial, min } = sidebarLimits[side];
    const key = `arcorbit.product.${side}SidebarWidth`;
    panel.width = initial;
    try { panel.width = Number(localStorage.getItem(key)) || initial; } catch {}
    panel.desktop = true;
    panel.overlay = false;
    panel.toggle.addEventListener('click', () => setPanel(side, true, true));
    panel.close.addEventListener('click', () => setPanel(side, false, true));
    panel.element.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || opened || !panel.media.matches) return;
      event.preventDefault();
      setPanel(side, false, true);
    });
    panel.media.addEventListener('change', () => {
      panel.overlay = false;
      updatePanels();
    });
    installSidebarResize(panel.resize, {
      side, size: () => panel.effective, limits: () => ({ min, max: resizeMax(side) }),
      resize: value => { panel.width = clamp(value, min, resizeMax(side)); updatePanels(); },
      commit: () => { try { localStorage.setItem(key, String(panel.width)); } catch {} }
    });
  }
  new ResizeObserver(updatePanels).observe(root);

  let suspendedDetail;
  function suspendDetail() {
    if (!opened) return;
    suspendedDetail = [opened.kind, drawerTitle.textContent, opened.focus];
    closeDetails(false, true);
    setPanel('right', true);
  }
  function restoreDetail() {
    if (suspendedDetail) openDetails(...suspendedDetail);
  }
  function closeDetails(restoreFocus = true, suspend = false) {
    if (!suspend) suspendedDetail = null;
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
    updatePanels();
    if (restoreFocus) {
      const candidate = focus?.();
      const stage = stageButtons.find(button => button.dataset.page === kind);
      const target = candidate?.isConnected && candidate.getClientRects().length ? candidate
        : stages.hidden ? panels.right.toggle : stage;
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
    onDetail?.();
    closeOverlay('left');
    updatePanels();
    for (const [node, scrollTop] of detailScroll.get(source) || []) {
      if (source.contains(node)) node.scrollTop = scrollTop;
    }
    drawerClose.focus({ preventScroll: true });
  }

  drawerClose.addEventListener('click', () => closeDetails());
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !opened || event.defaultPrevented || document.querySelector('dialog[open]')) return;
    event.preventDefault();
    closeDetails();
  });

  stages.addEventListener('click', event => {
    if (event.target.closest('[data-page]')) closeOverlay('right', true);
  });
  list.addEventListener('click', event => {
    const button = event.target.closest('[data-new-product-idea], [data-workspace-product], [data-workspace-idea]');
    if (!button) return;
    closeOverlay('left', true);
    if (button.hasAttribute('data-new-product-idea')) {
      const organizationId = button.dataset.newProductIdea;
      const organization = getOrganizations().find(item => String(item.id) === organizationId);
      newIdea(organizationId, organization?.name);
    } else if (button.dataset.workspaceIdea) openLocalIdea(button.dataset.workspaceIdea);
    else selectProject(button.dataset.workspaceProduct);
  });

  function newIdeaButton(organizationId, organizationName) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.newProductIdea = organizationId === 'personal' ? '' : organizationId;
    button.textContent = organizationName ? '＋' : '＋ 新建 Idea';
    if (organizationName) {
      button.className = 'chat-project-add';
      const label = `在${organizationName}新建 Idea`;
      button.setAttribute('aria-label', label);
      button.title = label;
    }
    return button;
  }

  function ideaRow(idea, openButton) {
    const row = document.createElement('div');
    row.className = 'product-idea-row';
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.textContent = '⋯';
    trigger.dataset.ideaMenu = idea.id;
    trigger.setAttribute('aria-label', `“${idea.name}”的操作`);
    trigger.title = 'Idea 操作';
    const menu = document.createElement('div');
    menu.className = 'product-idea-menu';
    menu.setAttribute('popover', 'auto');
    trigger.popoverTargetElement = menu;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '删除草稿';
    remove.autofocus = true;
    remove.dataset.deleteIdea = idea.id;
    menu.append(remove);
    menu.addEventListener('beforetoggle', event => {
      if (event.newState !== 'open') return;
      const { right, top, bottom } = trigger.getBoundingClientRect();
      menu.style.left = `${Math.max(8, right - 144)}px`;
      menu.style.top = `${bottom + 52 <= innerHeight ? bottom + 4 : top - 48}px`;
    });
    remove.addEventListener('click', () => {
      menu.hidePopover();
      trigger.focus({ preventScroll: true });
      void deleteLocalIdea(idea.id);
    });
    row.append(openButton, trigger, menu);
    return row;
  }

  function renderList(projects, currentId, ideas, ideaId) {
    const groups = groupProjects(projects, getOrganizations());
    if (ideas.length) groups.push(['local-ideas', { name: '本机 Idea', ideas }]);
    const key = JSON.stringify(groups.map(([id, group]) => [id, group.name, (group.projects || group.ideas).map(p => [p.id, p.name, p.can_delete_draft])]));
    if (key !== groupsKey) {
      const focused = list.contains(document.activeElement) ? document.activeElement : null;
      const focusMenu = focused?.dataset.ideaMenu || focused?.dataset.deleteIdea;
      const focusId = focused?.dataset.workspaceProduct || focused?.dataset.workspaceIdea || focusMenu;
      const focusGroup = focused?.closest('details')?.dataset.organization;
      const focusCreate = focused?.dataset.newProductIdea;
      groupsKey = key;
      selection = null;
      const fragment = document.createDocumentFragment();
      const all = document.createElement('button');
      all.type = 'button';
      all.dataset.workspaceProduct = 'all';
      all.textContent = '全部';
      fragment.append(all);
      for (const [id, group] of groups) {
        const wrapper = document.createElement('section');
        wrapper.className = 'product-workspace-group';
        const details = document.createElement('details');
        details.dataset.organization = id;
        details.open = groupOpen.get(id) ?? true;
        const summary = document.createElement('summary');
        summary.textContent = group.name;
        details.append(summary);
        for (const project of group.projects || group.ideas) {
          const button = document.createElement('button');
          button.type = 'button';
          button.dataset[group.ideas ? 'workspaceIdea' : 'workspaceProduct'] = String(project.id);
          if (group.ideas) button.textContent = project.name;
          else {
            const name = document.createElement('span');
            name.textContent = project.name;
            const badges = document.createElement('span');
            badges.className = 'product-status-counts';
            button.append(name, badges);
          }
          button.title = project.name;
          details.append(project.can_delete_draft && group.ideas ? ideaRow(project, button) : button);
        }
        details.addEventListener('toggle', () => groupOpen.set(id, details.open));
        wrapper.append(details);
        if (group.projects) wrapper.append(newIdeaButton(id, group.name));
        fragment.append(wrapper);
      }
      if (!projects.length) {
        const empty = document.createElement('p');
        empty.textContent = '当前账户没有可见项目';
        fragment.append(empty, newIdeaButton(''));
      }
      list.replaceChildren(fragment);
      const nextMenu = focusMenu && [...list.querySelectorAll('[data-idea-menu]')].find(button => button.dataset.ideaMenu === focusMenu);
      const nextFocus = nextMenu || (focusId
        ? [...list.querySelectorAll('[data-workspace-product], [data-workspace-idea]')]
          .find(button => (button.dataset.workspaceProduct || button.dataset.workspaceIdea) === focusId)
        : focusCreate !== undefined
          ? [...list.querySelectorAll('[data-new-product-idea]')].find(button => button.dataset.newProductIdea === focusCreate)
          : [...list.querySelectorAll('details')].find(group => group.dataset.organization === focusGroup)?.querySelector('summary'));
      const fallback = focusMenu && list.querySelector('[data-workspace-idea], [data-new-product-idea]');
      (nextFocus || fallback)?.focus({ preventScroll: true });
    }
    const selectionKey = JSON.stringify([currentId, ideaId]);
    if (selection !== selectionKey) {
      selection = selectionKey;
      for (const button of list.querySelectorAll('[data-workspace-product], [data-workspace-idea]')) {
        const selected = ideaId ? button.dataset.workspaceIdea === ideaId : button.dataset.workspaceProduct === currentId;
        if (selected) {
          button.setAttribute('aria-current', 'true');
          const group = button.closest('details');
          if (group) group.open = true;
        } else {
          button.removeAttribute('aria-current');
        }
      }
    }
  }

  function renderCounts(counts) {
    for (const button of list.querySelectorAll('[data-workspace-product]')) {
      const count = counts.get(button.dataset.workspaceProduct);
      const badges = button.querySelector('.product-status-counts');
      if (!badges) continue;
      const signature = JSON.stringify(count || null);
      if (badges.dataset.signature === signature) continue;
      badges.dataset.signature = signature;
      badges.replaceChildren();
      for (const [key, label, icon] of [['waiting', '待处理', '!'], ['running', '运行中', '●'], ['completed', '已完成', '✓']]) {
        if (!count?.[key]) continue;
        const value = document.createElement('span');
        value.dataset.state = key;
        value.textContent = icon + ' ' + count[key];
        value.title = label + ' ' + count[key];
        value.setAttribute('aria-label', value.title);
        badges.append(value);
      }
    }
  }

  return {
    renderCounts, suspendDetail, restoreDetail, closeTools: () => closeOverlay("right"), showTools: () => setPanel("right", true),
    closeDetails,
    openDetails,
    isDetailOpen: kind => opened?.kind === kind,
    render(page, currentId, referencedProject, nextScopeKey) {
      if (suspendedDetail && (suspendedDetail[0] !== page || scopeKey !== nextScopeKey)) suspendedDetail = null;
      if (opened && (opened.kind !== page || scopeKey !== nextScopeKey)) closeDetails(false);
      scopeKey = nextScopeKey;
      active = isProductWorkspacePage(page);
      root.classList.toggle('product-workspace-active', active);
      if (page === 'chat') renderList(getProjects(), currentId, getLocalIdeas().ideas, '');
      if (!active) {
        for (const panel of Object.values(panels)) {
          panel.overlay = false;
          panel.element.hidden = panel.toggle.hidden = panel.resize.hidden = true;
        }
        return;
      }
      panels.left.resize.hidden = false;
      updatePanels();
      const projects = getProjects();
      const visible = referencedProject && !projects.some(p => String(p.id) === String(referencedProject.id))
        ? [...projects, referencedProject] : projects;
      const { ideas, selectedIdea } = getLocalIdeas();
      renderList(visible, currentId, ideas, selectedIdea);
      const stage = productStage(page);
      for (const button of stageButtons) {
        if (button.dataset.page === stage) button.setAttribute('aria-current', 'page');
        else button.removeAttribute('aria-current');
      }
    }
  };
}
