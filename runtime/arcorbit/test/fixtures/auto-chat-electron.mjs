import assert from 'node:assert/strict';
import {app,BrowserWindow} from 'electron';
import {rm} from 'node:fs/promises';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=mkdtempSync(join(tmpdir(),'auto-chat-ui-'));
app.setPath('userData',root);
app.disableHardwareAcceleration();
app.on('window-all-closed',()=>{});
app.whenReady().then(async()=>{
const win=new BrowserWindow({show:false,width:1280,height:800,webPreferences:{preload:fileURLToPath(new URL('organization-center-preload.cjs',import.meta.url)),sandbox:false}});
try {
  await win.loadFile(fileURLToPath(new URL('../../desktop/renderer/index.html',import.meta.url)));
  const result=await win.webContents.executeJavaScript(`(async()=>{
    const until=async f=>{for(let i=0;i<120;i++){if(f())return;await new Promise(r=>setTimeout(r,50));}throw Error('UI did not update: '+f)};
    await until(()=>document.querySelector('#accountName').textContent.includes('Glare'));
    document.querySelector('[data-page="command"]').click();
    const rows=['W-RUNNING','W-11'].map((task_id,i)=>({task_id,execution_id:'exec'+i,project_id:'11',local_project_id:'local-11',phase:'recovery',task_title:'Task '+i}));
    await window.arckitDesktop.setTestActiveExecutions(rows);
    await window.arckitDesktop.setTestRecoveryItems(rows.map((row,i)=>({...row,id:'recovery'+i,type:'start_failed',message:'reason '+i,actions:['retry_start']})));
    await window.arckitDesktop.emitTestAutomationEvent();
    await until(()=>document.querySelector('#openRecoveryButton'));
    document.querySelector('#openRecoveryButton').click();
    await until(()=>document.querySelector('#autoChatQuestion').textContent==='reason 0');
    const project=document.querySelector('#autoChatProject');
    if(project.value!=='11')throw Error('Wrong initial project');
    project.value='12';project.dispatchEvent(new Event('change'));
    await until(()=>document.querySelector('#autoChatRows').textContent.includes('当前项目暂无执行记录'));
    project.value='11';project.dispatchEvent(new Event('change'));
    await until(()=>document.querySelector('[data-auto-chat-key="exec1"]'));
    document.querySelector('[data-auto-chat-key="exec1"]').click();
    await until(()=>document.querySelector('#autoChatQuestion').textContent==='reason 1');
    const composer=document.querySelector('#chatInput');
    document.querySelector('#autoChatFilter').click();
    await until(()=>document.querySelectorAll('#autoChatRows button').length===2);
    composer.value='为什么停了？';composer.dispatchEvent(new Event('input',{bubbles:true}));
    document.querySelector('#chatSendButton').click();
    for(let i=0;i<100;i++){
      const calls=await window.arckitDesktop.getTestCalls();
      if(calls.some(([name])=>name==='sendChatMessage'))break;
      await new Promise(r=>setTimeout(r,30));
    }
    const target=document.querySelector('#autoChatRecovery [data-recovery-id]').dataset.recoveryId;
    const visible=composer.getBoundingClientRect().width>0;
    document.querySelector('[data-page="chat"]').click();
    await until(()=>!document.querySelector('#chatView').classList.contains('auto-chat'));

    const set=document.querySelector('#worksetSelect');
    const scope=document.querySelector('#productScopeSelect');
    scope.value='11';
    scope.dispatchEvent(new Event('change'));
    await until(()=>scope.value==='11');
    const outside={task_id:'T-21',execution_id:'exec-outside',project_id:'21',phase:'running',task_title:'Outside Workset task'};
    await window.arckitDesktop.setTestActiveExecutions([outside,...rows]);
    await window.arckitDesktop.emitTestAutomationEvent();
    await until(()=>document.querySelector('[data-global-task="T-21"]'));
    const openOutsideChat=()=>{
      document.querySelector('#globalRuntimeMenu').open=true;
      document.querySelector('[data-global-task="T-21"]').click();
    };
    openOutsideChat();
    const transcript=document.querySelector('#chatTranscript');
    await until(()=>transcript.textContent.includes('Outside Workset transcript'));
    for(let i=0;i<100;i++){
      const calls=await window.arckitDesktop.getTestCalls();
      if(calls.some(([name,input])=>name==='chatSnapshot' && input.session_id==='CHAT-T-21'))break;
      await new Promise(r=>setTimeout(r,30));
    }
    await new Promise(r=>setTimeout(r,80));
    const direct={
      workset:set.value,scope:scope.value,title:document.querySelector('#chatTitle').textContent,
      project:document.querySelector('#chatWorkspaceFixedLabel').textContent,
      transcript:transcript.textContent.includes('Outside Workset transcript'),
      scopedList:!document.querySelector('[data-chat-project-group="local-21"]'),
      menuClosed:!document.querySelector('#globalRuntimeMenu').open,
      standardChat:!document.querySelector('#chatView').classList.contains('auto-chat')
    };
    await until(()=>document.querySelector('#chatAutoBadge').textContent==='1');
    document.querySelector('#chatSidebarAuto').click();
    await until(()=>document.querySelector('#chatAutoPanel #autoChatFacts').textContent.includes('exec') ||
      document.querySelector('#chatAutoHistorySelect').options.length===2);
    const history=document.querySelector('#chatAutoHistorySelect');
    history.value='older';history.dispatchEvent(new Event('change'));
    await until(()=>document.querySelector('#chatAutoPanel #autoChatFacts').textContent.includes('Historical step'));
    document.querySelector('#autoChatEvidence').open=true;
    await until(()=>document.querySelector('#autoChatEvidenceBody').textContent.includes('当前 Run 与证据'));
    document.querySelector('#chatAutoPanel [data-decision-review]').click();
    await until(()=>document.querySelector('.chat-brief-revisions[open]').textContent.includes('Review history option'));
    document.querySelector('.chat-brief-revisions[open]').close();
    document.querySelector('#chatSidebarConsultation').click();
    await until(()=>document.querySelector('#chatConsultationPanel').textContent.includes('Inbox request'));
    await until(()=>document.querySelector('#chatConsultationBadge').textContent==='1');
    document.querySelector('#chatDetailsClose').click();
    if(document.querySelector('#chatDetailsBadge').textContent!=='2')throw Error('Folded inspector lost its attention badge');
    document.querySelector('#chatDetailsToggle').click();
    await until(()=>document.querySelector('#chatSidebarAuto').getAttribute('aria-pressed')==='true');
    const left=document.querySelector('#chatSessionsToggle'),right=document.querySelector('#chatDetailsToggle');
    if(left.closest('header')||right.closest('header'))throw Error('Panel controls still in the title bar');
    document.querySelector('#chatSessionsClose').click();
    if(getComputedStyle(left).display==='none'||document.activeElement!==left)throw Error('Desktop left rail not focusable after collapse');
    left.click();
    if(document.activeElement.id!=='chatSessionsClose'||getComputedStyle(right).display!=='none')throw Error('Left restore affected right panel');
    await window.arcorbitChatFiles.openDocument({key:'diff:fixture',path:'fixture.txt',render:()=>'<p>Fixture diff</p>'});
    if(!window.arcorbitChatFiles.fileActive())throw Error('Fixture file tab did not open');
    scope.value='all';
    scope.dispatchEvent(new Event('change'));
    await until(()=>!transcript.textContent.includes('Outside Workset transcript'));
    return {target,visible,direct,shared:composer===document.querySelector('#chatInput')};
  })()`);
  win.setContentSize(390,800);
  const narrow=await win.webContents.executeJavaScript(`(async()=>{
    await new Promise(resolve=>setTimeout(resolve,100));
    const left=document.querySelector('#chatSessionsToggle'),right=document.querySelector('#chatDetailsToggle');
    const title=document.querySelector('.chat-header'),project=document.querySelector('#chatWorkspaceLabel');
    if(title.getBoundingClientRect().height!==64||project.getBoundingClientRect().width>136||document.documentElement.scrollWidth>innerWidth)throw Error('Chat header overflowed at narrow width');
    left.click();
    if(!document.querySelector('.chat-main').inert||document.activeElement.id!=='chatSessionsClose')throw Error('Left panel did not open');
    right.click();
    if(document.querySelector('.chat-main').inert||document.activeElement.id!=='chatDetailsClose')throw Error('Right panel did not restore focus and release the left drawer');
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
    if(document.activeElement!==right||getComputedStyle(right).display==='none')throw Error('Right panel did not restore its rail focus');
    document.querySelector('#globalRuntimeMenu').open=true;
    document.querySelector('[data-global-task="T-21"]').click();
    const transcript=document.querySelector('#chatTranscript');
    const fileTab=()=>document.querySelector('[data-chat-file="tab"][data-path="diff:fixture"]');
    for(let i=0;i<120;i++){
      if(transcript.textContent.includes('Outside Workset transcript') && fileTab())break;
      await new Promise(r=>setTimeout(r,50));
    }
    return {
      narrow:matchMedia('(max-width: 760px)').matches,
      workset:document.querySelector('#worksetSelect').value,
      scope:document.querySelector('#productScopeSelect').value,
      chatOverFile:transcript.textContent.includes('Outside Workset transcript') && !!fileTab() && !window.arcorbitChatFiles.fileActive(),
      chatUsable:!document.body.classList.contains('chat-sessions-open')
        && !document.querySelector('#chatView .chat-main').inert && !document.querySelector('#chatInput').disabled,
      calls:await window.arckitDesktop.getTestCalls()
    };
  })()`);
  assert.equal(result.target,'recovery1');assert.ok(result.visible && result.shared);
  const {calls,...narrowResult}=narrow;
  const send=calls.find(([name])=>name==='sendChatMessage');
  assert.equal(send?.[1].session_id,'CHAT-W-11');
  assert.equal(send[1].text,'为什么停了？');
  assert.deepEqual(calls.filter(([name])=>name==='chatNativeOpen').map(([,input])=>[input.task_id,input.project_id]),[
    ['W-RUNNING','local-11'],['W-11','local-11'],['T-21','local-21'],['T-21','local-21']
  ]);
  assert.ok(calls.some(([name,input])=>name==='chatSnapshot' && input.session_id==='CHAT-T-21'));
  assert.equal(calls.some(([name])=>name==='setActiveWorkset'),false);
  assert.deepEqual(narrowResult,{narrow:true,workset:'WORKSET-DEFAULT',scope:'all',chatOverFile:true,chatUsable:true});
  assert.deepEqual(result.direct,{
    workset:'WORKSET-DEFAULT',scope:'11',title:'Outside Workset Chat',project:'Personal Lab Local',
    transcript:true,scopedList:true,menuClosed:true,standardChat:true
  });
} catch(error){console.error(error);process.exitCode=1;}
finally{win.destroy();await rm(root,{recursive:true,force:true,maxRetries:4});app.exit(process.exitCode||0);}
});
