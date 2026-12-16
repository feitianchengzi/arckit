import { createExecutionControl } from '../kernel/execution-control.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { writePromptContext } from '../prompt-compiler.mjs';
import { resolveAutoForExecution } from './capability.mjs';
import { taskCloseoutResultIssue, invalidTaskCloseoutResult } from '../task-closeout-contract.mjs';
const exec = promisify(execFile);
export async function runAutoDelivery({ adapter, projectRoot, threadKey, threadId, checkpoint, deliveryPolicy, options }) {
  const control = options.executionControlFile ? createExecutionControl(options.executionControlFile) : null;
  control?.assertRunning();
  const binding = options.runtimeContext.auto_binding;
  const capability = await resolveAutoForExecution({projectRoot, options});
  const args = { projectRoot, executionId: binding.execution_id, goalVersion: binding.goal_version };
  let state = await capability.provider.readAuto(args);
  if (!state.valid || state.disposition !== 'completed') return invalidTaskCloseoutResult('Auto work completion is not current.');
  let recoveryIssue = '';
  if (state.delivery?.status === 'completed') {
    const verified = await verify(state.delivery);
    if (verified.status === 'completed') return verified;
    recoveryIssue = verified.error;
  } else if (state.delivery) recoveryIssue = taskCloseoutResultIssue(state.delivery);

  const context = await writePromptContext({ ...options.runtimeContext, checkpoint, delivery_policy: deliveryPolicy,
    delivery_recovery: recoveryIssue ? { issue: recoveryIssue, previous_result: state.delivery } : null,
    auto: { ...binding, state_token: state.state_token, expected_revision: state.revision, state_script: capability.script },
    instruction: 'Persist delivery through the capability script update action=delivery, with goal_version, expected_revision, state_token, reason, evidence, result. Do not hand-edit state.' });
  const prompt = [
    'Complete the explicitly authorized final local Git delivery in this same conversation.',
    `Read delivery context: ${context}`,
    recoveryIssue ? `Repair the persisted delivery receipt: ${recoveryIssue}. Inspect the recorded commit and current branch first. If the authorized work is already committed, preserve that commit and persist its corrected receipt; do not create a duplicate commit.` : '',
    'Confirm accepted work covers the original task. Create one final local commit on the current branch only if the authorized work has not already been committed, preserving unrelated staged and unstaged changes. Do not push, tag or switch branches.',
    'Exclude ignored local state and evidence, including already tracked local data. Do not force-add or use a temporary index. Untracking requires explicit migration authorization.',
    'Do not add content changes or another semantic review. If concrete evidence shows unfinished original-task work, persist resume_loop with summary, source_case_id and evidence before committing. Independent issues do not authorize new work.',
    'The result must include schema_version, status, outcome, summary, evidence (string array), commit_hash and error (empty string on success).',
    'Persist arckit-task-closeout-result/v2 using the declared script: completed with outcome committed and actual commit_hash, or no_changes with evidence; otherwise needs_human, external_wait, failed or stopped. Respect user stop. Final is a normal summary.'
  ].join('\n');
  for await (const event of adapter.runTurn({ projectRoot, prompt, options: { ...options, threadKey, threadId,
    outputSchema: undefined, resultKind: 'chat', lifecycleCostCenter: 'closeout' } })) {
    options.onEvent?.(event); if (options.streamEvents) console.error(JSON.stringify({ event }));
  }
  control?.assertRunning();
  state = await capability.provider.readAuto(args);
  if (!state.valid || state.disposition !== 'completed') return invalidTaskCloseoutResult('Auto work completion is not current.');
  const result = await verify(state.delivery);
  const event = { type: 'runtime.task_closeout_result', result };
  options.onEvent?.(event); if (options.streamEvents) console.error(JSON.stringify({ event }));
  return result;
  async function verify(result) {
    const issue = taskCloseoutResultIssue(result);
    if (issue) return invalidTaskCloseoutResult(`Invalid persisted delivery result: ${issue}`);
    if (result.status === 'completed' && result.outcome === 'committed') {
      try { await exec('git', ['merge-base', '--is-ancestor', result.commit_hash, 'HEAD'], { cwd: projectRoot }); }
      catch { return invalidTaskCloseoutResult('Delivery commit is not present on the current branch.'); }
    }
    return result;
  }
}
