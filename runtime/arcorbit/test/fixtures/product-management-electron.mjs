import { app,BrowserWindow,ipcMain } from 'electron';
import { fileURLToPath } from 'node:url';
import { dirname,join } from 'node:path';
import { mkdtemp,mkdir,rm,writeFile,readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as protocol from '../../../../definition/skills/arckit-product-assets/scripts/product-assets.mjs';
import { runProductCommand } from '../../src/product-git.mjs';
import { createProductCoordinator } from '../../src/product-coordinator.mjs';
const here=dirname(fileURLToPath(import.meta.url));
const evidenceDir=process.env.ARCORBIT_EVIDENCE_DIR || await mkdtemp(join(tmpdir(),'arcorbit-product-evidence-'));await mkdir(evidenceDir,{recursive:true});
const root=await mkdtemp(join(tmpdir(),'arcorbit-product-ui-'));app.setPath('userData',join(root,'electron'));process.env.ARCORBIT_PRODUCT_FIXTURE='1';
app.whenReady().then(async()=>{const errors=[];let product;
try {
 const material=join(root,'demo');await mkdir(material);await writeFile(join(material,'README.md'),'Prototype for creative people');
 const platform={projects:[],organizations:[{id:'31',name:'飞天橙子'}],active_workset:{id:'current',project_ids:[]},errors:[]};
 product=createProductCoordinator({runCommand:async(bin,args,options)=>{if(bin==='gh')throw new Error('No test GitHub account');return runProductCommand(bin,args,options);},dataDir:join(root,'products'),protocol,getPlatform:async()=>structuredClone(platform),getAccountScope:async()=> 'fixture:user',getSettings:async()=>({}),getCodexExecutable:()=> 'codex',
 executePlatform:async(_action,input)=>{const r={id:'11',name:input.name,git_url:input.git_url};platform.projects.push(r);return r;},bindWorkspace:async(id,path)=>{platform.projects.find(p=>p.id===id).local_project_path=path;platform.active_workset.project_ids=[id];},
 createAdapter:()=>({async *runTurn({options}){await options.onThreadBound({threadId:'IDEA-THREAD'});yield {type:'codex.turn.started',turn_id:'IDEA-TURN'};const p=await options.dynamicToolProvider({tool:'product_context',arguments:{}});if(p.approved_digest)await options.dynamicToolProvider({tool:'product_execute',arguments:{approved_digest:p.approved_digest}});else await options.dynamicToolProvider({tool:'product_propose',arguments:{revision:p.record.revision,patch:{description:'帮助创意同学正式管理 Demo'},plan:{mode:'create',name:'Demo',organization_id:p.intake_organization_id||'',repository:'existing',git_url:'https://github.com/example/demo',directory:'material'},reason:'已准备接入建议'}});yield {type:'codex.item.completed',params:{item:{type:'agentMessage',id:'reply',text:'建议已经准备好，请在左侧审阅。'}}};yield {type:'codex.turn.completed',turn:{status:'completed'}};},async interrupt(){},close(){}})
 });
 ipcMain.handle('fixture:product-snapshot',(_e,input={})=>input.refresh?product.refresh():product.snapshot());
 ipcMain.handle('fixture:product-detail',(_e,id)=>product.detail(id));ipcMain.handle('fixture:product-command',(_e,a,i)=>product.command(a,i));ipcMain.handle('fixture:product-chat',(_e,i)=>product.chatAction(i));ipcMain.handle('fixture:product-pick',(_e,i={})=>i.id?product.chooseMaterial(i.id,material):product.command('create',{material_path:material,organization_id:i.organization_id}));
 const window=new BrowserWindow({show:false,width:1440,height:1000,webPreferences:{preload:join(here,'organization-center-preload.cjs'),contextIsolation:true,sandbox:false}});
 const stopProductEvents=product.onEvent(event=>window.webContents.send('fixture:product-event',event));
 window.webContents.on('console-message',(_e,level,message)=>{if(level>=2)errors.push(message);});
 await window.loadFile(join(here,'../../desktop/renderer/index.html'));
 await window.webContents.executeJavaScript(`(async()=>{await new Promise(r=>setTimeout(r,500));document.querySelector('[data-new-product-idea="31"]').click();await new Promise(r=>setTimeout(r,100));})()`);
 await window.capturePage().then(image=>writeFile(join(evidenceDir,'idea-start.png'),image.toPNG()));
 const result=await window.webContents.executeJavaScript(`(async()=>{
  const wait=async(fn,label)=>{for(let i=0;i<150;i++){if(fn())return;await new Promise(r=>setTimeout(r,30));}throw new Error('Timeout: '+label);};
  const click=s=>{const e=document.querySelector(s);if(!e)throw new Error('Missing '+s);e.click();};
  const input=(s,v)=>{const e=document.querySelector(s);e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}));};
  await wait(()=>document.querySelector('#desktopShell')?.classList.contains('hidden')===false || document.querySelector('[data-page="idea"]'),'app');
  await new Promise(r=>setTimeout(r,200));click('[data-new-product-idea="31"]');
  await wait(()=>!document.querySelector('#ideaStart').classList.contains('hidden'),'start');
  const startingOrganization=document.querySelector('#ideaStatus').textContent;
  if(!startingOrganization.includes('飞天橙子'))throw new Error('New Idea is missing the selected organization');
  click('#ideaBlank');
  await wait(()=>document.querySelector('[data-idea-menu]')&&document.querySelector('#ideaEditor [data-field="description"]'),'blank draft');
  const deletedDraftId=document.querySelector('[data-idea-menu]').dataset.ideaMenu;
  const draftEditKey='arcorbit:product-editor:'+deletedDraftId;
  input('#ideaEditor [data-field="description"]','Unsaved edit in deleted Idea');
  const confirm=window.confirm;
  let confirmation='',allowDelete=false;
  window.confirm=message=>{confirmation=message;return allowDelete;};
  const menu='[data-idea-menu="'+deletedDraftId+'"]';
  const remove='[data-delete-idea="'+deletedDraftId+'"]';
  click(menu);
  if(!document.querySelector(remove).parentElement.matches(':popover-open'))throw new Error('Draft menu did not open');
  if(document.activeElement!==document.querySelector(remove))throw new Error('Draft action did not receive focus');
  click(remove);
  if(!confirmation.includes('新的 Idea')||!confirmation.includes('Agent 对话'))throw new Error('Deletion confirmation lacks the Idea name and scope');
  if(!document.querySelector(menu)||!localStorage.getItem(draftEditKey))throw new Error('Cancel should keep the draft and unsaved edit');
  if(document.activeElement!==document.querySelector(menu))throw new Error('Cancel should restore focus');
  allowDelete=true;
  click(menu);click(remove);
  await wait(()=>!document.querySelector(menu)&&document.querySelector('#ideaBody').classList.contains('hidden'),'local draft removed and editor closed');
  if(localStorage.getItem(draftEditKey))throw new Error('Deleted Idea still has an editor draft');
  window.confirm=confirm;
  click('[data-new-product-idea="31"]');
  await wait(()=>!document.querySelector('#ideaStart').classList.contains('hidden'),'start after deletion');
  click('#ideaFolder');
  await wait(()=>document.querySelector('#ideaEditor [data-product-action="review-save"]')&&!document.querySelector('#ideaEditor [data-product-action="review-save"]').disabled,'auto analysis');
  await wait(()=>document.querySelector('#ideaBody #ideaChatInput')?.offsetWidth>0,'Idea editor conversation');
  const before=document.querySelector('#ideaEditor [data-field="description"]').value;
  if(document.querySelector('#ideaEditor [data-field="plan.organization_id"]').value!=='31')throw new Error('Missing organization in the proposed plan');
  input('#ideaEditor [data-field="description"]','帮助创意同学正式管理 Demo');click('#ideaEditor [data-product-action="review-save"]');
  await wait(()=>document.querySelector('#ideaEditor [data-product-action="approve-agent"]'),'saved');
  click('#ideaEditor [data-product-action="approve-agent"]');click('#ideaEditor [data-product-action="confirm-agent"]');
  await wait(()=>document.querySelector('#ideaStatus').textContent.includes('已录入'),'formal intake');
  const status=document.querySelector('#ideaStatus').textContent;
  const text=document.querySelector('#ideaTranscript').textContent;
  click('#ideaEditor [data-product-action="detail"]');await wait(()=>document.querySelector('#productDetailHost [data-tab="relations"]'),'detail');
  const detail=document.querySelector('#productDetailHost').textContent;
  click('[data-page="idea"]');await wait(()=>document.querySelector('#ideaEditor').textContent.includes('已纳入产品管理'),'recovered product Idea');
  const reopenedIdea=document.querySelector('#ideaEditor').textContent;
  if(document.querySelector('[data-idea-menu]'))throw new Error('Formal Idea must not have a local draft deletion menu');
  return {before,status,text,detail,reopenedIdea,deletedDraftId,confirmation,bodyOverflow:document.body.scrollWidth>innerWidth};
 })()`);
 const records=await product.refresh();const files=await protocol.readRecord(material);
 if(records.records.some(record=>record.id===result.deletedDraftId))throw new Error('Deleted draft remains in the product catalog');
 if((await readFile(join(material,'README.md'),'utf8'))!=='Prototype for creative people')throw new Error('Source material changed');
 await window.webContents.executeJavaScript(`document.querySelector('[data-page="idea"]').click()`);
 await window.capturePage().then(image=>writeFile(join(evidenceDir,'idea-production.png'),image.toPNG()));
 // Drop the deletion event to reproduce an exit before the renderer clears its editor cache.
 stopProductEvents();
 const stale=await product.command('create',{name:'Interrupted draft cleanup'});
 const staleKey=JSON.stringify('arcorbit:product-editor:'+stale.id);
 await window.webContents.executeJavaScript(`localStorage.setItem(${staleKey},'retired editor cache')`);
 await product.command('deleteDraft',{id:stale.id});
 if(!await window.webContents.executeJavaScript(`Boolean(localStorage.getItem(${staleKey}))`))throw new Error('Fixture did not leave a stale editor cache');
 await window.loadFile(join(here,'../../desktop/renderer/index.html'));
 for(let i=0;i<100;i++){
  if(!(await product.snapshot()).deleted_draft_ids.includes(stale.id))break;
  await new Promise(resolve=>setTimeout(resolve,30));
 }
 if((await product.snapshot()).deleted_draft_ids.includes(stale.id) ||
    await window.webContents.executeJavaScript(`Boolean(localStorage.getItem(${staleKey}))`))throw new Error('Reload did not finish interrupted editor cleanup');
 result.interruptedEditorCleanupRecovered=true;
 process.stdout.write(JSON.stringify({result,formal_count:records.ideas.filter(p=>p.kind==='formal').length,stored_idea:Boolean(files?.idea),errors}));window.destroy();
} catch(e){process.stderr.write(e.stack+'\n');process.exitCode=1;}finally{await product?.close();await rm(root,{recursive:true,force:true});app.quit();}
});
