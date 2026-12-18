import { app, BrowserWindow, ipcMain, utilityProcess } from 'electron';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdtemp, mkdir, writeFile, realpath, rm } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { simpleGit } from 'simple-git';

const here = dirname(fileURLToPath(import.meta.url));
const flag = name => process.argv.includes(name) ? process.argv[process.argv.indexOf(name)+1] : '';
const runtimeRoot = flag('--runtime-root') || join(here,'../..');
const base = await realpath(await mkdtemp(join(tmpdir(),'arcorbit-release-ui-')));
const evidence = process.env.ARCORBIT_RELEASE_EVIDENCE_DIR || join(base,'evidence');
const errors = [];
const checks = [];
app.setPath('userData',join(base,'electron'));
process.env.ARCORBIT_RELEASE_FIXTURE = '1';
app.disableHardwareAcceleration();
app.on('window-all-closed',()=>{});
const timeout = setTimeout(()=>{console.error('Release fixture timed out');app.exit(1);},90000);

app.whenReady().then(async()=>{
let window;
let coordinator;
const preview = createServer((_req,res)=>res.end('preview'));
let exitCode = 0;
try {
  const {createReleaseCoordinator} = await import(pathToFileURL(join(runtimeRoot,'src/release/release-coordinator.mjs')).href);
  await new Promise(resolve=>preview.listen(0,'127.0.0.1',resolve));
  const previewUrl = `http://127.0.0.1:${preview.address().port}/preview`;
  const opened = [];
  const projects = [];
  for (const [id,name] of [['11','ArcOrbit'],['12','Workshop Todo']]) {
    const path = join(base,id);
    await mkdir(path);
    const git = simpleGit(path);
    await git.init();
    await git.addConfig('user.name','Release Test');
    await git.addConfig('user.email','test@example.invalid');
    await writeFile(join(path,'sample.txt'),'isolated workspace');
    await git.add('.');
    await git.commit('Initial fixture');
    projects.push({id,name,local_project_path:path,local_project_id:`local-${id}`});
  }

  const channelUrl = 'https://example.invalid/internal/42';
  let allowAgentStart;
  const agentReady = new Promise(resolve=>{allowAgentStart=resolve;});
  const analysisThreads = [];
  coordinator = createReleaseCoordinator({
    lazygitPath:flag('--lazygit'),
    dataDir:join(base,'state'),
    getPlatform:async()=>({projects}),
    getAccountScope:async()=> 'test:user',
    getSettings:async()=>({}),
    getCodexExecutable:()=> 'codex',
    assertCodexReady:()=>agentReady,
    confirm:async()=>true,
    revealPath:path=>opened.push(path),
    openExternal:url=>opened.push(url),
    spawnHost:()=>utilityProcess.fork(join(runtimeRoot,'src/release/process-host.mjs'),[],{serviceName:'Release test',stdio:'pipe'}),
    createAdapter:()=>({
      async *runTurn({options,prompt}){
        const analysis = options.sandboxPolicy?.type==='readOnly';
        const thread = options.threadId || (analysis ? 'analysis-fixture' : 'release-fixture');
        if (analysis) {
          assert.match(prompt,/PUBLICATION_42/);
          analysisThreads.push(thread);
        }
        await options.onThreadBound({threadId:thread});
        yield {type:'codex.turn.started',turn_id:'turn'};
        if (!analysis) {
          await options.dynamicToolProvider({tool:'release_report_receipt',arguments:{kind:'channel',id:'fixture-channel-42',url:channelUrl}});
          await options.dynamicToolProvider({tool:'release_report_receipt',arguments:{kind:'preview',id:'preview-42',url:previewUrl}});
        }
        yield {type:'codex.item.completed',params:{item:{type:'agentMessage',id:`reply-${analysisThreads.length}`,text:analysis ? '已分析命令日志' : '发布会话已执行'}}};
        yield {type:'codex.turn.completed',turn:{status:'completed'}};
      },
      async interrupt(){},
      close(){}
    })
  });
  const command = (action,input={},project_id='11') => coordinator.command(action,{...input,project_id});
  const definition = {version:1,id:'fixture-command',name:'验收包',purpose:'生成本地产物',target:'本机',
    inputs:[{key:'VERSION',required:true}],executor:{kind:'command',command:'echo "$ARCORBIT_RELEASE_INPUT_VERSION" > fixture.pkg; echo PUBLICATION_42'},
    completion:{kind:'artifact',path:'fixture.pkg'}};
  await command('publication.save',{revision:null,definition});
  const agentDefinition = await command('publication.save',{revision:null,definition:{...definition,id:'fixture-agent',name:'团队测试',
    inputs:[],executor:{kind:'agent',prompt:'Read the isolated test target.'},completion:{kind:'external'}}});
  await command('publication.save',{revision:null,definition:{...definition,id:'fixture-long',name:'长时间运行',
    inputs:[],executor:{kind:'command',command:`printf '%s\n' 'ARCORBIT_RELEASE_RECEIPT={"kind":"channel","id":"long-run","url":"https://example.invalid/long"}'; sleep 15`},completion:{kind:'execution'}}});
  ipcMain.handle('fixture:release-snapshot',()=>coordinator.snapshot());
  ipcMain.handle('fixture:release-detail',(_event,id)=>coordinator.detail(id));
  ipcMain.handle('fixture:release-command',(_event,action,input)=>coordinator.command(action,input));
  ipcMain.handle('fixture:release-chat',(_event,input)=>coordinator.chatAction(input));

  window = new BrowserWindow({show:false,width:1400,height:850,webPreferences:{
    preload:join(here,'organization-center-preload.cjs'),contextIsolation:true,sandbox:false,backgroundThrottling:false
  }});
  coordinator.onEvent(event=>window.webContents.send('fixture:release-event',event));
  window.webContents.on('console-message',(_event,level,message)=>{
    if (level>=3 && !message.includes('Content-Security-Policy')) errors.push(message);
  });
  await window.loadFile(join(runtimeRoot,'desktop/renderer/index.html'));
  const js = code => window.webContents.executeJavaScript(code);
  const click = selector => js(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const wait = async (code,label) => {
    for (let index=0;index<160;index++) {
      if (await js(`Boolean(${code})`)) return;
      await new Promise(resolve=>setTimeout(resolve,40));
    }
    throw Error(`Timeout: ${label}; ${await js("document.querySelector('#releaseError')?.textContent")}`);
  };
  const selectProject = id => click(`#productWorkspaceProjects [data-workspace-product="${id}"]`);
  const closeRecord = () => click('dialog[open] form button:first-child');
  const verifyResult = (name) => wait(`[...document.querySelectorAll('#releaseMain [data-release="publication-result"]')].some(button=>button.textContent.includes(${JSON.stringify(name)}))`,name);
  const openResult = (key) => click(`#releaseMain [data-key=${JSON.stringify(key)}]`);
  const rowAction = async (name,action) => {
    const row = `[...document.querySelectorAll('.release-record')].find(row=>row.querySelector('strong').textContent===${JSON.stringify(name)})`;
    const target = `${row}?.querySelector('[data-release="${action}"]')`;
    await wait(target,`${name} ${action}`);
    await js(`${target}.click()`);
  };
  const ask = text=>js(`(() => {const input=document.querySelector('#releaseQuestion');input.value=${JSON.stringify(text)};
    input.dispatchEvent(new Event('input'));document.querySelector('#releaseQuestionSend').click()})()`);

  await wait('document.querySelector(\'[data-workspace-product="11"]\')','product catalog');
  await selectProject('11');
  await click('[data-page="release"]');
  await wait('document.querySelector(\'[data-method="fixture-command"]\')','command method');
  assert.equal(await js('document.querySelector("#releaseTabs, #releaseTerminal, #releaseDetailsButton")'),null);

  await click('[data-method="fixture-command"]');
  assert(await js(`document.querySelector('[data-method="fixture-command"]').disabled && document.querySelector('.release-record').textContent.includes('待确认')`));
  await click('dialog[open] [data-cancel]');
  await wait(`!document.querySelector('[data-method="fixture-command"]').disabled && !document.querySelector('.release-record')`,'cancel removes preparation');
  assert.equal((await command('publication.history')).length,0);
  await click('[data-method="fixture-command"]');
  await js(`document.querySelector('dialog[open] input').value='1.2.3';document.querySelector('dialog[open] button[value=prepare]').click()`);
  await verifyResult('在 Finder 中显示');
  await openResult('artifact:fixture.pkg');
  await wait('document.querySelector("#releaseMain").textContent.includes("产物已核验")','artifact verified');
  for (let index=0;index<25 && !opened.length;index++) await new Promise(resolve=>setTimeout(resolve,25));
  assert.equal(opened[0],join(projects[0].local_project_path,'fixture.pkg'));
  await rm(join(projects[0].local_project_path,'fixture.pkg'));
  await openResult('artifact:fixture.pkg');
  await wait('document.querySelector("#releaseError").textContent.includes("原路径未找到产物")','missing artifact');

  await click('[data-method="fixture-agent"]');
  assert(await js(`document.querySelector('.release-record').textContent.includes('准备中') && !document.querySelector('dialog[open]')`));
  await rowAction('团队测试','publication-conversation');
  await wait('document.querySelector("#releaseAgentTitle").textContent==="团队测试"','Agent side panel during startup');
  allowAgentStart();
  await wait('document.querySelector("#releaseTranscript").textContent.includes("发布会话已执行")','Agent transcript');
  await click('#productWorkspaceDetailClose');
  await verifyResult('查看渠道记录');
  await openResult(`channel:${channelUrl}`);
  await openResult(`preview:${previewUrl}`);
  for (let index=0;index<25 && !opened.includes(previewUrl);index++) await new Promise(resolve=>setTimeout(resolve,25));
  assert(opened.includes(channelUrl));
  assert(opened.includes(previewUrl));
  await new Promise(resolve=>preview.close(resolve));
  await openResult(`preview:${previewUrl}`);
  await wait('document.querySelector("#releaseError").textContent.includes("本机预览不可达")','stopped preview');

  await rowAction('验收包','publication-conversation');
  await wait('document.querySelector("#releaseCommandLog").textContent.includes("PUBLICATION_42") && !document.querySelector("#releaseQuestion").disabled','command logs in sidebar');
  await wait("document.querySelector('#releaseAsk #releaseQuestion')?.offsetWidth>0",'release inspector composer');
  assert.equal(analysisThreads.length,0);
  await ask('这次运行的输出是什么？');
  await wait('document.querySelector("#releaseTranscript").textContent.includes("已分析命令日志")','command analysis reply');
  await click('#productWorkspaceDetailClose');
  await rowAction('验收包','publication-conversation');
  await wait('document.querySelector("#releaseTranscript").textContent.includes("这次运行的输出是什么？") && !document.querySelector("#releaseQuestionSend").hidden','same analysis conversation');
  await wait('!document.querySelector("#releaseQuestionSend").classList.contains("hidden")','ready to continue analysis');
  await ask('同一次运行继续分析。');
  await wait('document.querySelector("#releaseTranscript").textContent.split("已分析命令日志").length === 3','analysis follow-up reply');
  assert.deepEqual(analysisThreads,['analysis-fixture','analysis-fixture']);
  await click('#productWorkspaceDetailClose');

  await click('[data-method="fixture-long"]');
  await wait(`document.querySelector('#releaseMain [data-key="channel:https://example.invalid/long"]')`,'running command result');
  await rowAction('长时间运行','publication-conversation');
  await wait('!document.querySelector("#releaseStopRun").hidden','stop action');
  await click('#releaseStopRun');
  await wait('document.querySelector("#releaseMain").textContent.includes("已停止")','stopped run');
  await click('#productWorkspaceDetailClose');
  checks.push('command and Agent, artifact reveal, missing result, channel and local preview, stop and transcript');

  const run = await coordinator.projectTool('11',projects[0].local_project_path,{action:'start',id:'fixture-agent',revision:agentDefinition.revision});
  await js(`window.arckitDesktop.setTestReleaseReceipt(${JSON.stringify({action:'publication.start',project_id:'11',run_id:run.id,name:'团队测试'})})`);
  await click('[data-chat-list-mode="all"]');
  await js("window.arckitDesktop.emitTestChatEvent({type:'chat.native.updated',session_id:'CHAT-RELEASE'})");
  await wait('document.querySelector(\'[data-chat-session-id="CHAT-RELEASE"]\')','Chat session');
  await click('[data-chat-session-id="CHAT-RELEASE"]');
  await wait(`document.querySelector('[data-publication-run="${run.id}"]')`,'Chat receipt');
  await click(`[data-publication-run="${run.id}"]`);
  await wait(`document.querySelector('dialog[open] h2')?.textContent==='团队测试'`,'open exact Chat release');
  await closeRecord();
  await selectProject('12');
  await click('[data-page="release"]');
  await wait('document.getElementById("releaseProjectTitle").textContent==="Workshop Todo"','second product');
  assert(!await js(`document.querySelector('#releaseMain [data-id="${run.id}"]')`));
  await assert.rejects(command('publication.read',{id:run.id},'12'),/不属于/);
  checks.push('ordinary Chat receipt navigation and cross-project isolation');

  await selectProject('11');
  await wait('document.getElementById("releaseProjectTitle").textContent==="ArcOrbit"','first product restoration');
  const geometry = [];
  for (const width of [1400,900,650]) {
    window.setSize(width,800);
    await new Promise(resolve=>setTimeout(resolve,120));
    geometry.push(await js('({width:innerWidth,body:document.body.scrollWidth,content:document.querySelector("#releaseMain").clientWidth,scroll:document.querySelector("#releaseMain").scrollWidth})'));
  }
  assert(geometry.every(item=>item.content===item.scroll),JSON.stringify(geometry));
  assert.deepEqual(errors,[]);
  const report = {ok:true,checks,geometry,errors};
  await mkdir(evidence,{recursive:true});
  await writeFile(join(evidence,'release-electron.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify(report));
} catch (error) {
  console.error(error.stack,errors);
  exitCode=1;
} finally {
  clearTimeout(timeout);
  if (preview.listening) await new Promise(resolve=>preview.close(resolve));
  await coordinator?.close();
  window?.destroy();
  await rm(base,{recursive:true,force:true,maxRetries:5,retryDelay:80});
  app.exit(exitCode);
}
}).catch(error=>{console.error(error);app.exit(1);});
