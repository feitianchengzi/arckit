import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHTML} from 'linkedom';
import {createReleaseSurface} from '../desktop/renderer/release-surface.mjs';

test('Release projects the product selection and ignores late results from the previous product',async t=>{
 const {window,document}=parseHTML('<html><body><section id="releaseView"></section></body></html>');
 const prior=Object.fromEntries(['window','document','requestAnimationFrame','cancelAnimationFrame'].map(k=>[k,globalThis[k]]));
 Object.assign(globalThis,{window,document,requestAnimationFrame:fn=>setTimeout(fn,0),cancelAnimationFrame:clearTimeout});
 t.after(()=>Object.assign(globalThis,prior));
 const projects=[{id:'a',name:'A',path:'/a'},{id:'b',name:'B',path:'/b'},{id:'c',name:'C',path:''}];
 let releaseLate;
 let slow=false;
 const detail=id=>({project:projects.find(p=>p.id===id),definitions:[],publications:[]});
 const surface=createReleaseSurface({api:{releaseCommand:async (action,{project_id:id})=>{
  assert.equal(action,'publication.detail');
  if(slow&&id==='a')return new Promise(resolve=>{releaseLate=()=>resolve(detail(id));});
  return detail(id);
 }},normalizeChatSnapshot:x=>x,formatTime:x=>x,performAction:fn=>fn()});
 t.after(()=>surface.destroy());
 const show=id=>surface.show({active:true,projectId:id});
 await show('a');
 assert.match(document.getElementById('releaseMain').textContent,/发布方式.*发布记录/s);
 assert.equal(document.querySelector('#releaseTabs'),null);
 await show('all');
 assert.match(document.getElementById('releaseMain').textContent,/选择产品/);
 slow=true;
 const first=show('a');
 await show('b');
 releaseLate();
 await first;
 assert.equal(document.getElementById('releaseProjectTitle').textContent,'B');
 await show('c');
 assert.equal(document.getElementById('releaseProjectTitle').textContent,'C');
 assert(document.querySelector('#releaseMain [data-release="setup"]'));
 assert.match(document.getElementById('releaseMain').textContent,/发布记录/);
});
