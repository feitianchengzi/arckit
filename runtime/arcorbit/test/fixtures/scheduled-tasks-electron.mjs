import { app, BrowserWindow, ipcMain, nativeTheme } from 'electron';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { createScheduledTaskDispatcher } from '../../src/scheduling/dispatch.mjs';
import { createScheduledTaskManagement } from '../../src/scheduling/management.mjs';
import { createScheduledTaskService } from '../../src/scheduling/service.mjs';
import { createDesktopStore } from '../../src/desktop/desktop-store.mjs';
import { createChatCoordinator } from '../../src/chat-coordinator.mjs';
import { createChatNative } from '../../src/chat-native.mjs';

const temp = await mkdtemp(join(tmpdir(), 'arcorbit-scheduled-page-'));
const evidence = process.env.ARCORBIT_TEST_OUTPUT;
app.setPath('userData', join(temp, 'user'));
app.disableHardwareAcceleration();
nativeTheme.themeSource = 'light';
process.env.ARCORBIT_SCHEDULED_TASKS_FIXTURE = '1';
const account = 'fixture:7';
const project = { id: '11', name: 'ArcOrbit', workspace_id: 'local-11', workspace_name: 'ArcOrbit Local' };
let now = Date.parse('2026-12-07T00:00:00Z');
const clock = () => now;
const service = createScheduledTaskService({ dataDir: join(temp, 'schedules'), clock });
const openCalls = [];
const db = createDesktopStore({ dataDir:temp, runsDir:join(temp,'runs'), storePath:join(temp,'desktop.json') });
await db.updateStore(store=>{
  store.projects.push({id:project.workspace_id,name:project.workspace_name,path:temp});
  store.automation.project_bindings[project.id]=project.workspace_id;
  return store;
});
const bindings=new Map();
const manager={
  readDesktopStore:db.readStore, updateDesktopStore:db.updateStore, readDesktopChatMetadata:db.readChatMetadata,
  updateDesktopChatMetadata:db.updateChatMetadata, readDesktopChatSnapshotStore:db.readChatSnapshotStore,
  getSettings:async()=>({}), getTaskThreadBinding:async (_workspace,taskId)=>bindings.get(taskId),
  bindTaskThread:async (_workspace,taskId,binding)=>bindings.set(taskId,binding),
  async createSession(workspaceId,input){
    const session={...input,id:'CHAT-'+randomUUID(),project_id:workspaceId,status:'completed'};
    await db.updateStore(store=>{(store.sessions[workspaceId] ||= []).push(session);store.messages[session.id]=[];return store;});
    return session;
  }
};
const work={projects:[{id:project.id,current_user_id:'7',name:project.name}],tasks:[],errors:[]};
let native;
let writes = 0;
const chat=createChatCoordinator({
  runManager:manager,getCodexExecutable:()=> 'fixture-codex',acceptedSessionKinds:['chat','automation-task'],
  getTurnContext:input=>native.turnContext(input),authorizeSession:session=>native.authorizeSession(session),
  onTurnSettled:({sessionId})=>native.settled(sessionId),
  createAdapter:()=>({
    async *runTurn({prompt,options}) {
      const threadId=options.threadId || 'THREAD-'+randomUUID();
      await options.onThreadBound({threadId});
      yield {type:'codex.turn.started',turn_id:'TURN-'+randomUUID()};
      if (prompt.startsWith('ArcOrbit 定时计划触发')) {
        await options.dynamicToolProvider({tool:'arcorbit_scheduled_result',arguments:{
          outcome:'completed',summary:'已写反馈摘要',evidence:['feedback.md']
        }});
      } else {
        await options.dynamicToolProvider({tool:'arcorbit_scheduled_plan',arguments:{
          action:'create',authorization_quote:'请创建定时任务，明天 9 点北京时间检查项目反馈',
          name:'Chat 创建的计划',content:'检查本项目反馈',output:'反馈摘要',completion:'提供反馈总数与引用',
          trigger:{kind:'once',date:'2026-12-08',time:'09:00',time_zone:'Asia/Shanghai'}
        }});
      }
      yield {type:'codex.turn.completed',turn:{status:'completed'}};
    },
    async close(){},async interrupt(){}
  })
});
const dispatcher = createScheduledTaskDispatcher({
  service, clock, authorize: async () => true, workspaceBusy: async () => false,
  async createTask(input) {
    const task={id:String(81+work.tasks.length),project_id:input.project_id,content:input.content,executor_id:'7',state:'pending_review'};
    work.tasks.push(task);
    return task;
  },
  openTask:(input,scope)=>native.openScheduledTask(input,scope),
  sendScheduled:chat.sendScheduled,readTurn:chat.readScheduledTurn,
  completeTask:input=>native.completeScheduledTask(input)
});
const management = createScheduledTaskManagement({
  service,
  getContext: async () => ({ scope: account, projects: [project] }),
  async openTask(input, scope) {
    assert.equal(scope, account);
    openCalls.push(input);
    return native.openScheduledTask(input,scope);
  }
});
native=createChatNative({
  runManager:manager,chat,workbench:{},automation:{getSnapshot:async()=>({active_executions:[]})},
  getAccountScope:async()=>account,resolveSceneSkills:async()=>({skills:[],fingerprint:'fixture'}),
  scheduledPlans:management,
  workSync:{
    getSnapshot:async()=>structuredClone(work),reconcile:async()=>structuredClone(work),
    async updateTask(taskId,patch,{expected,accountScope}){
      const task=work.tasks.find(item=>item.id===taskId);
      assert.deepEqual(expected,{project_id:task.project_id,content:task.content,state:task.state});
      assert.equal(accountScope,account);
      writes++;
      return Object.assign(task,patch);
    }
  }
});

