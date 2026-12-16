#!/usr/bin/env node
// Host adapter state is separate from canonical Project/Case records.
import fs from 'node:fs';
import { taskCloseoutResultIssue } from './auto-delivery-contract.mjs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { withProjectCommitLock } from './project-commit-lock.mjs';
import { readLedgerSnapshot } from './loop-snapshot.mjs';
import { readCaseRecord, auditCaseRecord, validateCaseRecord } from './development-case.mjs';

const hash = x => createHash('sha256').update(JSON.stringify(x)).digest('hex');
const dispositions = ['continue', 'waiting_user', 'waiting_external', 'completed'];
const nonempty = x => typeof x === 'string' && x.trim();
function location(root, id) {
  if (!nonempty(id)) throw Error('Auto execution identity is required.');
  return path.join(root, 'arckit/cases/auto', `${hash(id)}.json`);
}
function save(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  try { fs.writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', { mode: 0o600 }); fs.renameSync(temp, file); }
  finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
}
function record(root, id) {
  const value = JSON.parse(fs.readFileSync(location(root, id), 'utf8'));
  if (value.schema_version !== 'arckit-auto-record/v1' || value.execution_id !== id
    || !Number.isSafeInteger(value.revision) || value.revision < 0 || !Array.isArray(value.case_chain)) throw Error('Invalid Auto record identity or version.');
  return value;
}
function cases(root, binding) {
  return binding.map(link => {
    if (!/^CASE-\d{8}-\d+$/.test(link.case_id)) throw Error('Invalid Case identity.');
    const refs = ['active', 'closed'].flatMap(dir => {
      const folder = path.join(root, 'arckit/cases', dir);
      return fs.existsSync(folder) ? fs.readdirSync(folder).filter(name => name === `${link.case_id}.md` || (name.startsWith(`${link.case_id}-`) && name.endsWith('.md'))).map(name => `arckit/cases/${dir}/${name}`) : [];
    });
    const found = refs.filter(ref => fs.existsSync(path.join(root, ref)));
    if (found.length !== 1) throw Error(`Case missing or ambiguous: ${link.case_id}`);
    const file = path.join(root, found[0]);
    if (!fs.realpathSync(file).startsWith(fs.realpathSync(root) + path.sep)) throw Error('Case escapes workspace.');
    const { record: value } = readCaseRecord(file);
    const errors = validateCaseRecord(value, file);
    if (errors.length) throw Error(errors.join('\n'));
    return { ref: found[0], record: value, resolution: auditCaseRecord(value, value.updated_at), digest: hash(value) };
  });
}
function current(root, state) {
  const snapshot = readLedgerSnapshot(root);
  if (snapshot.state_availability !== 'available') throw Error('Ledger unavailable: recover protocol before ordinary work.');
  const bound = cases(root, state.case_chain);
  return { snapshot, bound, token: hash([state.goal_version, bound.map(c => c.digest)]) };
}
export async function prepareAuto({ projectRoot, executionId, goal, checkpoint = null, resumeToken = null }) {
  return withProjectCommitLock(projectRoot, () => {
    const file = location(projectRoot, executionId);
    let state = fs.existsSync(file) ? record(projectRoot, executionId) : {
      schema_version: 'arckit-auto-record/v1', execution_id: executionId, revision: 0,
      case_chain: checkpoint?.case_chain || [], handoff: null, delivery: null
    };
    const version = hash(goal);
    if (state.goal_version !== version) {
      state = { ...state, goal, goal_version: version, handoff: null, delivery: null, progress: null, revision: state.revision + 1 };
    }
    // A durable checkpoint is a migration source, not a newly inferred Case binding.
    if (checkpoint?.pending_continuation && hash(checkpoint.pending_continuation) !== state.continuation_token) {
      state.continuation_token = hash(checkpoint.pending_continuation); state.handoff = null; state.delivery = null; state.revision++;
    }
    if (resumeToken && resumeToken !== state.resume_token) {
      state.resume_token = resumeToken;
      if (['waiting_user', 'waiting_external'].includes(state.handoff?.disposition)) state.handoff = null;
      state.revision++;
    }
    save(file, state);
    return { execution_id: executionId, goal_version: version, state_file: file };
  });
}
export async function readAuto({ projectRoot, executionId, goalVersion }) {
  return withProjectCommitLock(projectRoot, () => {
    try {
      const state = record(projectRoot, executionId);
      if (goalVersion && state.goal_version !== goalVersion) throw Error('Auto goal changed.');
      const { bound, token } = current(projectRoot, state);
      const handoff = state.handoff?.state_token === token ? state.handoff : null;
      const complete = bound.length > 0 && bound.every(c => c.record.status === 'closed' && c.resolution.status === 'resolved');
      const disposition = handoff?.disposition === 'completed' && !complete ? null : handoff?.disposition;
      return {
        schema_version: 'arcorbit-auto-status/v1', execution_id: executionId, goal_version: state.goal_version,
        revision: state.revision, state_token: token, valid: Boolean(disposition), disposition: disposition || null,
        progress: state.progress || null,
        reason: handoff?.reason || state.progress?.summary || (bound.length ? 'Read current state and persist a fresh execution handoff.' : 'Bind the authorized Case before reporting execution state.'),
        next_prompt: handoff?.next_prompt || '', evidence: handoff?.evidence || [],
        watch_paths: [path.dirname(location(projectRoot, executionId)), path.join(projectRoot, 'arckit/cases/active'), path.join(projectRoot, 'arckit/cases/closed'), path.join(projectRoot, 'arckit/project')],
        domain: { case_chain: state.case_chain, case_id: state.case_chain.at(-1)?.case_id || '', complete,
          rounds: bound.flatMap(c => c.record.rounds.map(r => ({ ...r, case_id: c.record.id }))) },
        delivery: state.delivery?.goal_version === state.goal_version && state.delivery?.state_token === token ? state.delivery : null
      };
    } catch (error) {
      return { schema_version: 'arcorbit-auto-status/v1', execution_id: executionId, goal_version: goalVersion,
        valid: false, disposition: null, reason: error.message, watch_paths: [path.join(projectRoot, 'arckit/cases')] };
    }
  });
}
export async function updateAuto({ projectRoot, executionId, input }) {
  return withProjectCommitLock(projectRoot, () => {
    const state = record(projectRoot, executionId);
    if (input.expected_revision !== state.revision) throw Error('Auto handoff changed; read before submitting.');
    if (input.goal_version !== state.goal_version) throw Error('Auto goal changed; reread host context.');
    const { bound, token } = current(projectRoot, state);
    if (input.state_token !== token) throw Error('Auto state changed; read before submitting.');
    if (!nonempty(input.reason) || !Array.isArray(input.evidence) || !input.evidence.length || !input.evidence.every(nonempty)) throw Error('Reason and evidence are required.');
    if (input.action === 'bind') {
      if (state.case_chain.some(c => c.case_id === input.case_id)) return state;
      if (bound.some(c => c.resolution.status !== 'resolved')) throw Error('Finish the bound Case before adding a successor.');
      const candidate = cases(projectRoot, [{ case_id: input.case_id }])[0];
      if (input.case_updated_at !== candidate.record.updated_at) throw Error('Case changed before binding.');
      const previous = state.case_chain.at(-1)?.case_id || '';
      state.case_chain.push({ case_id: input.case_id, predecessor_case_id: previous,
        discovery: previous ? { source_case_id: previous, summary: input.reason, evidence: input.evidence } : null });
      state.handoff = null; state.delivery = null;
    } else if (input.action === 'progress') {
      if (!nonempty(input.summary)) throw Error('Progress summary is required.');
      state.progress = { summary: input.summary, selected_gap_id: input.selected_gap_id || '', evidence: input.evidence, observed_at: new Date().toISOString() };
      state.handoff = null;
    } else if (input.action === 'handoff') {
      if (!dispositions.includes(input.disposition)) throw Error('Invalid disposition.');
      if (input.disposition === 'completed' && (!bound.length || bound.some(c => c.record.status !== 'closed' || c.resolution.status !== 'resolved'))) throw Error('Completion requires accepted current Case reviews.');
      if (input.disposition !== 'completed' && !nonempty(input.next_prompt)) throw Error('Continuation or wait requires a concrete next instruction.');
      state.progress = null;
      state.handoff = { disposition: input.disposition, reason: input.reason, evidence: input.evidence, next_prompt: input.next_prompt || '', state_token: token };
      if (input.disposition !== 'completed') state.delivery = null;
    } else if (input.action === 'delivery') {
      if (state.handoff?.disposition !== 'completed' || state.handoff.state_token !== token) throw Error('Delivery requires current completed work.');
      const deliveryIssue = taskCloseoutResultIssue(input.result);
      if (deliveryIssue) throw Error(`Invalid delivery result: ${deliveryIssue}`);
      state.delivery = { ...input.result, goal_version: state.goal_version, state_token: token };
    } else throw Error('Unknown Auto command.');
    state.revision++; save(location(projectRoot, executionId), state); return state;
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [command, id, file] = process.argv.slice(2);
  const args = { projectRoot: process.cwd(), executionId: id };
  try {
    const result = command === 'read' ? await readAuto(args) : command === 'update'
      ? await updateAuto({ ...args, input: JSON.parse(fs.readFileSync(file === '-' ? 0 : file, 'utf8')) }) : (() => { throw Error('Usage: auto-state.mjs read <execution-id> | update <execution-id> <input.json|->'); })();
    console.log(JSON.stringify(result, null, 2));
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
