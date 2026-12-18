import { app, BrowserWindow } from 'electron';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mainWindowChromeOptions } from '../../src/main-window-controls.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const scratch = await mkdtemp(join(tmpdir(), 'arcorbit-titlebar-free-'));
const output = resolve(process.env.ARCORBIT_CHROME_EVIDENCE || join(scratch, 'evidence'));
app.setPath('userData', join(scratch, 'user'));
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
let status = 0;
app.whenReady().then(async () => {
try {
  await mkdir(output, { recursive: true });
  const results = [];
  for (const mode of ['native-macos', 'custom']) {
    const preload = (await readFile(join(here, 'organization-center-preload.cjs'), 'utf8'))
      .replace('contextBridge.exposeInMainWorld("arckitDesktop", {', `contextBridge.exposeInMainWorld("arckitDesktop", {
        windowControlMode: '${mode}',
        projectWorkbenchSnapshot: async () => ({projects:[],tasks:[],runtime:{},user:{name:'Glare'},account_scope:'fixture'}),
        projectWorkbenchDetail: async () => null,
        projectWorkbenchCommand: async () => ({}),
        setChromeSync: async (value) => { Object.assign(automation,value); for(const fn of automationListeners) fn({type:'automation.changed'}); },
      `);
    const preloadPath = join(scratch, `preload-${mode}.cjs`);
    await writeFile(preloadPath, preload);
    const win = new BrowserWindow({ show: false, width: 1440, height: 960,
      ...mainWindowChromeOptions(mode === 'native-macos' ? 'darwin' : 'win32'),
      webPreferences: { preload: preloadPath, contextIsolation: true, sandbox: false } });
    const errors = [];
    win.webContents.on('console-message', (_event, level, message) => { if (level >= 3) errors.push(message); });
    const js = code => win.webContents.executeJavaScript(code);
    const pause = () => new Promise(r => setTimeout(r, 300));
    try {
      await win.loadFile(join(here, '../../desktop/renderer/index.html'));
      await pause();
      for (const [page, widths] of [['product', [1440, 760, 390]], ['chat', [1440,760,390]], ['engineering',[1440]]]) {
        await js(`document.querySelector('[data-page="${page}"]').click()`);
        for (const width of widths) {
          win.setSize(width,960);
          await pause();
          const geometry = await js(`(() => {
            const q = s => document.querySelector(s);
            const rect = s => q(s).getBoundingClientRect().toJSON();
            const controls = rect('.window-controls');
            const buttons = [...document.querySelectorAll('.sidebar button,.sidebar summary,.view-host button')];
            const overlaps = buttons.filter(el => {
              if (!el.checkVisibility()) return false;
              const r = el.getBoundingClientRect();
              return r.width && r.height && r.top < 39 && r.bottom > 0 &&
                (controls.width ? r.right > controls.left : r.left < 80 && r.right > 0);
            }).map(el => el.id || el.outerHTML.slice(0,80));
            return {logo:rect('.sidebar-brand'),heading:rect('.product-catalog-body .product-sidebar-head'),tabs:rect('.chat-file-tabs'),rail:rect('.sidebar'),host:rect('.view-host'),controls,overlaps,
              toolbar:!!q('.commandbar,.titlebar'),overflow:document.documentElement.scrollWidth > innerWidth,
              drag:getComputedStyle(q('.sidebar-brand')).webkitAppRegion,
              button:getComputedStyle(q('#globalCreateTaskButton')).webkitAppRegion,
              controlDrag:getComputedStyle(q('.window-controls')).webkitAppRegion};
          })()`);
          assert.equal(geometry.toolbar,false);
          assert.equal(geometry.rail.width,84);
          if (page !== 'engineering' && width === 1440) {
            assert.equal(geometry.heading.top,0);
            assert.equal(geometry.heading.left,geometry.rail.right);
            assert.equal(geometry.heading.height,44);
            assert.equal(geometry.tabs.height,44);
            assert.equal(await js("document.querySelector('.workspace-tools').offsetHeight"),44);
          }
          if (mode === 'native-macos') {
            assert.ok(geometry.logo.top >= 40);
            if (geometry.heading.width) assert.equal(geometry.heading.top,0);
            if (geometry.tabs.width) {
              assert.equal(geometry.tabs.top,0);
              assert.ok(geometry.tabs.left >= geometry.rail.right);
            }
          } else assert.ok(geometry.logo.top < 10);
          assert.equal(geometry.host.top,0);
          assert.equal(geometry.host.bottom,960);
          assert.equal(geometry.overflow,false);
          assert.equal(geometry.drag,'drag');
          assert.equal(geometry.button,'no-drag');
          assert.equal(geometry.controlDrag,'no-drag');
          assert.equal(geometry.controls.width,mode === 'custom' ? 138 : 0);
          assert.deepEqual(geometry.overlaps,[],JSON.stringify({mode,page,width,geometry}));
          await js("document.querySelector('#globalRuntimeSummary').click()");
          await pause();
          assert.equal(await js(`(() => {
            const r = document.querySelector('.runtime-popover').getBoundingClientRect();
            return r.left >= 84 && r.right <= innerWidth && r.top >= 40 && r.height > 0;
          })()`),true);
          assert.equal(await js(`document.querySelectorAll('.runtime-popover [role=tab]').length`),0);
          assert.equal(await js(`['runtimeOverviewPanel','conversationExecutionsPanel','syncPanel'].every(id=>document.getElementById(id).offsetHeight>0)`),true);
          await writeFile(join(output, `panel-${mode}-${page}-${width}.png`), (await win.webContents.capturePage()).toPNG());
          assert.equal(await js("document.querySelector('#syncButton').offsetWidth > 0"),true);
          await js(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
          assert.equal(await js("document.activeElement.id"),'globalRuntimeSummary');
          results.push({mode,page,width,...geometry});
          await writeFile(join(output, `${mode}-${page}-${width}.png`), (await win.webContents.capturePage()).toPNG());
        }
      }
      await js("document.querySelector('#globalRuntimeSummary').click()");
      await pause();
      const bounds = () => js("document.querySelector('.runtime-popover').getBoundingClientRect().toJSON()");
      const before = await bounds();
      assert.equal(before.height,600);
      await js(`window.arckitDesktop.setChromeSync({source_status:'syncing'})`); await pause();
      assert.deepEqual(await bounds(),before);
      assert.match(await js("document.querySelector('#globalRuntimeSummary').title"), /正在同步/);
      await js(`window.arckitDesktop.setChromeSync({source_status:'error'})`); await pause();
      assert.equal(await js("document.querySelector('#globalRuntimeSummary').dataset.syncError"),'true');
      assert.deepEqual(await bounds(),before);
      assert.equal(await js("document.querySelector('#accountMenu')===null"),true);
      assert.equal(await js("document.querySelector('#settingsButton').offsetWidth > 0"),true);
      await js("document.querySelector('#settingsButton').click()"); await pause();
      assert.equal(await js("document.querySelector('#settingsOverlay').classList.contains('hidden')"),false);
      assert.equal(await js("document.querySelector('#globalRuntimeMenu').open"),false);
      assert.equal(await js("document.querySelector('#settings-account #logoutButton').offsetWidth > 0"),true);
      await js("document.querySelector('[data-settings-tab=about]').click()");
      assert.equal(await js("document.querySelector('#settings-about').offsetWidth > 0"),true);
      assert.deepEqual(errors, []);
    } finally { win.destroy(); }
  }
  await writeFile(join(output, 'result.json'), JSON.stringify({results, checks:['production shell geometry','settings entry and sync state updates','native/custom layout projections'], limitations:['Business data and IPC are fixture-backed. Native OS behavior is tested separately.']}, null, 2));
  console.log(JSON.stringify({passed:true,measurements:results.length,output}));
} catch (error) { status = 1; console.error(error.stack); }
finally { await rm(scratch, {recursive:true,force:true,maxRetries:5}); app.exit(status); }

}).catch(error => { console.error(error); app.exit(1); });
