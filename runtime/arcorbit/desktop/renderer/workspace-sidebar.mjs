// Keep one set of controls and event handlers when changing the main surface.
export function createWorkspaceSidebar(document) {
  const catalog = document.querySelector('.product-catalog-body');
  const chat = document.getElementById('chatSessionsPanel');
  const home = catalog.parentElement;
  const tools = chat.querySelector('.chat-sessions-tools');
  const list = document.getElementById('chatSessionList');
  const split = document.createElement('div');
  split.className = 'workspace-split';
  split.tabIndex = 0;
  split.setAttribute('role', 'separator');
  split.setAttribute('aria-label', '调整产品与对话列表高度');
  split.setAttribute('aria-orientation', 'horizontal');
  split.setAttribute('aria-valuemin', '20');
  split.setAttribute('aria-valuemax', '80');
  const storageKey = 'arcorbit.workspace.productHeightPercent';
  let ratio = 45;
  function adjust(value, persist = true) {
    ratio = Math.max(20, Math.min(80, Math.round(value)));
    catalog.style.setProperty('--catalog-height', ratio + '%');
    split.setAttribute('aria-valuenow', String(ratio));
    if (persist) try { localStorage.setItem(storageKey, String(ratio)); } catch {}
  }
  try { ratio = Number(localStorage.getItem(storageKey)) || ratio; } catch {}
  adjust(ratio, false);
  split.addEventListener('pointerdown', event => {
    if (event.button === 0) split.setPointerCapture(event.pointerId);
  });
  split.addEventListener('pointermove', event => {
    if (!split.hasPointerCapture(event.pointerId)) return;
    const box = catalog.getBoundingClientRect();
    if (box.height) adjust((event.clientY - box.top) * 100 / box.height, false);
  });
  split.addEventListener('lostpointercapture', () => adjust(ratio));
  split.addEventListener('keydown', event => {
    const next = { ArrowUp: ratio - 5, ArrowDown: ratio + 5, Home: 20, End: 80 }[event.key];
    if (typeof next !== 'number') return;
    event.preventDefault();
    adjust(next);
  });
  const top = document.createElement('div');
  top.className = 'workspace-products';
  top.append(...catalog.children);
  catalog.append(top, split, tools, list);
  return inChat => {
    const target = inChat ? chat : home;
    if (catalog.parentElement !== target) target.append(catalog);
  };
}
