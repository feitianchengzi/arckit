import test from 'node:test';
import assert from 'node:assert/strict';
import {autoControl} from '../src/workbench/auto-control.mjs';

test('terminal business states, CLI ownership and active recovery do not expose resume or a fresh start',()=>{
 for(const state of ['completed','accepted','cancelled']) {
  assert.equal(autoControl({task:{state},history:[{status:'cancelled'}]}).action,'');
 }
 for(const status of ['cli_handoff','switching_to_cli'])for(const state of ['in_progress','blocked']) {
  const c=autoControl({task:{state},history:[{status}]});assert.equal(c.action,'');assert.match(c.reason,/终端/);
 }
 const c=autoControl({task:{state:'in_progress'},executions:[{phase:'recovery_pending'}],history:[{status:'failed'}]});
 assert.equal(c.label,'Auto 等待恢复');assert.equal(c.action,'auto.resume');
});
test('missing and archived execution histories do not fabricate resumability; queue does not imply active process',()=>{
 for(const history of [[],[{status:'cancelled',archived_at:'date'}],[{status:'resolved'},{status:'cancelled'}]]) {
  const c=autoControl({task:{state:'in_progress'},history});assert.equal(c.action,'');assert.equal(c.label,'Auto 未运行');
 }
 const queued=autoControl({task:{state:'pending'},queued:true});assert.equal(queued.label,'Auto 已排队');assert.equal(queued.action,'auto.unqueue');
});
