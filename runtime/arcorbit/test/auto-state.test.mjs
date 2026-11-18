import test from 'node:test';
import assert from 'node:assert/strict';
import { rm, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { projectWithCases, progressTransition, cleanReviewTransition } from './helpers/ledger-cases.mjs';
import { createStateStore } from '../src/state-store.mjs';
import { applyRuntimeLedgerWriteback } from '../../../entry/skills/arckit-development-ledger/scripts/runtime-writeback.mjs';
import { prepareAuto, readAuto, updateAuto } from '../../../entry/skills/arckit-development-ledger/scripts/auto-state.mjs';
import { runAutoSession } from '../src/auto/session.mjs';
import { resolveAutoCapability } from '../src/auto/capability.mjs';

async function setup(t) {
  const projectRoot = await projectWithCases(1); t.after(() => rm(projectRoot, { recursive: true, force: true }));
  const args = { projectRoot, executionId: 'EXEC-1' };
  const prepared = await prepareAuto({ ...args, goal: 'Fix task' });
  const snapshot = await createStateStore(projectRoot).readSnapshot();
  const c = snapshot.activeCases[0].record;
  const state = await readAuto(args);
  await updateAuto({ ...args, input: { action: 'bind', expected_revision: state.revision, goal_version: prepared.goal_version, state_token: state.state_token,
    case_id: c.id, case_updated_at: c.updated_at, reason: 'The explicitly selected Case covers this task.', evidence: ['fixture:intent'] } });
  return args;
}
async function handoff(args, disposition) {
  const s = await readAuto(args);
  return updateAuto({ ...args, input: { action: 'handoff', disposition, expected_revision: s.revision, goal_version: s.goal_version,
    state_token: s.state_token, reason: 'Fixture decision', evidence: ['fixture:decision'], next_prompt: 'Continue authorized work.' } });
}
async function advance(args, review = false) {
  const snapshot = await createStateStore(args.projectRoot).readSnapshot();
  const record = snapshot.activeCases[0].record;
  const transition = (review ? cleanReviewTransition : progressTransition)(record, snapshot.projectState.project.revision, 'fixture:proof', snapshot);
  const receipt = await applyRuntimeLedgerWriteback({ projectRoot: args.projectRoot, snapshot, gate: { allowed: true }, runtimeResult: { case_transition: transition } });
  assert.equal(receipt.written, true, JSON.stringify(receipt));
}
test('Auto reader requires Review, persists waits and invalidates handoffs after accepted work or changed goals', async t => {
  const args = await setup(t);
  await assert.rejects(handoff(args, 'completed'), /Review|reviews/);
  await handoff(args, 'waiting_user'); assert.equal((await readAuto(args)).disposition, 'waiting_user');
  await advance(args); assert.equal((await readAuto(args)).valid, false);
  await assert.rejects(handoff(args, 'completed'), /Review|reviews/);
  await advance(args, true); await handoff(args, 'completed');
  const done = await readAuto(args); assert.equal(done.disposition, 'completed'); assert.equal(done.domain.rounds.length, 2);
  await prepareAuto({ ...args, goal: 'New requirement' }); assert.equal((await readAuto(args)).valid, false);
});
test('stale state and unrelated Case identities cannot silently overwrite a handoff', async t => {
  const args = await setup(t); const old = await readAuto(args); await advance(args);
  await assert.rejects(updateAuto({ ...args, input: { action: 'handoff', expected_revision: old.revision, goal_version: old.goal_version, state_token: old.state_token, disposition: 'completed', reason: 'stale', evidence: ['fixture:x'] } }), /changed/);
});
test('Auto uses a normal turn, observes several accepted Loops, and never parses final as completion', async t => {
  const args = await setup(t); const events = []; let calls = 0;
  const capability = await resolveAutoCapability({ projectRoot: args.projectRoot });
  assert.equal(capability.command_entrypoint, 'case_command');
  assert.match(capability.commandScript, /case-command\.mjs$/);
  const adapter = { threadId: () => 'THREAD-1', async *runTurn({ options, prompt }) {
    calls++; assert.equal(options.resultKind, 'chat'); assert.equal(options.outputSchema, undefined);
    const contextPath = prompt.match(/Read host context: (.+)/)?.[1];
    const context = JSON.parse(await readFile(contextPath, 'utf8'));
    assert.equal(context.auto.command_script, capability.commandScript);
    await advance(args); await advance(args, true); await handoff(args, 'completed');
    yield { type: 'agent.message', text: 'ordinary prose' };
  }};
  const result = await runAutoSession({ projectRoot: args.projectRoot, agentAdapter: adapter,
    options: { task: 'Fix task', taskId: 'TASK-1', runtimeContext: { execution_id: 'EXEC-1', original_task: 'Fix task' }, onEvent: e => events.push(e) } });
  assert.equal(calls, 1); assert.equal(result.stop_reason, 'completed'); assert.equal(result.round_count, 2);
  assert.ok(events.some(e => e.type === 'runtime.auto.settled'));
});
test('prose-only completion enters bounded state recovery, never completes', async t => {
  const projectRoot = await projectWithCases(0); t.after(() => rm(projectRoot, { recursive: true, force: true }));
  let calls = 0;
  const result = await runAutoSession({ projectRoot, agentAdapter: { async *runTurn() { calls++; yield { type: 'agent.message', text: 'Everything is complete' }; } },
    options: { task: 'Do work', taskId: 'X', maxAgentRepairAttempts: 1 } });
  assert.equal(result.stop_reason, 'auto_state_unavailable'); assert.equal(calls, 2);
});

test('concurrent handoffs use revision guards and successor binding keeps closed history', async t => {
  const args = await setup(t); const s = await readAuto(args);
  const input = { action: 'handoff', expected_revision: s.revision, goal_version: s.goal_version, state_token: s.state_token,
    disposition: 'waiting_external', reason: 'Needs environment', next_prompt: 'Confirm environment availability', evidence: ['fixture:environment'] };
  await updateAuto({ ...args, input });
  await assert.rejects(updateAuto({ ...args, input }), /changed/);
  assert.equal((await readAuto(args)).disposition, 'waiting_external');
});

test('Automation consumes upgrade recovery before same-thread Git delivery and durable no-repeat closeout', async t => {
  const { runAutomationSession } = await import('../src/automation/session.mjs');
  const { automationDeliveryPolicy } = await import('../src/automation/delivery-policy.mjs');
  const projectRoot = await projectWithCases(1); t.after(() => rm(projectRoot, { recursive: true, force: true }));
  const args = { projectRoot, executionId: 'E2E' }; let calls = 0;
  const adapter = { threadId: () => 'THREAD-E2E', close() {}, async *runTurn({ prompt, options }) {
    calls++; assert.equal(options.outputSchema, undefined);
    let s = await readAuto(args);
    if (prompt.includes('final local Git delivery')) {
      const result = { schema_version: 'arckit-task-closeout-result/v2', status: 'completed', outcome: 'no_changes', summary: 'No task source diff', evidence: ['fixture:git-inspection'], commit_hash: '', error: '' };
      await updateAuto({ ...args, input: { action: 'delivery', goal_version: s.goal_version, expected_revision: s.revision, state_token: s.state_token, reason: 'Checked task diff', evidence: ['fixture:git-inspection'], result } });
    } else {
      const snapshot = await createStateStore(projectRoot).readSnapshot(); const c = snapshot.activeCases[0].record;
      await updateAuto({ ...args, input: { action: 'bind', goal_version: s.goal_version, expected_revision: s.revision, state_token: s.state_token, case_id: c.id, case_updated_at: c.updated_at, reason: 'Selected authorized case', evidence: ['fixture:intent'] } });
      await advance(args); await advance(args, true); await handoff(args, 'completed');
    }
    yield { type: 'agent.message', text: 'Plain final' };
  }};
  const options = { task: 'Fixture work', taskId: 'E2E', agentAdapter: adapter, runtimeContext: {
    execution_id: 'E2E', original_task: 'Fixture work', delivery_policy: automationDeliveryPolicy(),
    auto_binding: { id: 'arckit', execution_id: 'E2E', fingerprint: 'previous-install' },
    auto_recovery: { execution_id: 'E2E', from_fingerprint: 'previous-install', requested_at: 'explicit-resume' }
  } };
  const result = await runAutomationSession({ projectRoot, stateStore: createStateStore(projectRoot), options });
  assert.equal(result.stop_reason, 'completed'); assert.equal(result.closeout_result.outcome, 'no_changes'); assert.equal(calls, 2);
  assert.equal(result.execution_checkpoint.phase, 'closeout');
  assert.equal(options.runtimeContext.auto_recovery, undefined);
  assert.notEqual(result.auto_binding.fingerprint, 'previous-install');
  await runAutomationSession({ projectRoot, stateStore: createStateStore(projectRoot), options: { ...options, runtimeContext: { ...options.runtimeContext, execution_checkpoint: result.execution_checkpoint, auto_binding: result.auto_binding } } });
  assert.equal(calls, 2);
  const feedbackResume = await runAutomationSession({projectRoot, stateStore:createStateStore(projectRoot),options:{...options,runtimeContext:{...options.runtimeContext,decision_feedback_resume:true,decision_feedback_only:true,auto_binding:result.auto_binding}}});
  assert.equal(feedbackResume.stop_reason,'completed');assert.equal(feedbackResume.closeout_result,null);assert.equal(calls,2);
  await assert.rejects(runAutomationSession({projectRoot,stateStore:createStateStore(projectRoot),options:{...options,runtimeContext:{...options.runtimeContext,decision_feedback_resume:true,auto_binding:{...result.auto_binding,fingerprint:'changed'},auto_recovery:{execution_id:'E2E',from_fingerprint:'changed',requested_at:'explicit'}}}}),/capability changed/);
  const changed = await runAutomationSession({ projectRoot, stateStore: createStateStore(projectRoot), options: { ...options, task: 'Additional user requirement',
    agentAdapter: { close() {}, async *runTurn() { await handoff(args, 'waiting_user'); yield { type: 'agent.message', text: 'Need input' }; } },
    runtimeContext: { ...options.runtimeContext, execution_checkpoint: result.execution_checkpoint, auto_binding: result.auto_binding } } });
  assert.equal(changed.stop_reason, 'human_intervention');
  assert.equal(changed.closeout_result, null);
});

 test('dry-run resolves configuration without creating Auto state', async t => {
  const { existsSync } = await import('node:fs');
  const { join } = await import('node:path');
  const projectRoot = await projectWithCases(0); t.after(() => rm(projectRoot, { recursive: true, force: true }));
  const result = await runAutoSession({ projectRoot, options: { task: 'Preview', dryRun: true }, agentAdapter: {} });
  assert.equal(result.stop_reason, 'dry_run');
  assert.equal(existsSync(join(projectRoot, 'arckit/cases/auto')), false);
  assert.match(result.compiled_prompt.prompt, /auto-host.md/);
});

test('unchanged continue handoff does not spin indefinitely after Agent stops', async t => {
  const args = await setup(t); let calls = 0;
  const result = await runAutoSession({ projectRoot: args.projectRoot, options: { task: 'Fix task', runtimeContext: { execution_id: args.executionId }, maxAgentRepairAttempts: 1 },
    agentAdapter: { async *runTurn() { if (!calls++) await handoff(args, 'continue'); yield { type: 'agent.message', text: 'No new state' }; } } });
  assert.equal(result.stop_reason, 'auto_state_unavailable'); assert.equal(calls, 3);
});

test('external confirmation clears a durable wait once; restart alone never clears it', async t => {
  const args = await setup(t); await handoff(args, 'waiting_external');
  await prepareAuto({ ...args, goal: 'Fix task' });
  assert.equal((await readAuto(args)).disposition, 'waiting_external');
  await prepareAuto({ ...args, goal: 'Fix task', resumeToken: 'operator-confirmed-1' });
  assert.equal((await readAuto(args)).valid, false);
  await handoff(args, 'waiting_external');
  await prepareAuto({ ...args, goal: 'Fix task', resumeToken: 'operator-confirmed-1' });
  assert.equal((await readAuto(args)).disposition, 'waiting_external');
});

test('observer publishes durable updates while the Agent turn is still running', async t => {
  const { observeAuto } = await import('../src/auto/observer.mjs');
  const args = await setup(t); const initial = await readAuto(args);
  let announce; const observed = new Promise(resolve => { announce = resolve; });
  const observer = observeAuto({ read: () => readAuto(args), paths: initial.watch_paths, intervalMs: 20,
    publish: status => { if (status.disposition === 'waiting_external') announce(status); } });
  t.after(() => observer.close());
  await observer.refresh(); await handoff(args, 'waiting_external');
  let timeout;
  try {
    const status = await Promise.race([observed, new Promise((_, reject) => { timeout = setTimeout(() => reject(Error('Live status was not observed')), 2000); })]);
    assert.equal(status.valid, true);
  } finally { clearTimeout(timeout); }
});

test('Case registration accepts CLI absolute paths without breaking canonical Auto snapshots', async t => {
  const { execFileSync } = await import('node:child_process');
  const { resolve } = await import('node:path');
  const projectRoot = await projectWithCases(1); t.after(() => rm(projectRoot, { recursive: true, force: true }));
  const before = await createStateStore(projectRoot).readSnapshot();
  const script = fileURLToPath(new URL('../../../entry/skills/arckit-development-ledger/scripts/project-state.mjs', import.meta.url));
  execFileSync(process.execPath, [script, 'register-case', '--case-ref', resolve(projectRoot, before.activeCases[0].ref)], { cwd: projectRoot });
  const after = await createStateStore(projectRoot).readSnapshot();
  assert.equal(after.ledgerSnapshot.state_availability, 'available');
  assert.deepEqual(after.projectState.advancement.active_case_refs, before.projectState.advancement.active_case_refs);
  assert.throws(() => execFileSync(process.execPath, [script, 'register-case', '--case-ref', script], { cwd: projectRoot, stdio: 'pipe' }));
});

test('reinstalled capability requires explicit recovery and then resumes the same thread and Case',async t=>{
 const args=await setup(t),events=[];const before=await readAuto(args);
 const runtimeContext={execution_id:args.executionId,original_task:'Fix task',auto_binding:{id:'arckit',fingerprint:'old-installed-version',execution_id:args.executionId}};
 const options={task:'Fix task',threadId:'original-thread',runtimeContext,onEvent:e=>events.push(e)};
 let turns=0;
 const adapter={async *runTurn(input){turns++;assert.equal(input.options.threadId,'original-thread');await handoff(args,'waiting_user');}};
 await assert.rejects(runAutoSession({projectRoot:args.projectRoot,options,agentAdapter:adapter}),/capability changed/);assert.equal(turns,0);
 runtimeContext.auto_recovery={execution_id:args.executionId,from_fingerprint:'old-installed-version',requested_at:'explicit-click'};
 const result=await runAutoSession({projectRoot:args.projectRoot,options,agentAdapter:adapter});assert.equal(turns,1);assert.equal(result.thread_id,'original-thread');assert.notEqual(result.auto_binding.fingerprint,'old-installed-version');assert(events.some(e=>e.type==='runtime.auto.rebound'));
 assert.ok(before.domain.case_id);assert.equal((await readAuto(args)).domain.case_id,before.domain.case_id);
 runtimeContext.auto_recovery.execution_id='other';await assert.rejects(runAutoSession({projectRoot:args.projectRoot,options,agentAdapter:adapter}),/does not match/);
});

test('explicit capability recovery retains dependency and execution validation, and next continuation is strict', async t => {
  const { resolveAutoForExecution } = await import('../src/auto/capability.mjs');
  const { projectRoot, executionId } = await setup(t);
  const runtimeContext = { execution_id: executionId,
    auto_binding: { id: 'arckit', execution_id: executionId, fingerprint: 'previous-install' },
    auto_recovery: { execution_id: executionId, from_fingerprint: 'previous-install', requested_at: 'explicit-resume' } };
  await assert.rejects(resolveAutoForExecution({ projectRoot, options: { runtimeContext, sceneSkillBinding: { skills: [] } } }), /required skills/);
  await assert.rejects(resolveAutoForExecution({ projectRoot, options: { runtimeContext: { ...runtimeContext,
    auto_binding: { ...runtimeContext.auto_binding, execution_id: 'another-execution' } } } }), /does not match/);
  const current = await resolveAutoForExecution({ projectRoot, options: { runtimeContext } });
  const next = { execution_id: executionId, auto_binding: { ...runtimeContext.auto_binding, fingerprint: current.fingerprint } };
  assert.equal((await resolveAutoForExecution({ projectRoot, options: { runtimeContext: next } })).fingerprint, current.fingerprint);
  next.auto_binding.fingerprint = 'subsequent-upgrade';
  await assert.rejects(resolveAutoForExecution({ projectRoot, options: { runtimeContext: next } }), /capability changed/);
});

test('delivery rejects incomplete receipts atomically and agrees with Host v2 validation', async t => {
  const { taskCloseoutResultIssue: hostIssue } = await import('../src/task-closeout-contract.mjs');
  const { taskCloseoutResultIssue: ledgerIssue } = await import('../../../entry/skills/arckit-development-ledger/scripts/auto-delivery-contract.mjs');
  const args = await setup(t); await advance(args); await advance(args, true); await handoff(args, 'completed');
  const valid = { schema_version: 'arckit-task-closeout-result/v2', status: 'completed', outcome: 'no_changes',
    summary: 'Inspected task changes', evidence: ['fixture:inspection'], commit_hash: '', error: '' };
  const invalid = Object.keys(valid).map(key => { const value = { ...valid }; delete value[key]; return value; });
  invalid.push({ ...valid, evidence: [42] }, { ...valid, evidence: [] }, { ...valid, summary: '' },
    { ...valid, outcome: 'none' }, { ...valid, outcome: 'committed', commit_hash: 'abc' },
    { ...valid, status: 'resume_loop', outcome: 'none', evidence: [] }, { ...valid, status: 'unknown' });
  for (const result of invalid) {
    assert.ok(hostIssue(result)); assert.equal(ledgerIssue(result), hostIssue(result));
    const before = await readAuto(args);
    await assert.rejects(updateAuto({ ...args, input: { action: 'delivery', expected_revision: before.revision,
      goal_version: before.goal_version, state_token: before.state_token, reason: 'Inspect delivery', evidence: ['fixture:inspection'], result } }), /Invalid delivery result:/);
    const after = await readAuto(args);
    assert.equal(after.revision, before.revision); assert.equal(after.delivery, null);
  }
  assert.equal(hostIssue(valid), ''); assert.equal(ledgerIssue(valid), '');
});

test('malformed completed receipt is repaired in the same thread without another commit, then reused', async t => {
  const { execFileSync } = await import('node:child_process');
  const { readdir, writeFile } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const { runAutoDelivery } = await import('../src/auto/delivery.mjs');
  const args = await setup(t); await advance(args); await advance(args, true); await handoff(args, 'completed');
  const git = (...argv) => execFileSync('git', argv, { cwd: args.projectRoot, encoding: 'utf8' }).trim();
  git('init', '-q'); git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '--allow-empty', '-qm', 'Task already delivered');
  const commit = git('rev-parse', 'HEAD');
  const folder = join(args.projectRoot, 'arckit/cases/auto');
  const file = join(folder, (await readdir(folder)).find(name => name.endsWith('.json')));
  const record = JSON.parse(await readFile(file, 'utf8')); const state = await readAuto(args);
  record.delivery = { schema_version: 'arckit-task-closeout-result/v2', status: 'completed', outcome: 'committed',
    summary: 'Existing task commit', evidence: ['fixture:git-inspection'], commit_hash: commit,
    goal_version: state.goal_version, state_token: state.state_token }; // Historical malformed receipt, before writer validation.
  await writeFile(file, JSON.stringify(record));
  let calls = 0;
  const input = { projectRoot: args.projectRoot, threadId: 'ORIGINAL-THREAD', threadKey: 'original-key', checkpoint: {}, deliveryPolicy: {},
    options: { runtimeContext: { execution_id: args.executionId, auto_binding: { id: 'arckit', execution_id: args.executionId, goal_version: state.goal_version } } },
    adapter: { async *runTurn({ prompt, options }) {
      calls++; assert.equal(options.threadId, 'ORIGINAL-THREAD'); assert.match(prompt, /error must be a string/);
      assert.match(prompt, /do not create a duplicate commit/);
      const current = await readAuto(args);
      await updateAuto({ ...args, input: { action: 'delivery', expected_revision: current.revision, goal_version: current.goal_version,
        state_token: current.state_token, reason: 'Verified existing commit; corrected receipt', evidence: ['fixture:inspection'], result: { ...current.delivery, error: '' } } });
    } } };
  const result = await runAutoDelivery(input);
  assert.equal(result.status, 'completed'); assert.equal(result.commit_hash, commit); assert.equal(calls, 1);
  assert.equal(git('rev-list', '--count', 'HEAD'), '1');
  assert.equal((await runAutoDelivery(input)).status, 'completed'); assert.equal(calls, 1);
  // A recovery turn that fails to repair is bounded and reports the specific field.
  await writeFile(file, JSON.stringify(record));
  input.adapter = { async *runTurn() { calls++; } };
  const failed = await runAutoDelivery(input);
  assert.equal(calls, 2); assert.equal(failed.status, 'failed'); assert.match(failed.summary, /error must be a string/);
  record.delivery.error = '';
  record.delivery.commit_hash = 'f'.repeat(40);
  await writeFile(file, JSON.stringify(record));
  const absentCommit = await runAutoDelivery(input);
  assert.equal(calls, 3); assert.equal(absentCommit.status, 'failed');
  assert.match(absentCommit.summary, /not present on the current branch/);
  assert.equal(git('rev-list', '--count', 'HEAD'), '1');
});

