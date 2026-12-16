const SWIPE_DISTANCE = 64;
const DRAG_SLOP = 6;
const WHEEL_IDLE_MS = 140;
const horizontal = (x, y) => Math.abs(x) > Math.abs(y) * 1.4;

export function installChatSessionSwipe(list, toggle) {
  const sessionRow = target => target.closest('.chat-session-row');
  let pointer;
  let wheel;
  let wheelEnd;
  let suppressClickUntil = 0;

  function preview(gesture, distance) {
    const { row } = gesture;
    gesture.distance = Math.min(Math.max(0, distance), row.clientWidth);
    row.classList.add('is-swiping');
    row.classList.toggle('is-swipe-ready', gesture.distance >= SWIPE_DISTANCE);
    row.style.setProperty('--chat-swipe-offset', `${gesture.distance}px`);
  }

  function settle(gesture, commit) {
    const { row, distance } = gesture;
    if (commit && row.isConnected && distance >= SWIPE_DISTANCE) {
      toggle(row.querySelector('[data-chat-session-id]').dataset.chatSessionId);
    }
    row.classList.remove('is-swiping', 'is-swipe-ready');
    row.style.removeProperty('--chat-swipe-offset');
  }

  function finishWheel(commit) {
    clearTimeout(wheelEnd);
    const gesture = wheel;
    wheel = null;
    if (gesture) settle(gesture, commit);
  }

  list.addEventListener('pointerdown', event => {
    suppressClickUntil = 0;
    const row = sessionRow(event.target);
    if (!row || !event.isPrimary || event.button !== 0) return;
    finishWheel(false);
    pointer = { row, id: event.pointerId, x: event.clientX, y: event.clientY, distance: 0, dragging: false };
  });

  list.addEventListener('pointermove', event => {
    if (pointer?.id !== event.pointerId) return;
    const x = pointer.x - event.clientX, y = event.clientY - pointer.y;
    if (!pointer.dragging) {
      if (Math.max(Math.abs(x), Math.abs(y)) < DRAG_SLOP) return;
      if (x <= 0 || !horizontal(x, y)) { pointer = null; return; }
      pointer.dragging = true;
      list.setPointerCapture(event.pointerId);
    }
    preview(pointer, x);
  });

  function finishPointer(event, commit) {
    if (pointer?.id !== event.pointerId) return;
    const gesture = pointer;
    pointer = null;
    if (!gesture.dragging) return;
    if (commit) {
      preview(gesture, gesture.x - event.clientX);
      suppressClickUntil = performance.now() + 350;
    }
    settle(gesture, commit);
  }

  list.ownerDocument.addEventListener('pointerup', event => finishPointer(event, true));
  list.addEventListener('pointercancel', event => finishPointer(event, false));
  list.addEventListener('lostpointercapture', event => {
    if (event.target === list) finishPointer(event, false);
  });

  list.addEventListener('click', event => {
    if (!event.detail || performance.now() > suppressClickUntil) return;
    suppressClickUntil = 0;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, { capture: true });

  // Electron's DOM wheel stream has no release event. Settle after the horizontal burst.
  list.addEventListener('wheel', event => {
    if (event.ctrlKey || pointer?.dragging || !horizontal(event.deltaX, event.deltaY)) return;
    if (!wheel) {
      const row = sessionRow(event.target);
      if (!row || event.deltaX <= 0) return;
      wheel = { row, distance: 0 };
    }
    event.preventDefault();
    const units = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
    preview(wheel, wheel.distance + event.deltaX * units);
    clearTimeout(wheelEnd);
    wheelEnd = setTimeout(() => finishWheel(true), WHEEL_IDLE_MS);
  }, { passive: false });

  function cancel() {
    if (pointer) settle(pointer, false);
    pointer = null;
    finishWheel(false);
  }
  list.ownerDocument.defaultView.addEventListener('blur', cancel);
  return cancel;
}
