import test from 'node:test';
import assert from 'node:assert/strict';
import {briefVersion,briefSnapshot,briefChanged,briefReadiness} from '../src/workbench/brief-policy.mjs';
test('discussion coverage and execution versions are separate from task state and progress',()=>{
 const session={brief_pending_message:'m2',brief_review:{message_id:'m1',content_version:briefVersion('goal')}};
 assert.equal(briefReadiness(session,'goal').ready,false);
 session.brief_review.message_id='m2';
 assert.equal(briefReadiness(session,'goal').ready,true);
 const active={brief_snapshot:briefSnapshot('goal',session)};
 assert.equal(briefChanged(active,{content:'goal',state:'completed'}),false);
 assert.equal(briefChanged(active,{content:'new goal'}),true);
 assert.equal(briefChanged(active,null),true);
 assert.equal(briefReadiness(session,'new goal').ready,false);
 assert.equal(briefReadiness(null,'direct todo').ready,true);
});
