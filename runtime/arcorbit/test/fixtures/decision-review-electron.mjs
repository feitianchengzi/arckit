import {app,BrowserWindow} from 'electron';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const base=await mkdtemp(join(tmpdir(),'decision-native-'));
const out=process.env.ARCORBIT_TEST_OUTPUT||await mkdtemp(join(tmpdir(),'decision-evidence-'));
app.setPath('userData',join(base,'profile'));app.disableHardwareAcceleration();
app.whenReady().then(async()=>{
const win=new BrowserWindow({show:false,width:1000,height:850,webPreferences:{contextIsolation:true,sandbox:true}});
try{
 const moduleURL=new URL('../../desktop/renderer/decision-review.mjs',import.meta.url).href;
 const styles=['visual-tokens.css','styles.css','product.css','visual-system.css','chat-native.css'].map(name=>`<link rel="stylesheet" href="${new URL('../../desktop/renderer/'+name,import.meta.url).href}">`).join('');
 const record={id:'d',revision:1,reason:'选择本地缓存实现',execution_status:'adopted',review_status:'pending',options:[{id:'a',label:'方案 A',description:'内存缓存'},{id:'b',label:'方案 B',description:'文件缓存'}],recommended_option:'a',selected_option:'a',rationale:'可隔离验证',authorization_basis:'用户允许本地实现与验证',assumptions:[],missing_information:[],evidence:[],impact:'缓存模块',correction:'替换实现并重跑验证',feedback:[]};
 await writeFile(join(base,'index.html'),`<!doctype html><html><head><meta charset="utf-8">${styles}</head><body><button id="open">查看决策</button><script type="module">import {createDecisionReview} from '${moduleURL}'; const record=${JSON.stringify(record)};window.calls=[];window.view=createDecisionReview({api:{projectWorkbenchCommand:async(action,input)=>{calls.push({action,input});return {...record,revision:2,review_status:'changes_requested',feedback:[{kind:'change',option_id:'b',status:'pending'}]};}}});document.querySelector('#open').onclick=()=>view.open('t',[record],document.querySelector('#open'));window.ready=true;</script></body></html>`);
 await win.loadFile(join(base,'index.html'));
 const js=s=>win.webContents.executeJavaScript(s);
 assert.equal(await js('window.ready'),true);
 await js("document.querySelector('#open').click()");
 assert.equal(await js("document.querySelector('dialog').matches(':modal')"),true);
 await js("const form=document.querySelector('[data-feedback]');form.elements.kind.value='change';form.elements.option_id.value='b';form.requestSubmit()");
 await new Promise(r=>setTimeout(r,100));
 assert.equal(await js('calls[0].input.input.input.option_id'),'b');
 assert.match(await js("document.querySelector('dialog').textContent"),/改选 方案 B/);
 assert.equal(await js("document.activeElement===document.querySelector('[data-feedback] button')"),true);
 await mkdir(out,{recursive:true});await writeFile(join(out,'review.png'),(await win.webContents.capturePage()).toPNG());
 await js("document.querySelector('dialog > form button').click()");
 assert.equal(await js("document.querySelector('dialog').open"),false);
 assert.equal(await js("document.activeElement.id"),'open');
 console.log(JSON.stringify({status:'passed',checks:['native modal','form submission','refresh','focus restoration'],screenshot:join(out,'review.png')}));
}finally{win.destroy();await rm(base,{recursive:true,force:true});app.quit();}

}).catch(error=>{console.error(error);app.exit(1);});
