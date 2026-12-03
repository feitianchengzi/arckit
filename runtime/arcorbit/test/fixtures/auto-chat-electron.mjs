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
    return {target,visible,shared:composer===document.querySelector('#chatInput'),calls:await window.arckitDesktop.getTestCalls()};
  })()`);
  assert.equal(result.target,'recovery1');assert.ok(result.visible && result.shared);
  const send=result.calls.find(([name])=>name==='sendChatMessage');
  assert.equal(send?.[1].session_id,'CHAT-W-11');
  assert.equal(send[1].text,'为什么停了？');
  assert.deepEqual(result.calls.filter(([name])=>name==='chatNativeOpen').map(([,input])=>input.task_id),['W-RUNNING','W-11']);
} catch(error){console.error(error);process.exitCode=1;}
finally{win.destroy();await rm(root,{recursive:true,force:true,maxRetries:4});app.exit(process.exitCode||0);}
});
