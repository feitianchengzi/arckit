import { performance } from 'node:perf_hooks';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { createDesktopStore } from '../src/desktop/desktop-store.mjs';
import { createWorkSyncCoordinator } from '../src/work-sync-coordinator.mjs';
import { createPlatformCoordinator } from '../src/platform-coordinator.mjs';
import { createAutomationCoordinator } from '../src/automation-coordinator.mjs';

// Same durable fixture and business results on both paths. The compatibility
// path reproduces copy-before-selection; the view path selects before copying.
export async function runStateBoundaryBenchmark({ samples = 12 } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'arcorbit-state-boundaries-'));
  const db = createDesktopStore({ dataDir: root, runsDir: join(root, 'runs'), storePath: join(root, 'store.json') });
  const bodyBytes = 192 * 1024;
  try {
    await db.updateControlStore(store => {
      store.projects = [{ id: 'local', name: 'Local', path: root }];
      store.automation.enabled = false;
      store.automation.project_bindings = { '1': 'local' };
      store.platform.worksets[0].project_ids = ['1'];
      store.platform.task_sync.user = { id: 'user' };
      store.platform.task_sync.project_catalog = [{ id: '1' }, { id: '2' }];
      store.platform.task_sync.projects = Object.fromEntries(['1', '2'].map(id => [id, {
        project: { id }, trusted: true, tags: [], tasks: Array.from({ length: id === '1' ? 2 : 128 }, (_, index) => ({
          id: `${id}-${index}`, project_id: id, state: 'accepted', executor_id: 'user',
          content: id === '1' ? `Visible task ${index}` : `${index}:` + 'x'.repeat(bodyBytes)
        }))
      }]));
    });
    const manager = {
      captureDesktopStateView: db.captureStateView, readDesktopStore: db.readControlStore,
      onEvent: () => () => {}, listProjects: async () => (await db.captureStateView()).state.projects,
      listRuns: async () => [], listProjectsFromStateView: view => view.state.projects,
      listRunSummariesFromStateView: () => []
    };
    const legacyManager = { ...manager, captureDesktopStateView: undefined };
    const sync = createWorkSyncCoordinator({ runManager: manager, taskSource: {}, platformSource: {} });
    const options = { workSync: sync, automationCoordinator: {}, platformSource: {}, now: () => 'benchmark' };
    const projected = createPlatformCoordinator({ ...options, runManager: manager });
    const compatible = createPlatformCoordinator({ ...options, runManager: legacyManager });
    const automation = createAutomationCoordinator({ runManager: manager, workSync: sync });
    const legacyAutomation = createAutomationCoordinator({ runManager: legacyManager, workSync: sync });
    const selectedTask = snapshot => snapshot.tasks.find(task => task.id === '1-0');
    const query = { query_key: 'benchmark', state: 'accepted', limit: 1 };
    try {
      const cases = [
        ['project_task', () => sync.getSnapshot().then(selectedTask), () => sync.querySnapshot(selectedTask)],
        ['work_page', () => compatible.queryWork(query), () => projected.queryWork(query)],
        ['idle_automation', () => legacyAutomation.maybeStartNext(), () => automation.maybeStartNext()]
      ];
      const results = {};
      for (const [name, before, after] of cases) {
        assert.deepEqual(await after(), await before(), `${name} changed business output`);
        const timings = [[], []];
        for (let index = 0; index < samples; index++) {
          // Alternate order to reduce warm-up/GC order bias.
          for (const which of index % 2 ? [1, 0] : [0, 1]) {
            globalThis.gc?.();
            const start = performance.now();
            await [before, after][which]();
            timings[which].push(performance.now() - start);
          }
        }
        results[name] = { compatibility_ms: summary(timings[0]), projected_ms: summary(timings[1]), output_equal: true };
      }
      return { schema_version: 'arcorbit-state-boundary-benchmark/v1', generated_at: new Date().toISOString(),
        node: process.version, arch: process.arch, samples, unrelated_tasks: 128, unrelated_body_bytes: 128 * bodyBytes,
        interpretation: 'Synthetic in-process comparison; excludes network, renderer, disk writes and installed-app end-to-end stalls.', results };
    } finally { automation.dispose(); legacyAutomation.dispose(); }
  } finally { await rm(root, { recursive: true, force: true }); }
}
function summary(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return { p50: Number(sorted[Math.floor(sorted.length / 2)].toFixed(3)), p95: Number(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * .95))].toFixed(3)) };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = JSON.stringify(await runStateBoundaryBenchmark(), null, 2) + '\n';
  const outputIndex = process.argv.indexOf('--output');
  if (outputIndex >= 0) {
    if (!process.argv[outputIndex + 1]) throw Error('--output requires a path');
    const output = resolve(process.argv[outputIndex + 1]);
    await mkdir(dirname(output), { recursive: true });
    await writeFile(output, result);
    process.stdout.write(`Benchmark written to ${output}\n`);
  } else process.stdout.write(result);
}
