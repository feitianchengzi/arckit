import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { projectWithCases } from './helpers/ledger-cases.mjs';
import { readLedgerSnapshot } from '../../../entry/skills/arckit-development-ledger/scripts/loop-snapshot.mjs';
import { caseContext, prepareCaseCommand, runCaseCommand } from '../../../entry/skills/arckit-development-ledger/scripts/case-command.mjs';

const script = fileURLToPath(new URL('../../../entry/skills/arckit-development-ledger/scripts/case-command.mjs', import.meta.url));
async function fixture(t, count = 1) {
  const root = await projectWithCases(count);
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const snapshot = readLedgerSnapshot(root);
  const record = snapshot.canonical.active_cases.at(-1).record;
  const selectedRef = `case-gap:${record.id}:GAP-WORK`;
  const options = { caseId: record.id, selectedRef, conclusion: 'realization' };
  fs.writeFileSync(path.join(root, 'snapshot.json'), JSON.stringify(snapshot));
  return { root, snapshot, record, options };
}
function completeDraft(snapshot, options) {
  const command = prepareCaseCommand(snapshot, options);
  Object.assign(command.selection, { basis: 'Exercise the selected fixture.', comparison_summary: 'Compare all candidates.', fresh_discovery_summary: 'No new work.' });
  for (const item of command.selection.considered) {
    item.disposition ??= 'deferred'; item.reason = 'Fixture comparison.';
  }
  Object.assign(command.planned_transition, { goal: 'Validate the fixture behavior.', expected_state_change: 'Record progress without closing the gap.' });
  Object.assign(command.planned_transition.selection_assessment, {
    scope: 'Fixture CLI', maintenance_object: 'Fixture command transport', implementation_carriers: ['fixture:source'],
    activation: 'Execute fixture', verification: 'Run regression', invariant_refs: [snapshot.canonical.project_state.software_invariants[0].id],
    acceptance: ['Command is accepted with a round receipt'], expected_fact_refs: ['fixture:intent'], boundary_reason: 'One transport contract.',
  });
  for (const item of command.invariant_assessment.judgments) {
    item.disposition = 'not_relevant'; item.reason = 'Synthetic fixture isolates protocol transport.';
  }
  command.claim.facts_added.push({ ref: 'local:fact:verified', statement: 'Fixture verified.', basis: 'Test harness', evidence: ['fixture:test'] });
  command.evidence = ['fixture:test']; command.round_outcome = 'partial'; command.unresolved = ['Remaining fixture work'];
  return command;
}
function cli(root, args, input) {
  const result = spawnSync(process.execPath, [script, ...args], { cwd: root, input, encoding: 'utf8' });
  assert.equal(result.error, undefined);
  assert.equal(result.stderr, '');
  return { status: result.status, receipt: JSON.parse(result.stdout) };
}

test('Case context selects by explicit identity, never array order or a unique-case guess', async t => {
  const { snapshot, record } = await fixture(t, 2);
  const before = JSON.stringify(snapshot);
  const context = caseContext(snapshot, record.id);
  assert.equal(context.case_updated_at, record.updated_at);
  assert.equal(context.selection_token, snapshot.selection_tokens[record.id]);
  assert.throws(() => caseContext(snapshot, ''), /unique active Case/);
  assert.throws(() => caseContext(snapshot, 'missing'), /unique active Case/);
  assert.equal(JSON.stringify(snapshot), before);
  snapshot.case_revisions.find(item => item.case_id === record.id).updated_at = 'stale';
  assert.throws(() => caseContext(snapshot, record.id), /disagree/);
});

test('prepare binds the observed token and explicit conclusion without inheriting prior judgments', async t => {
  const { root, snapshot, options } = await fixture(t, 2);
  const combinations = {
    exploration: ['exploration', false, false], establishment: ['establishment', false, false],
    expectations: ['establishment', true, false], realization: ['establishment', false, true],
  };
  for (const [conclusion, expected] of Object.entries(combinations)) {
    const draft = prepareCaseCommand(snapshot, { ...options, conclusion });
    const a = draft.planned_transition.selection_assessment;
    assert.deepEqual([a.conclusion_kind, a.establishes_expectations, a.delivers_realization], expected);
    assert.equal(draft.selection.snapshot_token, snapshot.selection_tokens[options.caseId]);
    assert.equal(draft.case_updated_at, undefined); assert.equal(draft.project_revision, undefined);
    assert.equal(draft.selected_gap, undefined);
    assert.ok(draft.selection.considered.some(item => item.disposition === null));
    assert.ok(draft.invariant_assessment.judgments.every(item => item.disposition === null));
    const before = readLedgerSnapshot(root).snapshot_token;
    const result = cli(root, ['apply', '--input', '-'], JSON.stringify(draft));
    assert.equal(result.status, 1); assert.equal(result.receipt.error.kind, 'claim_invalid');
    assert.equal(readLedgerSnapshot(root).snapshot_token, before);
  }
  assert.throws(() => prepareCaseCommand(snapshot, { ...options, conclusion: 'guess' }), /Choose conclusion/);
  assert.throws(() => prepareCaseCommand(snapshot, { ...options, selectedRef: snapshot.candidate_catalog.persisted_candidates[0].ref }), /explicitly selected Case/);
});

