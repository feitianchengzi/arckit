const SWIPE_DISTANCE = 64;
const WHEEL_IDLE_MS = 180;
const horizontal = (x, y) => x > Math.abs(y) * 1.4;

export function installChatSessionSwipe(list, toggle) {
  const sessionId = target => target.closest('[data-chat-session-id]')?.dataset.chatSessionId;
  let pointer;
  let suppressClickUntil = 0;
  let wheel;

  list.addEventListener('pointerdown', event => {
    suppressClickUntil = 0;
    const id = sessionId(event.target);
    pointer = id && event.isPrimary && event.button === 0
      ? { id, pointerId: event.pointerId, x: event.clientX, y: event.clientY }
      : null;
  });
  list.addEventListener('pointercancel', () => { pointer = null; });
  list.addEventListener('pointerup', event => {
    if (!pointer || pointer.pointerId !== event.pointerId) return;
    const { id, x, y } = pointer;
    pointer = null;
    const distance = x - event.clientX;
    if (distance < SWIPE_DISTANCE || !horizontal(distance, event.clientY - y)) return;
    suppressClickUntil = performance.now() + 350;
    toggle(id);
  });
  list.addEventListener('click', event => {
    if (!event.detail || performance.now() > suppressClickUntil) return;
    suppressClickUntil = 0;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, { capture: true });

  // A trackpad reports positive deltaX when content moves to the left.
  list.addEventListener('wheel', event => {
    if (event.ctrlKey || !horizontal(event.deltaX, event.deltaY)) return;
    const time = performance.now();
    if (!wheel || time - wheel.time > WHEEL_IDLE_MS) {
      const id = sessionId(event.target);
      if (!id) return;
      wheel = { id, time, distance: 0, committed: false };
    }
    wheel.time = time;
    event.preventDefault();
    if (wheel.committed) return;
    const units = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
    wheel.distance += event.deltaX * units;
    if (wheel.distance < SWIPE_DISTANCE) return;
    wheel.committed = true;
    toggle(wheel.id);
  }, { passive: false });
}
