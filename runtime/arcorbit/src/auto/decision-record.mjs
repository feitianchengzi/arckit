// Host-owned protocol. Domain references are opaque; no provider ledger imports.
import { createHash, randomUUID } from 'node:crypto';
export const DECISION_PROTOCOL = 'arcorbit-decision/v1';
const clone = value => structuredClone(value);
const required = value => typeof value === 'string' && value.trim();
function assert(value, message) { if (!value) throw new Error(message); }
function strings(value) { return Array.isArray(value) && value.every(required); }
function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(k => [k, stable(value[k])]));
  return value;
}
const digest = value => createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
const identityKeys = ['account_scope','project_id','task_id','execution_id','thread_id','goal_version','capability_id','capability_fingerprint'];
export function decisionIdentity(binding) {
  assert(identityKeys.every(k => required(binding?.[k])), 'Decision execution binding is incomplete.');
  return Object.fromEntries(identityKeys.map(k => [k, binding[k]]));
}
export function emptyDecisionState() { return { schema_version: DECISION_PROTOCOL, records: [], receipts: {} }; }
export function decisionInbox(state, binding) {
  const identity = decisionIdentity(binding);
  return state.records.filter(r => identityKeys.every(k => r.binding[k] === identity[k]))
    .flatMap(r => r.feedback.filter(f => f.status !== 'handled').map(f => ({ decision_id:r.id, revision:r.revision, feedback:clone(f), decision:clone(r) })));
}
// Caller persists returned state atomically before exposing result or emitting events.
export function applyDecisionCommand(state, binding, command, { actor, now = new Date().toISOString(), id = randomUUID } = {}) {
  assert(state?.schema_version === DECISION_PROTOCOL, 'Unsupported decision state.');
  const identity = decisionIdentity(binding);
  assert(['agent','user'].includes(actor), 'Decision actor is required.');
  assert(required(command?.request_id), 'Decision request_id is required.');
  const key = digest([identity.account_scope, identity.task_id, actor, command.request_id]);
  const fingerprint = digest([identity, actor, command]);
  const prior = state.receipts[key];
  if (prior) { assert(prior.fingerprint === fingerprint, 'Decision request_id reused with different input.'); return {state:clone(state), result:clone(prior.result), replayed:true}; }
  const next = clone(state);
  let record = next.records.find(r => r.id === command.decision_id);
  if (command.action === 'create') {
    assert(actor === 'agent', 'Only the execution agent may create a decision.');
    assert(command.expected_revision === 0, 'New decision revision must be zero.');
    const input = command.input;
    assert(required(input?.reason) && required(input?.authorization_basis) && required(input?.rationale), 'Decision reasons and authorization basis are required.');
    assert(Array.isArray(input.options) && input.options.length > 0 && input.options.every(o => required(o.id) && required(o.label) && required(o.description)), 'Decision options are required.');
    assert(new Set(input.options.map(o => o.id)).size === input.options.length, 'Duplicate decision option.');
    assert(input.options.some(o => o.id === input.recommended_option), 'Recommended option is unknown.');
    assert(input.selected_option === null || input.options.some(o => o.id === input.selected_option), 'Selected option is unknown.');
    assert(strings(input.assumptions) && strings(input.missing_information) && strings(input.evidence), 'Decision context arrays are required.');
    assert(required(input.impact) && required(input.correction), 'Decision impact and correction are required.');
    assert(['proposed','waiting'].includes(input.execution_status), 'New decision must be recorded before adoption.');
    record = {id:id(), binding:identity, revision:1, created_at:now, updated_at:now,
      reason:input.reason, authorization_basis:input.authorization_basis, rationale:input.rationale,
      options:clone(input.options), recommended_option:input.recommended_option, selected_option:input.selected_option,
      assumptions:clone(input.assumptions), missing_information:clone(input.missing_information), evidence:clone(input.evidence),
      impact:input.impact, correction:input.correction, execution_status:input.execution_status,
      review_status:'pending', feedback:[], history:[]};
    next.records.push(record);
  } else {
    assert(record, 'Decision does not exist.');
    assert(identityKeys.every(k => record.binding[k] === identity[k]), 'Decision execution binding changed; recovery is required.');
    assert(command.expected_revision === record.revision, 'Decision revision conflict; reload before retrying.');
    const input = command.input || {};
    if (command.action === 'execution') {
      assert(actor === 'agent', 'Only the execution agent may report execution.');
      assert(['proposed','adopted','waiting'].includes(input.status), 'Invalid decision execution status.');
      assert(required(input.summary) && strings(input.evidence), 'Execution report requires summary and evidence.');
      assert(input.status !== 'adopted' || record.selected_option !== null, 'Adoption requires a selected option.');
      record.execution_status = input.status;
      record.execution_result = {summary:input.summary,evidence:clone(input.evidence),at:now};
    } else if (command.action === 'feedback') {
      assert(actor === 'user', 'Only the user may review a decision.');
      assert(['accept','change','constraint'].includes(input.kind), 'Invalid feedback kind.');
      if (input.kind === 'accept') assert(record.selected_option !== null, 'No selected option to accept.');
      if (input.kind === 'change') assert(record.options.some(o => o.id === input.option_id), 'Feedback option is unknown.');
      if (input.kind === 'constraint') assert(required(input.text), 'A constraint is required.');
      record.feedback.push({id:id(),decision_revision:record.revision,kind:input.kind,option_id:input.kind === 'accept' ? record.selected_option : input.option_id || null,text:input.text || '',status:'pending',created_at:now});
      record.review_status = input.kind === 'accept' ? 'accepted' : 'changes_requested';
    } else if (command.action === 'feedback_result') {
      assert(actor === 'agent', 'Only the execution agent may report feedback handling.');
      const feedback = record.feedback.find(f => f.id === input.feedback_id);
      assert(feedback && feedback.status !== 'handled', 'Feedback is missing or already handled.');
      assert(['processing','handled','recovery'].includes(input.status), 'Invalid feedback result.');
      assert(required(input.summary) && strings(input.evidence), 'Feedback result requires summary and evidence.');
      if (input.status === 'handled') assert(input.evidence.length > 0, 'Handled feedback requires verification evidence.');
      if (input.status === 'handled' && input.selected_option !== undefined) {
        assert(record.options.some(o => o.id === input.selected_option), 'Resolved option is unknown.');
        assert(!record.feedback.slice(record.feedback.indexOf(feedback) + 1).some(f => f.status === 'handled'), 'A newer feedback result already selected the option.');
        record.selected_option = input.selected_option;
        const latestFeedback=record.feedback.at(-1);
        if(latestFeedback.kind==='accept' && latestFeedback.option_id!==record.selected_option)record.review_status='pending';
      }
      feedback.status = input.status;
      feedback.result = {summary:input.summary,evidence:clone(input.evidence),at:now};
    } else throw new Error('Unknown decision action.');
    record.revision++;
    record.updated_at = now;
  }
  record.history.push({action:command.action,actor,at:now,revision:record.revision,request_id:command.request_id});
  const result = clone(record);
  next.receipts[key] = {fingerprint,result};
  return {state:next,result,replayed:false};
}
