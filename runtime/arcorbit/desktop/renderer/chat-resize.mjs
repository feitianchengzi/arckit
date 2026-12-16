export const sidebarLimits = {
  left: { initial: 240, min: 220, max: 560 },
  right: { initial: 320, min: 240, max: 480 }
};

export function installSidebarResize(handle, { side, size, limits, resize, commit }) {
  const direction = side === 'left' ? 1 : -1;
  let drag;
  handle.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    event.preventDefault();
    drag = { id: event.pointerId, origin: event.clientX, size: size() };
    handle.setPointerCapture(event.pointerId);
    handle.classList.add('is-resizing');
  });
  handle.addEventListener('pointermove', event => {
    if (drag?.id === event.pointerId) resize(drag.size + direction * (event.clientX - drag.origin));
  });
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    handle.addEventListener(name, event => {
      if (drag?.id !== event.pointerId) return;
      drag = null;
      handle.classList.remove('is-resizing');
      commit();
    });
  }
  handle.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const { min, max } = limits();
    const delta = event.key === 'ArrowRight' ? 20 : -20;
    resize(event.key === 'Home' ? min : event.key === 'End' ? max : size() + direction * delta);
    commit();
  });
}

// Local layout preferences never alter session state or interrupt a running turn.
export function installChatResize(doc) {
  const view = doc.getElementById('chatView');
  const win = doc.defaultView;
  const workspace = view.querySelector('.chat-workspace');
  const main = view.querySelector('.chat-main');
  const input = doc.getElementById('chatInput');
  const sidebar = view.querySelector('.chat-sidebar');
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const left = sidebarLimits.left, right = sidebarLimits.right;
  let width = left.initial, height = 90;
  try {
    width = Number(win.localStorage.getItem('arcorbit.chat.sidebarWidth')) || width;
    height = Number(win.localStorage.getItem('arcorbit.chat.inputHeight')) || height;
  } catch { /* Layout remains usable when storage is unavailable. */ }
  const widthMax = () => Math.max(left.min, Math.min(left.max, workspace.clientWidth - 360 - (win.innerWidth > 1100 ? right.initial : 0)));
  const heightMax = () => Math.max(66, Math.min(420, main.clientHeight * 0.5));
  function apply() {
    if (!workspace.clientWidth) return;
    const w = clamp(width, left.min, widthMax()), h = clamp(height, 66, heightMax());
    view.style.setProperty('--chat-sidebar-width', `${w}px`);
    input.style.height = `${h}px`;
    for (const [id, value, min, max] of [['chatSidebarResize', w, left.min, widthMax()], ['chatComposerResize', h, 66, heightMax()]]) {
      const handle = doc.getElementById(id);
      handle.setAttribute('aria-valuenow', String(Math.round(value)));
      handle.setAttribute('aria-valuemin', String(min));
      handle.setAttribute('aria-valuemax', String(Math.round(max)));
    }
  }
  function persist() {
    try {
      win.localStorage.setItem('arcorbit.chat.sidebarWidth', String(width));
      win.localStorage.setItem('arcorbit.chat.inputHeight', String(height));
    } catch { /* Optional preference persistence. */ }
  }
  installSidebarResize(doc.getElementById('chatSidebarResize'), {
    side: 'left', size: () => sidebar.getBoundingClientRect().width,
    limits: () => ({ min: left.min, max: widthMax() }),
    resize: value => { width = clamp(value, left.min, widthMax()); apply(); },
    commit: persist
  });
  {
    const handle = doc.getElementById('chatComposerResize');
    let drag = null;
    handle.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      event.preventDefault();
      drag = { id: event.pointerId, origin: event.clientY, size: input.getBoundingClientRect().height };
      handle.setPointerCapture(event.pointerId);
      handle.classList.add('is-resizing');
    });
    handle.addEventListener('pointermove', event => {
      if (!drag || event.pointerId !== drag.id) return;
      height = clamp(drag.size + drag.origin - event.clientY, 66, heightMax());
      apply();
    });
    const finish = () => { drag = null; handle.classList.remove('is-resizing'); persist(); };
    handle.addEventListener('pointerup', finish);
    handle.addEventListener('pointercancel', finish);
    handle.addEventListener('lostpointercapture', finish);
    handle.addEventListener('keydown', event => {
      if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const current = input.getBoundingClientRect().height;
      height = event.key === 'Home' ? 66 : event.key === 'End' ? heightMax() : clamp(current + (event.key === 'ArrowUp' ? 20 : -20), 66, heightMax());
      apply(); persist();
    });
  }
  new win.ResizeObserver(apply).observe(workspace);
  apply();
}
