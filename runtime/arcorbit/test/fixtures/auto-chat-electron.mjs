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

    const selectedProduct=()=>document.querySelector('[data-workspace-product][aria-current=true]')?.dataset.workspaceProduct;
    const outside={task_id:'T-21',execution_id:'exec-outside',project_id:'21',phase:'running',task_title:'Outside Workset task'};
    await window.arckitDesktop.setTestActiveExecutions([outside,...rows]);
    await window.arckitDesktop.emitTestAutomationEvent();
    await until(()=>document.querySelector('[data-global-task="T-21"]'));
    const openOutsideChat=()=>{
      document.querySelector('#globalRuntimeMenu').open=true;
      document.querySelector('[data-global-task="T-21"]').click();
    };
    const projectGroups=()=>[...document.querySelectorAll('[data-chat-project-group]')].map(el=>el.dataset.chatProjectGroup).sort().join(',');
    const beforeOpen=projectGroups();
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
      scope:selectedProduct(),title:document.querySelector('#chatTitle').textContent,
      project:document.querySelector('#chatWorkspaceFixedLabel').textContent,
      transcript:transcript.textContent.includes('Outside Workset transcript'),
      scopedList:beforeOpen===projectGroups(),
      menuClosed:!document.querySelector('#globalRuntimeMenu').open,
      standardChat:!document.querySelector('#chatView').classList.contains('auto-chat')
    };
    await until(()=>document.querySelector('#chatAutoBadge').textContent==='1');
    const q=s=>document.querySelector(s);
    await until(()=>q('#conversationRequests').textContent.includes('Linked request'));
    if(q('#conversationRequests').textContent.includes('Inbox request'))throw Error('unrelated request in overview');
    if(!q('#conversationOverview').offsetWidth || q('#chatDetailsPanel .chat-sidebar-tabs'))throw Error('expected a single overview');
    q('#chatSidebarAuto').click();
    await until(()=>q('#conversationRows [data-id=older]')?.offsetWidth);
    if(!q('#chatInput').offsetWidth)throw Error('history list replaced conversation');
    q('#conversationRows [data-id=older]').click();
    if(q('#chatInput').offsetWidth || !q('.chat-main #chatAutoPanel').offsetHeight)throw Error('missing central execution');
    q('#conversationBack').click();
    await until(()=>document.querySelector('#chatAutoPanel #autoChatFacts').textContent.includes('Historical step'));
    document.querySelector('#autoChatEvidence').open=true;
    await until(()=>document.querySelector('#autoChatEvidenceBody').textContent.includes('当前 Run 与证据'));
    document.querySelector('#chatAutoPanel [data-decision-review]').click();
    await until(()=>document.querySelector('.chat-brief-revisions[open]').textContent.includes('Review history option'));
    document.querySelector('.chat-brief-revisions[open]').close();
    const detailCount=()=>document.querySelectorAll('[data-chat-file=object]').length;
    q('[data-chat-file=object-retain][data-path="auto:older"]').click();
    q('#conversationTask [data-overview=task]').click();
    if(detailCount()!==2 || !q('[data-chat-file=object][data-path^="task:"]'))throw Error('pinned Auto should coexist with task');
    q('#chatSidebarConsultation').click();
    await until(()=>q('#conversationRows').textContent.includes('Inbox request'));
    q('#conversationRows [data-overview=request]').click();
    await until(()=>q('.chat-main #chatConsultationPanel').textContent.includes('Fixture response'));
    q('#conversationBack').click();
    q('[data-chat-file=object][data-path="auto:older"]').click();
    await until(()=>q('#chatAutoPanel #autoChatFacts').textContent.includes('Historical step'));
    if(detailCount()!==2 || !q('[data-chat-file=object][data-path^="request:"]'))throw Error('request should replace task and survive pinned Auto selection');
    q('[data-chat-file=object-retain][data-path="auto:older"]').click();
    if(detailCount()!==1 || !q('[data-chat-file=object][data-path="auto:older"]'))throw Error('unpinned Auto should replace request');
    q('[data-chat-file=object-close][data-path="auto:older"]').click();
    await until(()=>q('#chatInput').offsetWidth);

    await until(()=>document.querySelector('#chatConsultationBadge').textContent==='1');
    document.querySelector('#chatDetailsClose').click();
    if(document.querySelector('#chatDetailsBadge').textContent!=='2')throw Error('Folded inspector lost its attention badge');
    document.querySelector('#chatDetailsToggle').click();
    await until(()=>document.querySelector('#conversationOverview').offsetWidth>0);
    const left=document.querySelector('#chatSessionsToggle'),right=document.querySelector('#chatDetailsToggle');
    if(left.closest('header')||right.closest('header'))throw Error('Panel controls still in the title bar');
    document.querySelector('#chatSessionsClose').click();
    if(getComputedStyle(left).display==='none'||document.activeElement!==left)throw Error('Desktop left rail not focusable after collapse');
    left.click();
    if(document.activeElement.id!=='chatSessionsClose'||getComputedStyle(right).display!=='none')throw Error('Left restore affected right panel');
    await window.arcorbitChatFiles.openDocument({key:'diff:fixture',path:'fixture.txt',render:()=>'<p>Fixture diff</p>'});
    if(!window.arcorbitChatFiles.fileActive())throw Error('Fixture file tab did not open');
    q('#newChatButton').click();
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
      scope:document.querySelector('[data-workspace-product][aria-current=true]')?.dataset.workspaceProduct,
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
  assert.deepEqual(narrowResult,{narrow:true,scope:'all',chatOverFile:true,chatUsable:true});
  assert.deepEqual(result.direct,{
    scope:'all',title:'Outside Workset Chat',project:'Personal Lab Local',
    transcript:true,scopedList:true,menuClosed:true,standardChat:true
  });

  await win.webContents.executeJavaScript(`(async()=>{
    const until = async predicate => {
      for (let n = 0; n < 100; n++) {
        if (predicate()) return;
        await new Promise(resolve => setTimeout(resolve, 40));
      }
      throw Error('Conversation execution UI did not update: ' + predicate);
    };
    const q = selector => document.querySelector(selector);
    const api = window.arckitDesktop;
    const row = () => [...document.querySelectorAll('.runtime-execution-row')]
      .find(item => item.querySelector('strong').textContent === 'Tracked outside project');
    const setTurn = async (id, status) => api.setTestConversationExecution({
      id: 'CHAT-TRACKED-21', projectId: 'local-21', title: 'Tracked outside project',
      message: 'Tracked execution result', turn: { id, status, started_at: id === 'first' ? '2026-12-03T00:00:00Z' : '2026-12-04T00:00:00Z' },
    });
    const selectedProduct = () => q('[data-workspace-product][aria-current=true]')?.dataset.workspaceProduct;
    await api.setTestRecoveryItems([]);
    await api.setTestActiveExecutions([]);
    await api.emitTestAutomationEvent();
    await setTurn('first', 'completed');
    await until(() => row()?.textContent.includes('已完成 · 待查看') && q('#globalRuntimeSummaryText').textContent === '运行空闲');
    if (q('#globalRuntimeSummary [data-conversation-execution-count]').hidden) throw Error('Compact control lost the idle attention badge');
    q('#globalRuntimeMenu').open = true;
    if (q('#runtimeOverviewPanel').hidden || !q('#automationEnabled')) throw Error('Original overview actions are unavailable');
    if (!q('#syncButton').offsetWidth) throw Error('Sync must be available alongside executions');
    const panel = q('#conversationExecutionsList').getBoundingClientRect();
    if (panel.left < 0 || panel.right > innerWidth || panel.height < 30) throw Error('Execution list does not fit a compact window');
    const listed = Boolean(q('[data-chat-session-id="CHAT-TRACKED-21"]'));
    row().querySelector('[data-execution-open]').click();
    await until(() => q('#chatTranscript').textContent.includes('Tracked execution result') && !q('#globalRuntimeMenu').open);
    if (selectedProduct() !== 'all' || Boolean(q('[data-chat-session-id="CHAT-TRACKED-21"]')) !== listed) throw Error('Tracking navigation changed the project filter');
    if (!row()?.textContent.includes('已完成') || row().textContent.includes('待查看')) throw Error('Viewing removed or failed to acknowledge the result');
    q('#globalRuntimeMenu').open = true;
    const more = row().querySelector('summary');
    more.click();
    await until(() => more.parentElement.open);
    const remove = row().querySelector('[data-execution-remove]');
    if (!remove.getBoundingClientRect().width) throw Error('Remove command is not visible');
    remove.focus();
    remove.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    if (more.parentElement.open || !q('#globalRuntimeMenu').open || document.activeElement !== more) throw Error('Escape did not dismiss only the row menu');
    more.click();
    row().querySelector('[data-execution-remove]').click();
    await until(() => !row());
    if (!q('#globalRuntimeMenu').open) throw Error('Removing a row dismissed the execution list');
    if (!q('#chatTranscript').textContent.includes('Tracked execution result')) throw Error('Removal changed the original Chat');
    await setTurn('first', 'failed');
    await new Promise(resolve => setTimeout(resolve, 100));
    if (row()) throw Error('Status change resurrected the removed execution');
    await setTurn('next', 'running');
    await until(() => row()?.textContent.includes('执行中'));
    const completed = {
      execution_id: 'tracked-auto', run_id: 'tracked-run', task_id: 'T-21', project_id: '21',
      local_project_id: 'local-21', session_id: 'CHAT-T-21', completed_at: '2026-12-03T23:00:00Z',
    };
    const autoRow = () => [...document.querySelectorAll('.runtime-execution-row')]
      .find(item => item.querySelector('strong').textContent === 'Outside Workset Chat');
    await api.setTestAutoCompletion({ ...completed, task_state: 'completed' });
    await until(() => autoRow()?.textContent.includes('待验收'));
    await api.setTestAutoCompletion({ ...completed, task_state: 'accepted' });
    await until(() => autoRow()?.textContent.includes('已完成 · 待查看') && !autoRow().textContent.includes('待验收'));
    for (let n = 0; n < 25; n++) {
      await api.setTestConversationExecution({
        id: 'TRACKED-' + n, projectId: 'local-11', title: 'Execution ' + n,
        turn: { id: 'test-' + n, status: 'running', started_at: new Date(Date.UTC(2026, 11, 1, n)).toISOString() },
      });
    }
    const list = q('#conversationExecutionsList');
    await until(() => list.querySelectorAll('.runtime-execution-row').length === 27);
    const projectRows = [...list.querySelectorAll('.runtime-execution-group')]
      .find(group => group.querySelector('h3').textContent === 'ArcOrbit Local');
    if (projectRows.querySelector('button strong').textContent !== 'Execution 24') throw Error('Newest entries are out of order');
    list.scrollTop = list.scrollHeight;
    if (list.scrollTop <= 0 || list.lastElementChild.getBoundingClientRect().bottom > list.getBoundingClientRect().bottom + 1) {
      throw Error('The full tracking list is not scrollable: ' + JSON.stringify({ top: list.scrollTop, height: list.clientHeight, scrollHeight: list.scrollHeight }));
    }
  })()`);
} catch(error){console.error(error);process.exitCode=1;}
finally{win.destroy();await rm(root,{recursive:true,force:true,maxRetries:4});app.exit(process.exitCode||0);}
});
