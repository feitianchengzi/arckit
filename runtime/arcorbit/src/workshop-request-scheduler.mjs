// One queue per API origin. A concurrency cap alone does not bound request rate.
export function createWorkshopRequestScheduler({ minIntervalMs = 200, maxConcurrent = 2, clock = Date.now, setTimer = setTimeout } = {}) {
  const origins = new Map();
  function state(origin) {
    if (!origins.has(origin)) origins.set(origin, { queue: [], active: 0, nextStart: 0, timer: null, recovery: false, epoch: 0 });
    return origins.get(origin);
  }
  function pump(s) {
    if (s.timer || !s.queue.length || s.active >= (s.recovery ? 1 : maxConcurrent)) return;
    const delay = s.nextStart - clock();
    if (delay > 0) {
      s.timer = setTimer(() => { s.timer = null; pump(s); }, delay);
      return;
    }
    const item = s.queue.shift();
    const epoch = s.epoch;
    s.active++;
    s.nextStart = clock() + minIntervalMs;
    Promise.resolve().then(item.operation).then(value => {
      if (s.epoch === epoch) s.recovery = false;
      item.resolve(value);
    }, item.reject).finally(() => { s.active--; pump(s); });
    pump(s);
  }
  return {
    run(origin, operation) {
      const s = state(origin);
      return new Promise((resolve, reject) => { s.queue.push({ operation, resolve, reject }); pump(s); });
    },
    rateLimited(origin, error) {
      const s = state(origin);
      s.recovery = true;
      s.epoch++;
      // Pending work has not been sent. Let its owner schedule recovery; never
      // silently replay a mutation after a server rejection.
      for (const item of s.queue.splice(0)) item.reject(error);
    }
  };
}