test('Auto drains durable feedback in the original thread before accepting completion',async t=>{
 const args=await setup(t);let turns=0,pending=false;const threads=[];
 const options={task:'Fix task',threadId:'same-thread',runtimeContext:{execution_id:args.executionId},dynamicToolProvider:async()=>({feedback:pending?[{feedback:{id:'f',status:'pending'}}]:[]})};
 const result=await runAutoSession({projectRoot:args.projectRoot,options,agentAdapter:{threadId:()=> 'same-thread',async *runTurn({prompt,options}){
  threads.push(options.threadId);turns++;
  if(turns===1){await advance(args);await advance(args,true);await handoff(args,'completed');pending=true;}
  else {assert.match(prompt,/Persisted user decision feedback/);pending=false;}
  yield {type:'agent.message',text:'done'};
 }}});
 assert.equal(turns,2);assert.deepEqual(threads,['same-thread','same-thread']);assert.equal(result.stop_reason,'completed');
});

test('operator stop arriving during inbox read prevents a feedback turn',async t=>{
 const args=await setup(t);const {requestExecutionStop}=await import('../src/kernel/execution-control.mjs');
 const executionControlFile=args.projectRoot+'/test-control';let turns=0;
 await assert.rejects(runAutoSession({projectRoot:args.projectRoot,options:{task:'Fix task',executionControlFile,runtimeContext:{execution_id:args.executionId},dynamicToolProvider:async()=>{requestExecutionStop(executionControlFile);return {feedback:[{feedback:{status:'pending'}}]};}},agentAdapter:{async *runTurn(){turns++;}}}),/stopped by operator/);
 assert.equal(turns,0);
});

test('recovery feedback remains visible after explicit resume without spinning a durable wait',async t=>{
 const args=await setup(t);let turns=0;
 const options={task:'Fix task',threadId:'original',runtimeContext:{execution_id:args.executionId},dynamicToolProvider:async()=>({feedback:[{decision_id:'d',feedback:{id:'f',status:'recovery'}}]})};
 const adapter={threadId:()=> 'original',async *runTurn({prompt}){
  turns++;const path=prompt.match(/Read host context: (.+)/)[1];const ctx=JSON.parse(await readFile(path,'utf8'));
  assert.equal(ctx.decision_feedback[0].feedback.status,'recovery');
  await handoff(args,'waiting_user');yield {type:'agent.message',text:'Need authorization'};
 }};
 const first=await runAutoSession({projectRoot:args.projectRoot,options,agentAdapter:adapter});assert.equal(first.stop_reason,'human_intervention');assert.equal(turns,1);
 await runAutoSession({projectRoot:args.projectRoot,options,agentAdapter:adapter});assert.equal(turns,1);
 options.runtimeContext.auto_resume_token='explicit-resume';
 await runAutoSession({projectRoot:args.projectRoot,options,agentAdapter:adapter});assert.equal(turns,2);
});
