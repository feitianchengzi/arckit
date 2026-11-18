#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyRuntimeLedgerWriteback } from './runtime-writeback.mjs';

// These are explicit Agent choices, not classifications inferred from prose.
const conclusions = {
  exploration: ['exploration', false, false],
  establishment: ['establishment', false, false],
  expectations: ['establishment', true, false],
  realization: ['establishment', false, true],
};

export function caseContext(snapshot, caseId) {
  if (snapshot?.schema_version !== 'arckit-ledger-snapshot/v1' || snapshot.state_availability !== 'available') {
    throw new Error('An available arckit-ledger-snapshot/v1 is required.');
  }
  const matches = snapshot.canonical?.active_cases?.filter(item => item.record?.id === caseId) || [];
  const revisions = snapshot.case_revisions?.filter(item => item.case_id === caseId) || [];
  const token = snapshot.selection_tokens?.[caseId];
  if (matches.length !== 1 || revisions.length !== 1 || !token) throw new Error(`No unique active Case context for ${caseId}.`);
  const { ref, record } = matches[0];
  const revision = revisions[0];
  if (revision.ref !== ref || revision.updated_at !== record.updated_at || revision.content_revision !== record.content_revision) {
    throw new Error('Snapshot Case identity and revision disagree. Read a fresh snapshot.');
  }
  return { case_id: caseId, case_ref: ref, case_updated_at: record.updated_at,
    content_revision: record.content_revision, project_revision: snapshot.project_revision, selection_token: token };
}

export function prepareCaseCommand(snapshot, { caseId, selectedRef, conclusion }) {
  const context = caseContext(snapshot, caseId);
  if (!Object.hasOwn(conclusions, conclusion)) throw new Error('Choose conclusion: exploration, establishment, expectations or realization.');
  const candidates = snapshot.candidate_catalog?.persisted_candidates || [];
  const matches = candidates.filter(item => item.ref === selectedRef && item.case_id === caseId);
  if (matches.length !== 1) throw new Error('selected-ref must identify one ready candidate in the explicitly selected Case.');
  const [conclusionKind, establishesExpectations, deliversRealization] = conclusions[conclusion];
  // Empty decisions deliberately fail validation until the Agent supplies them.
  // Never clone a prior round's acceptance, evidence or semantic judgments.
  return {
    schema_version: 'arckit-semantic-case-command/v1', case_id: caseId,
    selection: { snapshot_token: context.selection_token, selected_ref: selectedRef,
      basis: '', comparison_summary: '', fresh_discovery_summary: '',
      considered: candidates.map(item => ({ ref: item.ref, source: 'persisted',
        eligibility: item.kind === 'project_gap' ? 'case_required' : 'ready',
        disposition: item.ref === selectedRef ? 'selected' : null,
        priority_basis: structuredClone(item.gap.priority_basis), reason: '' })) },
    planned_transition: { goal: '', expected_state_change: '', selection_assessment: {
      context_ref: null, scope: '', maintenance_object: '', implementation_carriers: [], activation: '', verification: '',
      conclusion_kind: conclusionKind, establishes_expectations: establishesExpectations, delivers_realization: deliversRealization,
      invariant_refs: [], acceptance: [], prerequisites: [], expected_fact_refs: [], boundary_reason: '', deferred: [],
    } },
    fresh_gap: null,
    claim: { resolve_selected_gap: null, facts_added: [], facts_superseded: [], impacts_added: [], impacts_updated: [],
      gaps_added: [], gaps_cancelled: [], resolved_open_questions: [], completed_handoffs: [],
      completion_review_result: null, resolved_review_findings: [], review_budget_extension: null },
    project_claim: { decision_changes: [], invariant_changes: [], project_gap_changes: [], selection_context_change: null, evidence: [] },
    invariant_assessment: { judgments: snapshot.canonical.project_state.software_invariants.map(item => ({
      invariant_ref: `project:invariant:${item.id}`, disposition: null, reason: '', fact_refs: [], evidence: [], gap_refs: [],
    })) },
    evidence: [], unresolved: [], round_outcome: null,
  };
}

export async function submitCaseCommand(projectRoot, command, { dryRun = false } = {}) {
  // The existing materializer retains locking, freshness and all semantic guards.
  // No fresh token is substituted into the Agent's submitted claim.
  return applyRuntimeLedgerWriteback({ projectRoot, runtimeResult: { case_command: command },
    gate: { allowed: true, reasons: ['Direct Agent invocation within its authorized workspace.'] }, dryRun });
}

export async function runCaseCommand(argv, { projectRoot = process.cwd(), readInput = file => fs.readFileSync(file === '-' ? 0 : file, 'utf8') } = {}) {
  const [operation, ...rest] = argv;
  try {
    const allowed = { context: ['snapshot', 'case'], prepare: ['snapshot', 'case', 'selected-ref', 'conclusion'],
      validate: ['input'], apply: ['input'] }[operation];
    if (!allowed) throw new Error('Usage: case-command.mjs context|prepare|validate|apply <options>');
    const args = {};
    for (let i = 0; i < rest.length; i += 2) {
      const key = rest[i].slice(2), value = rest[i + 1];
      if (!rest[i].startsWith('--') || !allowed.includes(key) || Object.hasOwn(args, key) || !value || value.startsWith('--')) {
        throw new Error(`Invalid or duplicate option: ${rest[i]}`);
      }
      args[key] = value;
    }
    for (const key of allowed) if (!args[key]) throw new Error(`Missing --${key}`);
    let result;
    if (operation === 'context' || operation === 'prepare') {
      const snapshot = JSON.parse(readInput(args.snapshot));
      result = operation === 'context' ? caseContext(snapshot, args.case)
        : prepareCaseCommand(snapshot, { caseId: args.case, selectedRef: args['selected-ref'], conclusion: args.conclusion });
    } else {
      const command = JSON.parse(readInput(args.input));
      if (command?.schema_version !== 'arckit-semantic-case-command/v1') throw new Error('Input must be a semantic Case command, not a CLI envelope or a prior receipt.');
      result = await submitCaseCommand(projectRoot, command, { dryRun: operation === 'validate' });
    }
    const ok = !result.rejection && (operation !== 'apply' || result.written === true);
    return { schema_version: 'arckit-case-command-cli/v1', operation, ok, result, error: result.rejection || null };
  } catch (error) {
    return { schema_version: 'arckit-case-command-cli/v1', operation: operation || '', ok: false, result: null,
      error: { kind: error instanceof SyntaxError ? 'invalid_json' : 'command_failed', reason: error.message } };
  }
}

if (path.resolve(process.argv[1] || '') === fileURLToPath(import.meta.url)) {
  const receipt = await runCaseCommand(process.argv.slice(2));
  console.log(JSON.stringify(receipt, null, 2));
  process.exitCode = receipt.ok ? 0 : 1;
}
