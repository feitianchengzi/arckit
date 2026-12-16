import { app, BrowserWindow } from 'electron';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const here = dirname(fileURLToPath(import.meta.url));
const sandbox = await mkdtemp(join(tmpdir(), 'arcorbit-chat-activity-'));
app.setPath('userData', join(sandbox, 'user'));
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
process.env.ARCORBIT_CHAT_STREAM_PERFORMANCE_FIXTURE = '1';

app.whenReady().then(async () => {
let win;
const errors = [];
try {
  const preload = (await readFile(join(here, 'organization-center-preload.cjs'), 'utf8')).replace(
    'const testChatSnapshotValue =',
    `automation.local_projects.push({id:'outside', name:'北京', path:'/fixture/outside'});
     projects[0].local_project_id='local-11';
     projects[2].local_project_id='outside';
     projects[2].name='北京';
     chatSessions.push({id:'CHAT-OUTSIDE',project_id:'outside',title:'旧版核对历史',active:false,status:'completed'});
     for (let i=1;i<=10;i++) chatSessions.push({id:'HIST-'+i,project_id:'local-11',title:'历史会话 '+i,status:'completed',created_at:'2026-08-'+String(28-i).padStart(2,'0')+'T00:00:00Z'});
     const testChatSnapshotValue =`
  ).replace('} : autoChatFixture || releaseFixture ? {\n    chatFiles:', '} : true ? {\n    chatFiles:')
    .replace("...(autoChatFixture?{base_url:'https://example.test'}:{})", "base_url:'https://example.test'")
    .replace('const testChatSnapshotValue = (requested = selectedChatSessionId) => ({',
      "const testChatSnapshotValue = (requested = selectedChatSessionId) => ({account_scope:'https://example.test:'+memberAddAccountId,")
    .replace('logoutAuth: async () => workAcceptanceLogoutTest ? {', 'logoutAuth: async () => true ? {');
  const preloadPath = join(sandbox, 'preload.cjs');
  await writeFile(preloadPath, preload);
  win = new BrowserWindow({ show:false, width:1280, height:900, webPreferences:{ preload:preloadPath, contextIsolation:true, sandbox:false } });
  win.webContents.on('console-message', (_event, level, message) => { if (level >= 3) errors.push(message); });
  await win.loadFile(join(here, '../../desktop/renderer/index.html'));
  const js = script => win.webContents.executeJavaScript(script);
  const click = selector => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const wait = async script => {
    for (let i = 0; i < 125; i++) {
      if (await js(script)) return;
      await delay(24);
    }
    throw new Error('Timed out: '+script);
  };
  const row = id => `[data-chat-session-id="${id}"]`;
  const activity = id => `[data-chat-activity-id="${id}"]`;
  const exists = selector => `Boolean(document.querySelector(${JSON.stringify(selector)}))`;
  const rows = project => js(`[...document.querySelectorAll('[data-chat-project-group="${project}"] [data-chat-session-id]')].map(row=>row.dataset.chatSessionId)`);
  const search = query => js(`(()=>{const field=document.querySelector('#chatSessionSearch');field.value=${JSON.stringify(query)};field.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  const calls = () => js(`window.arckitDesktop.getTestCalls().then(items=>items.filter(([type])=>type==='setChatActivity'))`);
  const wheel = (id, x, y) => js(`document.querySelector(${JSON.stringify(row(id))}).dispatchEvent(new WheelEvent('wheel',{deltaX:${x},deltaY:${y},bubbles:true,cancelable:true}))`);

  await click('[data-page="product"]');
  await wait(exists('[data-workspace-product="21"]'));
  assert.deepEqual(await js(`[...document.querySelectorAll('[data-workspace-product]')].map(button=>button.dataset.workspaceProduct)`), ['all','11','12','21']);
  await click('[data-workspace-product="11"]');
  await wait(exists('[data-workspace-product="11"][aria-current="true"]'));
  assert.equal(await js(exists('#productSetCluster')), false);
  await click('[data-page="chat"]');
  await wait(exists(row('CHAT-A')));
  assert.equal(await js(`document.querySelector('[data-chat-list-mode="active"]').getAttribute('aria-pressed')`), 'true');
  assert.deepEqual(await rows('local-11'), ['CHAT-A','CHAT-B','HIST-1','HIST-2','HIST-3']);
  assert.equal(await js(exists(row('CHAT-OUTSIDE'))), false);

  await click(row('CHAT-A'));
  await js(`(()=>{const input=document.querySelector('#chatInput');input.value='保留当前草稿';input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await wheel('CHAT-A', 4, 120);
  assert.deepEqual(await calls(), []);
  const swipe = id => js(`{
    const row=document.querySelector(${JSON.stringify(row(id))}).closest('.chat-session-row');
    const front=row.querySelector('.chat-session-front');
    const hint=row.querySelector('.chat-session-swipe-hint');
    [row.classList.contains('is-swipe-ready'), getComputedStyle(front).transform, getComputedStyle(hint).backgroundColor, hint.textContent];
  }`);
  await wheel('CHAT-A', 32, 2);
  const short = await swipe('CHAT-A');
  assert.deepEqual(short.slice(0,2), [false,'matrix(1, 0, 0, 1, -32, 0)']);
  assert.equal(short[3], '非活跃');
  await wait(`document.querySelector('[data-chat-session-id="CHAT-A"]').closest('.chat-session-row').style.getPropertyValue('--chat-swipe-offset') === ''`);
  assert.deepEqual(await calls(), []);
  await wheel('CHAT-A', 36, 2);
  await wheel('CHAT-A', 36, 1);
  const ready = await swipe('CHAT-A');
  assert.deepEqual(ready.slice(0,2), [true,'matrix(1, 0, 0, 1, -72, 0)']);
  assert.notEqual(ready[2], short[2]);
  assert.deepEqual(await calls(), []);
  await wheel('CHAT-B', 80, 0);
  await wait('!'+exists(row('CHAT-A')));
  assert.deepEqual(await calls(), [['setChatActivity',{session_id:'CHAT-A',active:false}]]);
  assert.deepEqual(await rows('local-11'), ['CHAT-B','HIST-1','HIST-2','HIST-3','HIST-4']);
  assert.equal(await js(`document.querySelector('#chatInput').value`), '保留当前草稿');
  assert.equal(await js(`document.querySelector('#chatTitle').textContent`), 'Streaming session');

  await click('[data-chat-history-project-id="local-11"]');
  assert.equal((await rows('local-11')).length, 10);
  await click(activity('CHAT-B'));
  await wait('!'+exists(row('CHAT-B')));
  assert.deepEqual(await rows('local-11'), Array.from({length:10}, (_, n)=>'HIST-'+(n+1)));
  await click('[data-chat-project-toggle="local-11"]');
  await click('[data-chat-list-mode="all"]');
  assert.deepEqual(await js(`[...document.querySelectorAll('[data-chat-project-group]')].map(group=>group.dataset.chatProjectGroup)`), ['local-11']);
  assert.equal(await js(exists('[data-workspace-product="11"][aria-current="true"]')), true);
  await click('[data-workspace-product="12"]');
  assert.equal(await js(exists('[data-chat-bind-project-id="12"]')), true);
  await click('[data-workspace-product="21"]');
  await wait(exists(row('CHAT-OUTSIDE')));
  await search('旧版核对');
  await wait(exists(row('CHAT-OUTSIDE')));
  assert.equal(await js(exists(row('CHAT-A'))), false);
  await search('北京');
  assert.deepEqual(await rows('outside'), ['CHAT-OUTSIDE']);
  await click(row('CHAT-OUTSIDE'));
  await wait(`document.querySelector('#chatTitle').textContent==='旧版核对历史'`);
  assert.equal((await calls()).length, 2);

  win.webContents.debugger.attach('1.3');
  const point = await js(`(()=>{const r=document.querySelector('[data-chat-session-id="CHAT-OUTSIDE"]').getBoundingClientRect();return {x:Math.round(r.left+r.width-15),y:Math.round(r.top+r.height/2)};})()`);
  const touch = (type, touchPoints) => win.webContents.debugger.sendCommand('Input.dispatchTouchEvent',{type,touchPoints});
  await touch('touchStart', [point]);
  await touch('touchMove', [{ x:point.x-78,y:point.y }]);
  const touchReady = await swipe('CHAT-OUTSIDE');
  assert.deepEqual(touchReady.slice(0,2), [true,'matrix(1, 0, 0, 1, -78, 0)']);
  assert.equal(touchReady[3], '活跃');
  assert.notEqual(touchReady[2], ready[2]);
  assert.equal((await calls()).length, 2);
  await touch('touchMove', [{ x:point.x-32,y:point.y }]);
  await wait("!document.querySelector('[data-chat-session-id=CHAT-OUTSIDE]').closest('.chat-session-row').classList.contains('is-swipe-ready')");
  await touch('touchEnd', []);
  assert.equal((await calls()).length, 2);
  await touch('touchStart', [point]);
  await touch('touchMove', [{ x:point.x-78,y:point.y }]);
  await wait("document.querySelector('[data-chat-session-id=CHAT-OUTSIDE]').closest('.chat-session-row').classList.contains('is-swipe-ready')");
  await touch('touchEnd', []);
  await wait(`document.querySelector('[data-chat-activity-id="CHAT-OUTSIDE"]').title==='移出活跃'`);
  assert.deepEqual((await calls()).at(-1), ['setChatActivity',{session_id:'CHAT-OUTSIDE',active:true}]);
  assert.equal((await calls()).length, 3);

  await click('[data-chat-list-mode="active"]');
  assert.equal(await js(exists('[data-chat-project-toggle="local-11"]')), false);
  await wait(exists(row('CHAT-OUTSIDE')));
  assert.equal(await js(`document.querySelector('#chatTitle').textContent`),'旧版核对历史');
  await js(`document.querySelector('[data-chat-activity-id="CHAT-OUTSIDE"]').focus()`);
  win.webContents.sendInputEvent({type:'keyDown',keyCode:'Space'});
  win.webContents.sendInputEvent({type:'keyUp',keyCode:'Space'});
  await wait('!'+exists(row('CHAT-OUTSIDE')));
  assert.deepEqual((await calls()).at(-1), ['setChatActivity',{session_id:'CHAT-OUTSIDE',active:false}]);
  win.setSize(390, 800);
  await delay(160);
  await click('#chatSessionsToggle');
  assert.equal(await js(`document.documentElement.scrollWidth<=innerWidth&&document.querySelector('#chatSessionsPanel').checkVisibility()`),true);
  await click('[data-chat-list-mode="all"]');
  await search('北京');
  await wait(exists(row('CHAT-OUTSIDE')));
  await js(`window.arckitDesktop.setTestChatSnapshotDelay(200)`);
  await click('[data-page="product"]');
  await click('[data-page="chat"]');
  await click('#logoutButton');
  await wait('!'+exists(row('CHAT-OUTSIDE')));
  await delay(350);
  assert.deepEqual(await js(`{
    const list=document.querySelector('#chatSessionList');
    [list.querySelectorAll('[data-chat-session-id]').length,document.querySelector('#chatTitle').textContent,document.querySelector('#chatSessionSearch').value];
  }`), [0,'新对话','']);
  assert.deepEqual(errors, []);
  console.log('Electron verified: full project catalog with product-scoped sessions, trackpad and CDP touch threshold, preview, and cancellation, keyboard controls, one switch per gesture, 5/10 row replenishment, collapsed groups, draft continuity, narrow drawer and delayed snapshots after logout.');
} catch (error) {
  console.error(error, errors);
  process.exitCode = 1;
} finally {
  win?.destroy();
  await rm(sandbox,{recursive:true,force:true,maxRetries:5,retryDelay:100});
  app.exit(process.exitCode || 0);
}
}).catch(error => {
  console.error(error);
  app.exit(1);
});
