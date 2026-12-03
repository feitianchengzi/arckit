import {app,BrowserWindow} from 'electron';
import {mkdtemp,rm,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const root=await mkdtemp(join(tmpdir(),'chat-association-'));
const output=process.env.ARCORBIT_EVIDENCE_DIR?resolve(process.env.ARCORBIT_EVIDENCE_DIR):await mkdtemp(join(tmpdir(),'chat-association-evidence-'));
await mkdir(output,{recursive:true});app.setPath('userData',root);app.disableHardwareAcceleration();
app.whenReady().then(async()=>{
const win=new BrowserWindow({show:false,width:1200,height:900,webPreferences:{contextIsolation:true,sandbox:false}});
try{
 await win.loadFile(join(dirname(fileURLToPath(import.meta.url)),'../../desktop/renderer/index.html'));
 await win.webContents.executeJavaScript(`(async()=>{
 document.querySelectorAll('.app-view').forEach(x=>x.style.display='none');
 const view=document.getElementById('chatView');document.body.replaceChildren(view);view.style.cssText='display:block;position:fixed;inset:0;background:var(--semantic-surface);z-index:9999';
 const {createChatNativeSurface}=await import('./chat-native-surface.mjs');
 const {createChatWorkSurface}=await import('./chat-work-surface.mjs');
 window.associationState={configuration:{},native_context:{capability:null,refs:[]},draft:'',auto_associate_task:true};window.associationSession=null;
 const coordinator={getState:()=>associationState,setAutoAssociateTask:v=>associationState.auto_associate_task=v};
 const getSession=()=>associationSession;
 window.associationSurface=createChatNativeSurface({api:{chatNativeCatalog:async()=>({tasks:[],capabilities:[],skills:[]})},coordinator,getProject:()=>({id:'P'}),getSession,render:()=>associationSurface.render(),performAction:fn=>fn(),closeList(){}});associationSurface.render();
 createChatWorkSurface({api:{},coordinator,getSession,render(){}}).render();
 })()`);
 const results=[];
 for(const width of [1200,900,640]){
  win.setSize(width,800);await new Promise(r=>setTimeout(r,100));
  const autoBounds=await win.webContents.executeJavaScript(`(()=>{const a=document.querySelector('#chatAutoControls [data-auto]').getBoundingClientRect(),s=document.getElementById('chatSendButton').getBoundingClientRect();return {x:a.x,right:a.right,bottom:a.bottom,sendX:s.x,sendY:s.y}})()`);
  assert.ok(autoBounds.x>=0&&autoBounds.right<=width);assert.ok(autoBounds.right<=autoBounds.sendX||autoBounds.bottom<=autoBounds.sendY);
  const r=await win.webContents.executeJavaScript(`(()=>{const label=document.querySelector('.chat-task-association'),input=label.querySelector('input'),a=label.getBoundingClientRect(),send=document.getElementById('chatSendButton').getBoundingClientRect();return {width:innerWidth,checked:input.checked,label:{x:a.x,y:a.y,right:a.right,bottom:a.bottom,width:a.width,height:a.height},send:{x:send.x,y:send.y,right:send.right,bottom:send.bottom},font:getComputedStyle(label).fontSize}})()`);
  assert.equal(r.checked,true);assert.ok(r.label.width>60&&r.label.height>0);assert.ok(r.label.x>=0&&r.label.right<=width);assert.ok(r.label.right<=r.send.x||r.label.bottom<=r.send.y);results.push(r);
  await writeFile(join(output,'production-'+width+'.png'),(await win.webContents.capturePage()).toPNG());
 }
 const behavior=await win.webContents.executeJavaScript(`(()=>{const label=document.querySelector('.chat-task-association'),input=label.querySelector('input');input.click();const off=!associationState.auto_associate_task;associationState.sending=true;associationSurface.render();const disabled=input.disabled;associationState.sending=false;associationSession={id:'S'};associationSurface.render();const visible=!label.hidden;associationSession.task_id='T';associationSurface.render();return {off,disabled,visible,hidden:getComputedStyle(label).display==='none'}})()`);
 assert.deepEqual(behavior,{off:true,disabled:true,visible:true,hidden:true});console.log(JSON.stringify({output,results,behavior}));
}finally{win.destroy();await rm(root,{recursive:true,force:true});}
app.exit(0);
}).catch(error=>{console.error(error);app.exit(1)});
