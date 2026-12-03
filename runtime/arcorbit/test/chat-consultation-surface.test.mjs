import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { createChatConsultationSurface } from '../desktop/renderer/chat-consultation-surface.mjs';

const nextTick = () => new Promise(resolve => setTimeout(resolve, 0));

test('collaboration surface tracks unread and pending independently and follows either link', async t => {
  const dom = new JSDOM('<header class="chat-header"><div class="chat-header-copy"></div><div class="chat-header-actions"></div></header><section id="related"></section>');
  const previous = {window:globalThis.window,document:globalThis.document};
  t.after(() => {dom.window.close();Object.assign(globalThis,previous);});
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  dom.window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  dom.window.HTMLDialogElement.prototype.close = function () { this.open = false;this.dispatchEvent(new dom.window.Event('close')); };
  let account = 'Alice', session = {id:'S1'}, openChat, openTask;
  let lists = 0, details = 0, finishSnapshot;
  const request = {id:1,subject:'Compatibility',viewer_id:11,requester_id:11,expert_id:12,expert_name:'Bob',project_id:9,related_task_id:4,
    local_session_id:'S1',related_task_available:true,waiting_for_id:11,unread:true,revision:1,message_sequence:1,read_sequence:0};
  const surface = createChatConsultationSurface({
    getSession:()=>session,getAccount:()=>account,performAction:fn=>fn(),
    openChat:async id=>{openChat=id;},openTask:async task=>{openTask=task;},
    api:{
      chatConsultationsList:async()=> {
        lists++;
        if (lists === 2) return new Promise(resolve => { finishSnapshot = resolve; });
        return account === 'Alice' ? [{...request}] : [];
      },
      chatConsultationsDetail:async ({id, mark_read})=>{
        assert.equal(id,'1');
        details++;
        if (mark_read) {
          request.unread = false;
          request.read_sequence = request.message_sequence;
        }
        return {consultation:{...request},messages:[{author_name:'Bob',created_at:'2026-12-03T00:00:00Z',content:'**Rejects null**\n\n<img src=x onerror=alert(1)>'}]};
      },
    },
  });
  surface.render();
  surface.mountTaskLinks(document.querySelector('#related'),{id:4,project_id:9});
  await nextTick();
  assert.match(document.querySelector('.chat-header-actions .chat-consultation-entry').textContent,/1 未读/);
  assert.ok(document.querySelector('.chat-header + .chat-consultation-linked'));
  assert.match(document.querySelector('#related').textContent,/待我处理/);
  document.querySelector('#related button').click();
  await nextTick();
  const dialog = document.querySelector('dialog');
  assert.match(dialog.textContent,/Bob · 待我处理/);
  assert.match(dialog.textContent,/Rejects null/);
  assert.equal(dialog.querySelector('img'),null);
  assert.doesNotMatch(document.querySelector('.chat-consultation-entry').textContent,/未读/);
  const update = {...request, revision:2, message_sequence:2, unread:true, waiting_for_id:12};
  surface.receive({scope:'Alice',requests:[update]});
  assert.match(dialog.textContent,/等待同事 · 未读/);
  assert.match(dialog.textContent,/读取最新往来/);
  assert.equal(lists,1);
  assert.equal(details,1);
  const inFlight = surface.refresh();
  surface.receive({scope:'Alice',requests:[{...update,read_sequence:2,unread:false}]});
  finishSnapshot([{...request}]);
  await inFlight;
  assert.doesNotMatch(document.querySelector('.chat-consultation-entry').textContent,/未读/);
  assert.match(dialog.textContent,/等待同事/);
  surface.receive({scope:'Alice',requests:[update]});
  assert.doesNotMatch(document.querySelector('.chat-consultation-entry').textContent,/未读/);
  [...dialog.querySelectorAll('button')].find(node=>node.textContent==='打开待办 #4').click();
  await nextTick();
  assert.deepEqual(openTask,{id:4,project_id:9});
  document.querySelector('.chat-consultation-linked button').click();
  await nextTick();
  [...dialog.querySelectorAll('button')].find(node=>node.textContent==='打开本地 Chat').click();
  await nextTick();
  assert.equal(openChat,1);
  Object.assign(request, update, {closed_at:'2026-12-03T00:30:00Z',revision:3});
  await surface.refresh();
  assert.match(document.querySelector('.chat-consultation-linked').textContent,/已结束/);
  account='Bob';session=null;surface.render();
  surface.receive({scope:'Alice',requests:[update]});
  assert.doesNotMatch(document.querySelector('#related').textContent,/Compatibility/);
});
