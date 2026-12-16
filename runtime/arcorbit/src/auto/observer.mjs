import { watch } from 'node:fs';
// Notifications are hints. Polling and a final read cover missed/renamed files.
export function observeAuto({ read, publish, paths = [], intervalMs = 1500 }) {
  let closed = false, pending = Promise.resolve(), last = '', timer;
  const watchers = [];
  const refresh = () => {
    pending = pending.catch(() => {}).then(async () => {
      if (closed) return null;
      const value = await read();
      const signature = JSON.stringify(value);
      if (signature !== last) { last = signature; await publish(value); }
      return value;
    });
    return pending;
  };
  for (const file of paths) {
    try { const w = watch(file, { persistent: false }, () => {
      clearTimeout(timer); timer = setTimeout(() => void refresh().catch(() => {}), 100);
    }); w.on('error', () => {}); watchers.push(w); } catch { /* polling covers absent directories */ }
  }
  const poll = setInterval(() => void refresh().catch(() => {}), intervalMs); poll.unref?.();
  return { refresh, async close() { clearInterval(poll); clearTimeout(timer); watchers.forEach(w => w.close()); await pending.catch(() => {}); closed = true; } };
}
