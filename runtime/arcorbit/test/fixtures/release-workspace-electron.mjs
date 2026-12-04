import { mkdtempSync } from 'node:fs';
import { app, BrowserWindow, ipcMain, utilityProcess } from 'electron';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { simpleGit } from 'simple-git';

const here=dirname(fileURLToPath(import.meta.url));const flag=name=>process.argv.includes(name)?process.argv[process.argv.indexOf(name)+1]:'';const runtimeRoot=flag('--runtime-root')||join(here,'../..');const base=mkdtempSync('/private/tmp/arcorbit-release-ui-');app.setPath('userData',join(base,'electron'));process.env.ARCORBIT_RELEASE_FIXTURE='1';
console.log('fixture loaded');app.disableHardwareAcceleration();app.on('window-all-closed',()=>{});const deadline=setTimeout(()=>{console.error('Release fixture timed out');app.exit(1);},90000);
app.whenReady().then(async()=>{console.log('Electron ready');let c,window;let failed=false;const errors=[];const checks=[];
const evidence=process.env.ARCORBIT_RELEASE_EVIDENCE_DIR||join(here,'../../../../arckit/cases/evidence/CASE-20260909-002',flag('--runtime-root')?'packaged':'.');
try{
 const {createReleaseCoordinator}=await import(pathToFileURL(join(runtimeRoot,'src/release/release-coordinator.mjs')).href);
 let lazygitPath='';if(flag('--lazygit')){const config=join(base,'lazygit-config');await mkdir(config);await writeFile(join(config,'config.yml'),'disableStartupPopups: true\nupdate:\n  method: never\ngit:\n  autoFetch: false\n');const quote=s=>"'"+s.replaceAll("'","'\\''")+"'";lazygitPath=join(base,'lazygit-wrapper');await writeFile(lazygitPath,'#!/bin/sh\nexec '+quote(flag('--lazygit'))+' --use-config-dir '+quote(config)+'\n',{mode:0o755});}
 const projects=[];for(const [id,name] of [['11','ArcOrbit'],['12','Workshop Todo']]){const path=join(base,id);await mkdir(path);const git=simpleGit(path);await git.init();await git.addConfig('user.name','Release Test');await git.addConfig('user.email','test@example.invalid');await writeFile(join(path,'package.json'),JSON.stringify({scripts:{build:'node -e "console.log(123)"'}}));await writeFile(join(path,'example.js'),'const answer = 41;\n');await git.add('.');await git.commit('initial');await writeFile(join(path,'example.js'),'const answer = 42;\n');projects.push({id,name,local_project_path:path});}
 c=createReleaseCoordinator({lazygitPath,dataDir:join(base,'state'),getPlatform:async()=>({projects}),getAccountScope:async()=> 'test:user',getSettings:async()=>({}),getCodexExecutable:()=> 'codex',confirm:async()=>true,spawnHost:()=>utilityProcess.fork(join(runtimeRoot,'src/release/process-host.mjs'),[],{serviceName:'Release test',stdio:'pipe'}),createAdapter:()=>({async *runTurn({options}){await options.onThreadBound({threadId:'release-test'});yield {type:'codex.turn.started',turn_id:'turn'};let text='发布会话已执行';
 if(options.dynamicTools.some(tool=>tool.name==='release_report_receipt')){
   await options.dynamicToolProvider({tool:'release_report_receipt',arguments:{kind:'channel',id:'fixture-channel-42'}});
 }else{
   const context=await options.dynamicToolProvider({tool:'release_context',arguments:{}});
   text=`当前工作区：${context.project.name}。真实 Git 已读取。`;
 }
 yield {type:'codex.item.completed',params:{item:{type:'agentMessage',id:'reply',text}}};yield {type:'codex.turn.completed',turn:{status:'completed'}};},async interrupt(){},close(){}})});
 const definition={version:1,id:'fixture-command',name:'验收包',purpose:'隔离终端运行',
  executor:{kind:'command',command:'echo PUBLICATION_42'},completion:{kind:'execution'}};
 await c.command('publication.save',{project_id:'11',revision:null,definition});
 await c.command('publication.save',{project_id:'11',revision:null,definition:{...definition,id:'fixture-agent',name:'团队测试',
  executor:{kind:'agent',prompt:'Read the isolated test target.'},completion:{kind:'external'}}});
 const configured=simpleGit(projects[0].local_project_path);
 await configured.add('.arcorbit/releases');
 await configured.commit('Release methods for fixture');
 ipcMain.handle('fixture:release-snapshot',()=>c.snapshot());ipcMain.handle('fixture:release-detail',(_e,id)=>c.detail(id));ipcMain.handle('fixture:release-command',(_e,a,i)=>c.command(a,i));ipcMain.handle('fixture:release-chat',(_e,i)=>c.chatAction(i));
 window=new BrowserWindow({show:false,width:1500,height:1000,webPreferences:{preload:join(here,'organization-center-preload.cjs'),contextIsolation:true,sandbox:false}});
 c.onEvent(event=>window.webContents.send('fixture:release-event',event));window.webContents.on('console-message',(_e,level,message)=>{if(level>=3&&!message.includes('Content-Security-Policy'))errors.push(message);});
 console.log('loading renderer');await window.loadFile(join(runtimeRoot,'desktop/renderer/index.html'));
 console.log('renderer loaded');const js=code=>window.webContents.executeJavaScript(code);await js(`window.addEventListener('error',e=>console.error('UNCAUGHT '+e.message));window.addEventListener('unhandledrejection',e=>console.error('REJECTION '+e.reason));`);
 const wait=async(code,label)=>{for(let n=0;n<200;n++){if(await js(`Boolean(${code})`))return;await new Promise(r=>setTimeout(r,50));}throw new Error('Timeout: '+label+'; '+await js(`document.querySelector('#releaseError')?.textContent`));};
 await wait(`!!document.querySelector('[data-page="release"]')`,'shell');await new Promise(r=>setTimeout(r,250));await js(`document.querySelector('[data-page="release"]').click()`);await wait(`!!document.querySelector('[data-release="project"][data-project="11"]')`,'overview');console.log('check reached');checks.push('actual Release overview');await mkdir(evidence,{recursive:true});await window.capturePage().then(image=>writeFile(join(evidence,'release-overview.png'),image.toPNG()));
 await js(`document.querySelector('[data-release="project"][data-project="11"]').click()`);await wait(`!!document.querySelector('[data-release="tab:tasks"]')`,'project publish');await wait(`!!document.querySelector('[data-method="fixture-command"]')`,'shared command method');
 await js(`document.querySelector('[data-method="fixture-command"]').click();document.querySelector('dialog[open] button[value="prepare"]').click()`);
 await wait(`document.querySelector('#releaseMain').textContent.includes('已完成')`,'project publication command result');
 await js(`document.querySelector('[data-method="fixture-agent"]').click();document.querySelector('dialog[open] button[value="prepare"]').click()`);
 await wait(`document.querySelector('#releaseMain').textContent.includes('待核验') && document.querySelector('#releaseTranscript').textContent.includes('发布会话已执行')`,'project publication Agent evidence and transcript');
 await window.capturePage().then(image=>writeFile(join(evidence,'release-publications.png'),image.toPNG()));
 checks.push('configured command and Agent via actual Release page with unified history');
 await js(`document.querySelector('[data-release="overview"]').click()`);
 await wait(`document.querySelector('#releaseOverview').textContent.includes('待核验') && document.querySelector('#releaseOverview').textContent.includes('已完成')`,'live publication overview');
 await js(`document.querySelector('#releaseOverview [data-release="publication-detail"]').click()`);
 await wait(`document.querySelector('dialog[open] h2')?.textContent === '团队测试'`,'same publication details from overview');
 await js(`document.querySelector('dialog[open] form button').click()`);
 await wait(`!document.querySelector('dialog[open]')`,'publication detail closed');
 await new Promise(r=>setTimeout(r,150));
 await window.capturePage().then(image=>writeFile(join(evidence,'release-three-pane.png'),image.toPNG()));

 const selectProject=id=>js(`document.querySelector('#releaseProjects [data-project="${id}"]').click()`);
 await selectProject('12');
 await wait(`document.querySelector('#releaseProjectTitle').textContent === 'Workshop Todo' && document.querySelector('#releasePublicationFilter')`,'second project detail');
 assert(await js(`
  document.querySelector('#releaseProjects [data-project="12"]').getAttribute('aria-current') === 'true' &&
  document.querySelector('#releaseOverview').textContent.includes('暂无发布记录') &&
  !document.querySelector('#releaseMain').textContent.includes('验收包')`));
 await selectProject('11');
 await wait(`document.querySelector('#releaseOverview').textContent.includes('验收包')`,'first project overview restored');
 await js(`document.querySelector('#releaseProjects [data-project="11"]').focus();document.querySelector('[data-release="refresh"]').click()`);
 await wait(`document.activeElement?.dataset.project === '11'`,'focused project survives refresh');
 checks.push('three-pane project switching and shared recent-release details');

 await js(`document.querySelector('[data-release="tab:tasks"]').click()`);await wait(`!!document.querySelector('[data-release="script"]')`,'project scripts');await js(`document.querySelector('[data-release="script"]').click()`);await wait(`document.querySelector('#releaseTerminalPanes .xterm')`,'real task terminal');
 await wait(`document.querySelector('#releaseMain').textContent.includes('已完成')`,'build result');console.log('check reached');checks.push('real shell task exits successfully');
 await js(`document.querySelector('[data-release="tab:git"]').click()`);await wait(`document.querySelector('[data-release="diff"]')`,'git');await js(`document.querySelector('[data-release="diff"]').click()`);await wait(`document.querySelector('.monaco-diff-editor')`,'Monaco diff');await new Promise(r=>setTimeout(r,1000));console.log('check reached');checks.push('offline ESM Monaco diff worker');await window.capturePage().then(image=>writeFile(join(evidence,'release-git.png'),image.toPNG()));
 await js(`document.querySelector('[data-release="stage-file"]').click()`);await wait(`!document.querySelector('[data-release="stage-file"]')`,'stage');await js(`var t=document.querySelector('#releaseCommitMessage');t.value='Release UI verified';t.dispatchEvent(new Event('input'));document.querySelector('[data-release="commit"]').click()`);await wait(`document.querySelector('#releaseMain').textContent.includes('Release UI verified')`,'commit');assert.equal((await simpleGit(projects[0].local_project_path).log()).latest.message,'Release UI verified');console.log('check reached');checks.push('real stage and commit');
 await js(`document.querySelector('[data-release="tab:files"]').click()`);await wait(`document.querySelector('[data-release="file"][data-path="example.js"]')`,'file tree');await js(`document.querySelector('[data-release="file"][data-path="example.js"]').click()`);await wait(`document.querySelector('[data-release="save-file"]')`,'editor');await js(`(async()=>{const {monaco}=await import(${JSON.stringify(pathToFileURL(join(runtimeRoot,'desktop/renderer/vendor/release-vendor.js')).href)});monaco.editor.getModels().find(m=>m.getValue().includes('const answer')).setValue(${JSON.stringify('const answer = 43;\n')});document.querySelector('[data-release="save-file"]').click();})()`);await wait(`document.querySelector('#releaseError').textContent==='已保存'`,'save');assert.equal(await readFile(join(projects[0].local_project_path,'example.js'),'utf8'),'const answer = 43;\n');console.log('check reached');checks.push('real Monaco edit and atomic save');
 await js(`document.querySelector('.release-inspector-nav [data-release="agent"]').click()`);await wait(`!document.querySelector('#releaseChatInput').disabled`,'composer');await js(`var t=document.querySelector('#releaseChatInput');t.value='读取当前 Git';t.dispatchEvent(new Event('input'));document.querySelector('#releaseChatSend').click()`);await wait(`document.querySelector('#releaseTranscript').textContent.includes('真实 Git 已读取')`,'scene tool');console.log('check reached');checks.push('shared Chat components with real scene tool');
 const terminal=await c.command('terminal.start',{project_id:'11'});assert.equal(terminal.status,'running',terminal.log);await c.command('execution.control',{project_id:'11',id:terminal.id,action:'write',data:"printf 'REAL_PTY_123\\n'\r"});await c.command('execution.control',{project_id:'11',id:terminal.id,action:'resize',cols:90,rows:20});let output;for(let n=0;n<100;n++){output=await c.command('execution.read',{project_id:'11',id:terminal.id});if(output.log.includes('REAL_PTY_123\r\n'))break;await new Promise(r=>setTimeout(r,100));}assert(output.log.includes('REAL_PTY_123'));console.log('check reached');checks.push('Electron utilityProcess PTY input and resize');await c.command('execution.control',{project_id:'11',id:terminal.id,action:'stop'});
 const a=await c.command('task.start',{project_id:'11',command:'sleep 2; echo PROJECT_A'});const b=await c.command('task.start',{project_id:'12',command:'echo PROJECT_B'});await assert.rejects(c.command('execution.read',{project_id:'12',id:a.id}),/不属于/);await new Promise(r=>setTimeout(r,2800));assert((await c.command('execution.read',{project_id:'11',id:a.id})).log.includes('PROJECT_A'));assert((await c.command('execution.read',{project_id:'12',id:b.id})).log.includes('PROJECT_B'));console.log('check reached');checks.push('parallel project ownership');
 await window.capturePage().then(image=>writeFile(join(evidence,'release-workspace.png'),image.toPNG()));
 if(lazygitPath){await js(`document.querySelector('[data-release="tab:tasks"]').click()`);await wait(`document.querySelector('[data-release="lazygit"]')`,'Lazygit entry');await js(`document.querySelector('[data-release="lazygit"]').click()`);let lazy;for(let n=0;n<100;n++){const records=(await c.detail('11')).records;const record=records.find(r=>r.title==='Lazygit');if(record){lazy=await c.command('execution.read',{project_id:'11',id:record.id});if(lazy.log.includes('example.js'))break;}await new Promise(r=>setTimeout(r,50));}assert(lazy?.log.includes('example.js'),lazy?.log||'Lazygit did not render');await c.command('execution.control',{project_id:'11',id:lazy.id,action:'write',data:'q'});checks.push('bundled Lazygit launched from actual Release button');}
 const geometry=[];
 for(const [width,height] of [[1500,1000],[1280,850],[1100,768],[650,800]]){
  window.setSize(width,height);
  await new Promise(r=>setTimeout(r,120));
  geometry.push(await js(`(() => {
   const rect = selector => document.querySelector(selector).getBoundingClientRect();
   const nav = rect('.release-navigation'), detail = rect('.release-workspace'), aside = rect('.release-inspector');
   const terminal = rect('.release-terminal');
   const release = document.querySelector('.release-body');
   return {width:innerWidth,scroll:document.body.scrollWidth,
    releaseWidth:release.clientWidth,releaseScroll:release.scrollWidth,
    columns:nav.right <= detail.left+1 && detail.right <= aside.left+1 && aside.width > 0,
    stacked:nav.bottom <= detail.top+1 && detail.bottom <= aside.top+1 && aside.height > 0,
    terminalWithinDetail:terminal.top >= detail.top && terminal.bottom <= detail.bottom+1};
  })()`));
 }
 assert(geometry.slice(0,3).every(g=>g.width===g.scroll),JSON.stringify(geometry));
 assert(geometry.slice(0,3).every(g=>g.columns),JSON.stringify(geometry));
 const narrow=geometry.at(-1);
 assert(narrow.stacked && narrow.terminalWithinDetail && narrow.releaseWidth===narrow.releaseScroll,JSON.stringify(geometry));
 console.log('check reached');checks.push('three desktop viewports and one stacked narrow viewport');assert.equal(errors.length,0,errors.join('\n'));const report={ok:true,checks,geometry,errors,runtime_root:runtimeRoot,bundled_lazygit:flag('--lazygit')};await writeFile(join(evidence,'release-electron.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}catch(e){console.error(e.stack,errors);if(window)await window.capturePage().then(image=>writeFile(join(evidence,'release-failure.png'),image.toPNG()));failed=true;}finally{clearTimeout(deadline);await c?.close();window?.destroy();await rm(base,{recursive:true,force:true});app.exit(failed?1:0);}

}).catch(e=>{console.error(e);app.exit(1);});