app.whenReady().then(async () => {
const win = new BrowserWindow({
  show: false, width: 1400, height: 900, webPreferences: {
    contextIsolation: true, sandbox: false, backgroundThrottling: false,
    preload: fileURLToPath(new URL('organization-center-preload.cjs', import.meta.url))
  }
});
const errors = [];
win.webContents.on('console-message', (_event, detail) => {
  if (detail.level === 'error') errors.push(detail.message);
});
ipcMain.handle('arckit:scheduled-tasks', (_event, action, input) => management.command(action, input));
ipcMain.handle('test:scheduled-chat-snapshot',(_event,input)=>chat.getSnapshot(input));
ipcMain.handle('test:scheduled-chat-select',(_event,input)=>chat.select(input));
ipcMain.handle('test:scheduled-chat-draft',(_event,input)=>chat.createDraft(input));
ipcMain.handle('test:scheduled-chat-send',(_event,input)=>chat.send(input));
chat.onEvent(event=>win.webContents.send('test:scheduled-chat-event',event));
const run = expression => win.webContents.executeJavaScript(expression, true);
async function wait(expression) {
  for (let i = 0; i < 100; i++) {
    if (await run(expression)) return;
    await new Promise(resolve => setTimeout(resolve, 75));
  }
  throw new Error('Timed out: ' + expression + ' ' + errors.join('\n'));
}
const click = selector => run(`document.querySelector(${JSON.stringify(selector)}).click()`);
const image = async name => {
  if (evidence) {
    await new Promise(resolve => setTimeout(resolve, 220));
    await writeFile(join(evidence, name), (await win.webContents.capturePage()).toPNG());
  }
};
async function completeRun(planId){
  for(let attempt=0;attempt<120;attempt++){
    await dispatcher.reconcile(account);
    const receipt=(await service.snapshot(account)).runs.find(run=>run.plan_id===planId);
    if(receipt?.status==='completed')return receipt;
    if(receipt?.status==='blocked')throw Error(receipt.reason);
    await new Promise(resolve=>setTimeout(resolve,30));
  }
  throw Error('The scheduled fixture did not complete.');
}

try {
  if (evidence) await mkdir(evidence, { recursive: true });
  await win.loadFile(fileURLToPath(new URL('../../desktop/renderer/index.html', import.meta.url)));
  await wait('Boolean(globalThis.arcorbitChatFiles)');
  await wait('document.documentElement.dataset.theme === "light"');
  assert.equal(await run('document.querySelector("[data-page=chat]").nextElementSibling.dataset.page'), 'scheduled');
  await click('[data-page=scheduled]');
  await wait('!document.querySelector("[data-new]").disabled');
  await click('[data-new]');
  await run(`(() => {
    const form = document.querySelector('.scheduled-editor form');
    const values = { name: '反馈摘要', date: '2026-12-07', time: '09:00', zone: 'Asia/Shanghai',
      content: '汇总本项目反馈', output: 'feedback.md', completion: '保存摘要并给出引用' };
    for (const [key,value] of Object.entries(values)) form.elements[key].value = value;
    if (!form.reportValidity()) throw new Error('The form rejected the supplied plan.');
    form.requestSubmit();
  })()`);
  await wait('document.querySelector(".scheduled-plan")?.textContent.includes("已启用")');
  const saved = (await service.snapshot(account)).plans[0];
  assert.equal(saved.definition.workspace_id, project.workspace_id);
  await click('[data-action=enable]');
  await wait('document.querySelector(".scheduled-plan")?.textContent.includes("已暂停")');
  await click('[data-action=enable]');
  await wait('document.querySelector(".scheduled-plan")?.textContent.includes("已启用")');
  await click('[data-action=edit]');
  await wait('document.querySelector(".scheduled-editor").open');
  await run(`(() => {
    const form=document.querySelector('.scheduled-editor form');
    form.elements.kind.value='weekly';
    form.elements.kind.dispatchEvent(new Event('change'));
    if (form.querySelector('fieldset').hidden) throw new Error('Weekdays unavailable');
    form.elements.kind.value='once';
    form.elements.kind.dispatchEvent(new Event('change'));
    form.elements.instructions.value='先读取，再汇总';
    form.requestSubmit();
  })()`);
  await wait('document.querySelector("[data-plan-detail] details")?.textContent.includes("先读取，再汇总")');
  now += 3600_000;
  const firstRun=await completeRun(saved.id);
  assert.equal(writes, 1);
  await wait('document.querySelector(".scheduled-run")?.textContent.includes("已完成")');
  await image('scheduled-light.png');
  await click('[data-action=open-run]');
  await wait('document.querySelector("#chatView").classList.contains("is-active") && !document.querySelector("#scheduledSourceButton").hidden');
  assert.equal(openCalls[0].task_id, '81');
  await click('#chatSessionMenuButton');
  await click('#scheduledSourceButton');
  await wait('document.querySelector("#scheduledTasksView").classList.contains("is-active")');
  assert.equal(await run('document.querySelector(".scheduled-plan[aria-current=true]").dataset.plan'), saved.id);
  await click('[data-page=chat]');
  await wait('document.getElementById("chatTitle").textContent.includes("汇总本项目反馈")');
  await run(`(() => {
    const field=document.getElementById('chatInput');
    field.value='请创建定时任务，明天 9 点北京时间检查项目反馈';
    field.dispatchEvent(new Event('input',{bubbles:true}));
  })()`);
  await click('#chatSendButton');
  await wait('Boolean(document.querySelector("#chatTranscript [data-scheduled-plan]"))');
  const fromChat=(await service.snapshot(account)).plans.find(plan=>plan.id!==saved.id);
  assert.equal(await run('document.querySelector("#chatTranscript [data-scheduled-plan]").dataset.scheduledPlan'),fromChat.id);
  await image('scheduled-chat-receipt.png');
  await click('#chatTranscript [data-scheduled-plan]');
  await wait(`document.querySelector(".scheduled-plan[aria-current=true]")?.dataset.plan === ${JSON.stringify(fromChat.id)}`);
  now+=24*3600_000;
  const secondRun=await completeRun(fromChat.id);
  assert.notEqual(secondRun.session_id,firstRun.session_id);
  assert.notEqual(secondRun.task_id,firstRun.task_id);
  assert.equal(writes,2);
  await wait('document.querySelector(".scheduled-run")?.textContent.includes("待办 #82")');
  nativeTheme.themeSource = 'dark';
  win.setSize(720, 810);
  await wait('document.documentElement.dataset.theme === "dark" && innerWidth <= 760');
  assert.equal(await run('document.querySelector(".scheduled-grid").scrollWidth <= document.querySelector(".scheduled-grid").clientWidth'), true);
  await image('scheduled-dark-narrow.png');
  console.log('Passed production renderer navigation, page and Chat creation, pause/resume, distinct scheduled runs, durable result and completion, bidirectional Chat links, and dark narrow layout.');
  await chat.close();
  await native.close();
  win.destroy();
  await rm(temp, { recursive: true, force: true });
  app.exit(0);
} catch (error) {
  console.error(error);
  await image('scheduled-failure.png').catch(() => {});
  await chat.close().catch(()=>{});
  await native.close().catch(()=>{});
  win.destroy();
  await rm(temp, { recursive: true, force: true });
  app.exit(1);
}
});