test('actual CLI context and prepare return JSON; all malformed input paths also return JSON', async t => {
  const { root, options } = await fixture(t);
  const context = cli(root, ['context', '--snapshot', 'snapshot.json', '--case', options.caseId]);
  assert.equal(context.status, 0); assert.equal(context.receipt.result.case_id, options.caseId);
  const draft = cli(root, ['prepare', '--snapshot', 'snapshot.json', '--case', options.caseId, '--selected-ref', options.selectedRef, '--conclusion', 'realization']);
  assert.equal(draft.status, 0); assert.equal(draft.receipt.result.schema_version, 'arckit-semantic-case-command/v1');
  for (const [args, input, kind] of [
    [['apply', '--input', '-'], '{broken', 'invalid_json'],
    [['apply', '--input', '-'], '', 'invalid_json'],
    [['apply', '--input', '-'], JSON.stringify(draft.receipt), 'command_failed'],
    [['apply', '--input', 'missing.json'], undefined, 'command_failed'],
    [['apply', '--input'], undefined, 'command_failed'],
    [['apply', '--input', '-', '--input', '-'], '{}', 'command_failed'],
    [['apply', '--unknown', 'x'], undefined, 'command_failed'],
  ]) {
    const failed = cli(root, args, input);
    assert.equal(failed.status, 1); assert.equal(failed.receipt.ok, false); assert.equal(failed.receipt.error.kind, kind);
  }
});

test('contradictory claim is rejected without writes or auto-correction, repaired claim can validate and apply', async t => {
  const { root, snapshot, options } = await fixture(t);
  const command = completeDraft(snapshot, options);
  command.planned_transition.selection_assessment.conclusion_kind = 'exploration';
  const original = JSON.stringify(command);
  const before = readLedgerSnapshot(root).snapshot_token;
  const rejected = cli(root, ['apply', '--input', '-'], original);
  assert.equal(rejected.status, 1); assert.equal(rejected.receipt.error.kind, 'claim_invalid');
  assert.match(rejected.receipt.error.reason, /exploration cannot claim/);
  assert.equal(JSON.stringify(command), original);
  assert.equal(readLedgerSnapshot(root).snapshot_token, before);
  command.planned_transition.selection_assessment.conclusion_kind = 'establishment';
  const checked = cli(root, ['validate', '--input', '-'], JSON.stringify(command));
  assert.equal(checked.status, 0); assert.equal(checked.receipt.result.written, false);
  assert.equal(readLedgerSnapshot(root).snapshot_token, before);
  const applied = cli(root, ['apply', '--input', '-'], JSON.stringify(command));
  assert.equal(applied.status, 0); assert.equal(applied.receipt.result.written, true);
  assert.equal(applied.receipt.result.command_receipt.status, 'accepted');
  const fresh = readLedgerSnapshot(root, { afterCommitToken: applied.receipt.result.post_commit_snapshot_token });
  assert.equal(fresh.observed_after_commit, true);
  assert.equal(fresh.canonical.active_cases[0].record.content_revision, 1);
  // Replaying the exact claim must not refresh its token and duplicate a fact.
  const stale = cli(root, ['apply', '--input', '-'], JSON.stringify(command));
  assert.equal(stale.status, 1); assert.equal(stale.receipt.error.kind, 'snapshot_stale');
  assert.equal(readLedgerSnapshot(root).snapshot_token, fresh.snapshot_token);
});

test('missing project is a structured infrastructure failure, not an empty output or success', async () => {
  const receipt = await runCaseCommand(['apply', '--input', '-'], { projectRoot: '/nonexistent-arckit-command-fixture',
    readInput: () => JSON.stringify({ schema_version: 'arckit-semantic-case-command/v1' }) });
  assert.equal(receipt.ok, false); assert.ok(receipt.error.reason);
});
