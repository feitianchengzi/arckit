import {workbenchAgentOptions} from '../workbench/agent-bridge.mjs';
import {AUTO_BRIEF_INSTRUCTIONS} from '../workbench/brief-policy.mjs';
import { createHash } from 'node:crypto';
import { writePromptContext } from '../prompt-compiler.mjs';
import { resolveAutoForExecution } from './capability.mjs';
import { observeAuto } from './observer.mjs';
import { compactSessionThread } from '../kernel/session-thread.mjs';
import { createExecutionControl } from '../kernel/execution-control.mjs';

export async function runAutoSession({ projectRoot, options, agentAdapter, threadState = {}, resolveCapability = resolveAutoForExecution }) {
  const context = options.runtimeContext || {};
  const capability = await resolveCapability({projectRoot, options});
  const executionId = context.execution_id || String(options.taskId || createHash('sha256').update(options.originalTask || options.task || '').digest('hex'));
  const goal = { original_task: context.original_task || options.originalTask || options.task || '',
    instruction: options.task || '', feedback_id: context.feedback_id || '' };
  if (options.dryRun) return { runtime_version: 'arcorbit/auto-v1', session_mode: 'auto', project_root: projectRoot,
    stop_reason: 'dry_run', validation: { valid: true, issues: [] }, session_rounds: [], round_count: 0,
    compiled_prompt: { prompt: [capability.trigger, capability.prompts.start, `Read Auto instructions: ${capability.instructions}`].join('\n') } };
  const prepared = await capability.provider.prepareAuto({ projectRoot, executionId, goal,
    checkpoint: context.case_checkpoint || context.execution_checkpoint, resumeToken: context.auto_resume_token });
  const args = { projectRoot, executionId, goalVersion: prepared.goal_version };
  const read = async () => {
    const result = await capability.provider.readAuto(args);
    if (result?.schema_version !== 'arcorbit-auto-status/v1' || result.execution_id !== executionId || result.goal_version !== prepared.goal_version
      || typeof result.valid !== 'boolean' || typeof result.reason !== 'string'
      || (result.valid && (!['continue','completed','waiting_user','waiting_external'].includes(result.disposition)
        || !Number.isSafeInteger(result.revision) || typeof result.state_token !== 'string' || !result.state_token
        || !Array.isArray(result.evidence) || !result.evidence.every(x => typeof x === 'string')
        || (result.disposition !== 'completed' && (typeof result.next_prompt !== 'string' || !result.next_prompt.trim()))))) throw Error('Auto provider returned an invalid or unrelated status.');
    return result;
  };
  const control = options.executionControlFile ? createExecutionControl(options.executionControlFile) : null;
  const threadKey = `agent-loop:${String(options.taskId || options.lifecycleRunId || 'active-session').trim() || 'active-session'}`;
  let threadId = options.threadId || '', latest, turns = 0, recoveries = 0, stagnantTurns = 0;
  const emit = event => { options.onEvent?.(event); if (options.streamEvents) console.error(JSON.stringify({ event })); };
  const decisionTools=options.dynamicToolProvider || workbenchAgentOptions(options.extraEnvironment || process.env).dynamicToolProvider;
  const decisionEnabled=Boolean(capability.decision_collaboration && decisionTools);
  const readFeedback=async()=>{
    if(!decisionEnabled)return [];
    const result=await decisionTools({tool:'arcorbit_call',arguments:{action:'decision.inbox',request_id:'auto-boundary-read',input:{}}});
    if(!Array.isArray(result?.feedback))throw Error('Invalid decision inbox response.');
    return result.feedback;
  };
  const hasActionableFeedback=items=>items.some(item=>['pending','processing'].includes(item.feedback?.status));
  const autoBinding = { id: capability.id, fingerprint: capability.fingerprint, execution_id: executionId, goal_version: prepared.goal_version, decision_collaboration: decisionEnabled ? capability.decision_collaboration : null };
  emit({ type: 'runtime.auto.binding', binding: autoBinding });
  const observe = async value => {
    latest = value;
    emit({ type: 'runtime.auto.observed', status: value });

  };
  const initialStatus = await read();
  const observer = observeAuto({ read, publish: observe,
    paths: initialStatus.watch_paths || [prepared.state_file], intervalMs: options.autoPollMs || 1500 });
  try {
    for (;;) {
      control?.assertRunning();
      latest = await observer.refresh();
      const feedback=await readFeedback();
      control?.assertRunning();
      // Initial and restarted waits/completions are durable. A changed goal invalidates them in prepare.
      if (latest.valid && latest.disposition !== 'continue' && !hasActionableFeedback(feedback) && !(turns === 0 && context.decision_feedback_resume && feedback.length)) return finish(dispositionReason(latest.disposition));
      if (!latest.valid && turns && ++recoveries > (options.maxAgentRepairAttempts ?? 2)) return finish('auto_state_unavailable');
      if (latest.valid) recoveries = 0;
      const hostPath = await writePromptContext({ ...capability.agent_context, ...context, original_task: goal.original_task, current_instruction: goal.instruction,
        decision_feedback: feedback,
        auto: { ...prepared, ...autoBinding, state_script: capability.script, command_script: capability.commandScript, instructions: capability.instructions, status: latest } });
      const prompt = [capability.trigger, AUTO_BRIEF_INSTRUCTIONS, `Original task: ${goal.original_task}`,
        `Read host context: ${hostPath}`, `Read Auto instructions: ${capability.instructions}`,
        capability.prompts.start,
        ...(feedback.length ? ['Persisted user decision feedback is available in the host context. Read decision.inbox for the latest revision, handle it in this same thread within the bound goal, and report verified results through decision.feedback_result. A changed goal requires waiting_user; feedback is not automatic authorization.'] : []),
        latest.valid ? capability.prompts.continue : capability.prompts.recover,
        latest.valid ? `Continuation: ${latest.next_prompt}` : `Recover execution state first: ${latest.reason}`,
        'Do not expand task scope. Git delivery is requested separately; do not commit in this phase.',
        'Respect user stop. Missing state is not completion.'
      ].join('\n');
      if (options.dryRun) return { ...finish('dry_run'), compiled_prompt: { prompt } };
      const beforeTurn = JSON.stringify([latest.revision, latest.state_token, latest.disposition]);
      turns++;
      control?.assertRunning();
      for await (const event of agentAdapter.runTurn({ projectRoot, prompt, options: { ...options,
        outputSchema: undefined, resultKind: 'chat', threadKey, threadId, lifecycleCostCenter: 'task_execution' } })) {
        emit(event);
      }
      threadId = agentAdapter.threadId?.(threadKey) || threadId;
      control?.assertRunning();
      latest = await observer.refresh();
      // Recheck the durable inbox at the next boundary before accepting terminal status.
      const pendingFeedback=await readFeedback();
      control?.assertRunning();
      if (latest.valid && latest.disposition !== 'continue' && !hasActionableFeedback(pendingFeedback)) return finish(dispositionReason(latest.disposition));
      stagnantTurns = latest.valid && beforeTurn === JSON.stringify([latest.revision, latest.state_token, latest.disposition]) ? stagnantTurns + 1 : 0;
      if (stagnantTurns > (options.maxAgentRepairAttempts ?? 2)) {
        latest = { ...latest, valid: false, reason: 'Agent stopped repeatedly without refreshing the continuation state.' };
        return finish('auto_state_unavailable');
      }
      await compactSessionThread({ adapter: agentAdapter, threadKey, threadId, options, state: threadState });
    }
  } finally { await observer.close(); }
  function finish(reason) {
    emit({ type: 'runtime.auto.settled', status: latest, stop_reason: reason });
    return { runtime_version: 'arcorbit/auto-v1', session_mode: 'auto', project_root: projectRoot,
      auto_binding: autoBinding, auto_status: latest, runtime_result: null, ledger_write_result: null,
      validation: { valid: reason !== 'auto_state_unavailable', issues: reason === 'auto_state_unavailable' ? [{ path: 'auto', message: latest.reason }] : [] },
      round_count: latest?.domain?.rounds?.length || 0, session_rounds: latest?.domain?.rounds || [],
      agent_repair_attempt_count: recoveries, thread_id: threadId, stop_reason: reason,
      paused_for_human: reason === 'human_intervention', next_action: latest?.reason || reason };
  }
}
function dispositionReason(value) { return { completed: 'completed', waiting_user: 'human_intervention', waiting_external: 'external_wait' }[value]; }
