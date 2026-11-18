import { executionOutcome } from "../automation/execution-outcome.mjs";
import { isExecutionCheckpoint, acceptLedgerCheckpoint, acceptCloseoutCheckpoint } from '../automation/execution-checkpoint.mjs';
import { taskCloseoutMessageStatus } from '../task-closeout-contract.mjs';
const VISIBLE_TOOL_ITEM_TYPES = new Set(["commandExecution", "toolCall", "webSearch", "fileChange"]);
const MAX_NON_AGENT_RUN_MESSAGES = 200;

function createRunActivity(run) {
  const timestamp = run.started_at || new Date().toISOString();
  return {
    schema_version: "desktop-run-activity/v3",
    projection_revision: 0,
    run_id: run.id || "",
    task_id: run.task_id || "",
    case_id: "",
    entry_capability: "runtime",
    operator: run.operator || "desktop",
    status: run.status || "running",
    phase: run.adapter === "dry-run" ? "dry-run" : "starting",
    phase_label: run.adapter === "dry-run" ? "Dry run" : "Starting runtime",
    current_step: run.adapter === "dry-run" ? "Generating Agent invocation" : "Launching Runtime",
    started_at: timestamp,
    updated_at: timestamp,
    last_event_at: timestamp,
    round_index: 0,
    thread_id: run.thread_id || "",
    turn_id: "",
    plan: [],
    controller_frame: null,
    execution_gate: null,
    executor_binding: null,
    loop_handoff: null,
    agent_loop_result: null,
    artifact_ownership_scan: null,
    round_state: "planned",
    round_state_history: [],
    round_candidates: null,
    round_selection: null,
    gap_rounds: [],
    ledger_stage: null,
    gate_result: null,
    ledger_write_result: null,
    ledger_write_receipts: [],
    closeout_result: null,
    agent_repairs: [],
    context_compactions: [],
    agent_text: "",
    reasoning_text: "",
    command_output: "",
    messages: [normalizeRunMessage({
      id: `runtime:${run.id || "run"}:started`, role: "system", actor: "runtime", actor_label: "Runtime",
      kind: "status", content: run.task ? `开始执行：${truncate(run.task, 600)}` : "Runtime 已启动。", status: "active", created_at: timestamp
    })],
    timeline: [],
    token_usage: emptyTokenUsage(),
    usage_warnings: [],
    performance: emptyPerformance(),
    validation_valid: null,
    error: ""
  };
}

function applyRunEvent(run, { parsed }) {
  const event = parsed?.event;
  if (!event) return run.activity;
  const activity = run.activity || createRunActivity(run);
  run.activity = activity;
  const now = new Date().toISOString();
  activity.updated_at = now;
  activity.last_event_at = now;

  switch (event.type) {
    case 'runtime.auto.binding':
      activity.auto_binding = event.binding;
      break;
    case 'runtime.auto.observed': {
      const status = event.status;
      activity.auto_status = status;
      activity.current_step = status.reason;
      if (status.domain) {
        activity.case_id = status.domain.case_id;
        activity.gap_rounds = status.domain.rounds.map(r => ({
          round_id: `${r.case_id}:${r.round}`, round_index: r.round, case_id: r.case_id, selected_gap_id: r.selected_gap?.id || '',
          goal: r.goal, selection_summary: r.gap_selection?.comparison_summary || '',
          outcome: r.outcome, status: 'completed', finished_at: r.occurred_at,
          project_revision: r.project_state_delta?.project_revision || null
        }));
      }
      break;
    }
    case 'runtime.execution_checkpoint':
      if (isExecutionCheckpoint(event.checkpoint)) {
        activity.execution_checkpoint = structuredClone(event.checkpoint);
        activity.case_id = event.checkpoint.case_id;
        if (event.checkpoint.phase === 'loop') activity.closeout_result = null;
      }
      break;
    case "runtime.lifecycle.span.completed":
      // Only the failed session is terminal; inner spans may be retried successfully.
      if (event.name === "runtime.session" && event.status === "error" && typeof event.error?.message === "string") {
        activity.error = event.error.message;
      }
      break;
    case "runtime.session_round.started":
      activity.round_index = Number(event.round_index || activity.round_index || 0);
      updateGapRound(activity, event, { status: "running", started_at: now });
      updateRunActivity(run, { phase: "agent-loop", current_step: `Starting gap round ${activity.round_index}` });
      break;
    case "runtime.agent_loop.started":
      updateRunActivity(run, { phase: "agent-loop", current_step: "Codex Agent is advancing one Case gap" });
      upsertMessage(activity, {
        id: `agent:${activity.round_index}:status`, role: "assistant", actor: "agent", actor_label: "Codex Agent", kind: "status",
        content: "Agent 正在推进一个 Case gap。", status: "active"
      });
      break;
    case "runtime.execution_progress": {
      activity.execution_progress = event.progress;
      const observation = event.progress?.recent_rounds?.at(-1);
      if (observation) updateGapRound(activity, event, {
        task_progress: observation.task_progress,
        continuation: observation.continuation,
      });
      break;
    }
    case "runtime.agent_loop.completed":
      activity.case_id = event.case_id || activity.case_id;
      activity.agent_loop_result = {
        action: event.action || "",
        summary: event.summary || "",
        case_id: event.case_id || ""
      };
      updateGapRound(activity, event, {
        case_id: event.case_id || "",
        work_summary: event.summary || "Agent Loop 已完成。",
      });
      upsertMessage(activity, {
        id: `agent:${activity.round_index}:result`, role: "assistant", actor: "agent", actor_label: "Codex Agent", kind: "result",
        content: event.summary || "Agent Loop 已完成。", status: "completed"
      });
      break;
    case "runtime.round_candidates":
      activity.round_candidates = {
        snapshot_token: event.snapshot_token || "",
        candidate_catalog: event.candidate_catalog || { persisted_candidates: [], persisted_obligations: [] }
      };
      upsertMessage(activity, {
        id: `runtime:round-candidates:${event.round_index || "current"}`,
        role: "system", actor: "runtime", actor_label: "ArcOrbit", kind: "round",
        content: candidateCatalogSummary(event), status: "completed"
      });
      break;
    case "runtime.round_selection":
      activity.round_selection = event.gap_selection || null;
      updateGapRound(activity, event, {
        case_id: event.case_id || "",
        selected_gap: event.selected_gap || null,
        gap_selection: event.gap_selection || null,
      });
      upsertMessage(activity, {
        id: `runtime:round-selection:${event.round_index || "current"}`,
        role: "system", actor: "runtime", actor_label: "ArcOrbit", kind: "round",
        content: gapSelectionSummary(event), status: "completed"
      });
      break;
    case "runtime.context_compaction.started":
      updateCompaction(activity, event, "running");
      updateRunActivity(run, { phase: "context-compacting", current_step: "Compacting the current Codex thread" });
      break;
    case "runtime.context_compaction.completed":
      updateCompaction(activity, event, "completed");
      updateRunActivity(run, { phase: "agent-loop", current_step: "Context compacted; continuing the next gap" });
      break;
    case "runtime.agent_repair.requested": {
      const repair = {
        attempt: Number(event.attempt || 0),
        max_attempts: Number(event.max_attempts || 0),
        kind: event.rejection?.kind || "runtime_result_rejected",
        reason: event.rejection?.reason || "The Runtime rejected the previous Agent result.",
        issues: event.rejection?.issues || [],
        case_id: event.case_id || "",
        selected_gap_id: event.selected_gap_id || "",
        requested_at: now
      };
      activity.agent_repairs ||= [];
      activity.agent_repairs.push(repair);
      activity.agent_repairs = activity.agent_repairs.slice(-20);
      updateRunActivity(run, {
        phase: "agent-repair",
        current_step: `Agent repair ${repair.attempt}/${repair.max_attempts}: ${repair.reason}`
      });
      upsertMessage(activity, {
        id: `runtime:agent-repair:${event.round_index || activity.round_index || "current"}:${repair.attempt}`,
        role: "system",
        actor: "runtime",
        actor_label: "ArcOrbit",
        kind: "recovery",
        content: `Trusted validation rejected the previous claim; the same Agent is correcting it (${repair.attempt}/${repair.max_attempts}).`,
        detail: repair.reason,
        status: "active"
      });
      break;
    }
    case "codex.thread.start.completed":
    case "codex.thread.resume.completed":
    case "codex.thread.reused":
    case "codex.thread.started":
      activity.thread_id = event.thread_id || activity.thread_id;
      break;
    case "codex.thread.recovery_fallback":
      activity.thread_id = event.thread_id || activity.thread_id;
      addUsageWarning(activity, {
        id: `thread-recovery-${event.thread_id}`, type: "thread_recovery_fallback", lane: "agent",
        message: `Persisted thread ${event.missing_thread_id || ""} was unavailable; Runtime created ${event.thread_id || ""}.`, evidence: event.reason || ""
      });
      break;
    case "codex.thread.history.repaired":
      activity.thread_id = event.thread_id || activity.thread_id;
      addUsageWarning(activity, {
        id: `thread-history-repaired-${event.removed_from_turn_id || Date.now()}`,
        type: "thread_history_repaired",
        lane: "agent",
        message: `Removed unhealthy Codex history before turn ${event.removed_from_turn_id || "unknown"}.`,
        evidence: `${event.reason || "unsafe_text"}: ${Number(event.observed_length || 0)} > ${Number(event.limit || 0)}`
      });
      break;
    case "codex.output_guard.triggered":
      addUsageWarning(activity, {
        id: `agent-output-guard-${event.turn_id || Date.now()}`,
        type: "agent_output_guard",
        lane: "agent",
        message: "ArcOrbit interrupted unhealthy Codex output before it could poison the next retry.",
        evidence: `${event.reason || "unsafe_text"}: ${Number(event.observed_length || 0)} > ${Number(event.limit || 0)}`
      });
      break;
    case "codex.turn.start.completed":
    case "codex.turn.started":
      if (event.turn_id && event.turn_id !== activity.turn_id) {
        activity.agent_text = "";
        activity.reasoning_text = "";
        activity.command_output = "";
      }
      activity.thread_id = event.thread_id || activity.thread_id;
      activity.turn_id = event.turn_id || activity.turn_id;
      markTurn(activity, event, "running");
      break;
    case "codex.turn.completed":
      markTurn(activity, event, "completed");
      break;
    case "codex.thread.tokenUsage.updated":
      applyTokenUsage(activity, event);
      break;
    case "codex.command.duplicate.suppressed":
      addUsageWarning(activity, {
        id: `duplicate-command-${event.item_id || Date.now()}`, type: "duplicate_command", lane: "agent",
        message: event.warning || "An equivalent command is already running.", evidence: `${event.cwd || ""} ${event.command || ""}`.trim()
      });
      break;
    case "codex.agent_message.delta":
      activity.agent_text = appendLimited(activity.agent_text, event.text || "", 256_000);
      {
        const itemId = event.item_id || "";
        const turnId = event.turn_id || activity.turn_id;
        const id = agentOutputMessageId(activity, itemId, turnId);
        const existing = activity.messages.find((message) => message.id === id);
        projectAgentOutput(activity, {
          text: appendLimited(existing?.content, event.text || "", 256_000),
          itemId,
          turnId,
          status: "streaming"
        });
      }
      break;
    case "codex.reasoning.delta": {
      const delta = String(event.text || "");
      activity.reasoning_text = appendLimited(activity.reasoning_text, delta, 12_000);
      if (!delta.trim()) break;
      const id = reasoningMessageId(activity, event.item_id);
      const existing = activity.messages.find((message) => message.id === id);
      upsertMessage(activity, {
        id, role: "assistant", actor: "agent", actor_label: "Codex Agent", kind: "reasoning",
        content: appendLimited(existing?.content, delta, 12_000), status: "streaming", item_id: event.item_id || ""
      });
      break;
    }
    case "codex.command.output.delta":
      activity.command_output = appendLimited(activity.command_output, event.text || "", 12_000);
      break;
    case "codex.item.started":
      startCommand(activity, event);
      break;
    case "codex.item.completed":
      finishCommand(activity, event);
      projectCompletedItem(activity, event);
      break;
    case "runtime.agent_loop_result":
      activity.agent_loop_result = event.result || null;
      projectStructuredResult(activity, event.result, { turnId: event.turn_id || activity.turn_id, status: "completed" });
      break;
    case "runtime.task_closeout_result":
      activity.closeout_result = event.result || null;
      reduceCheckpoint(activity, (checkpoint) => acceptCloseoutCheckpoint(checkpoint, event.result));
      projectStructuredResult(activity, event.result, { turnId: event.turn_id || activity.turn_id, status: "completed" });
      updateRunActivity(run, { phase: "closeout", current_step: event.result?.summary || "Task closeout completed" });
      upsertMessage(activity, {
        id: `agent:closeout:${activity.turn_id || "final"}`, role: "assistant", actor: "agent", actor_label: "Codex Agent", kind: "closeout",
        content: event.result?.summary || "Git closeout completed.", status: taskCloseoutMessageStatus(event.result)
      });
      break;
    case "runtime.result":
      applyRuntimeResult(activity, event.result, event.validation);
      break;
    case "runtime.ledger_write.completed":
      applyLedgerWrite(activity, event.result, event);
      reduceCheckpoint(activity, (checkpoint) => acceptLedgerCheckpoint(checkpoint, event.result));
      break;
    case "runtime.round_closeout":
      activity.round_closeout = event.receipt || null;
      updateGapRound(activity, event, {
        case_id: event.receipt?.case_id || "",
        selected_gap: event.receipt?.selected_gap || null,
        gap_selection: event.receipt?.gap_selection || null,
        status: event.receipt?.status || "completed",
        outcome: gapRoundOutcome(event.receipt),
        finished_at: event.receipt?.occurred_at || now,
        project_revision: event.receipt?.resulting_state?.project_revision ?? null,
      });
      projectStructuredResult(activity, event.receipt, { turnId: activity.turn_id, status: "completed" });
      upsertMessage(activity, {
        id: `runtime:round-closeout:${event.round_index || "current"}`,
        role: "system", actor: "runtime", actor_label: "ArcOrbit", kind: "round",
        content: roundCloseoutSummary(event.receipt), status: "completed"
      });
      break;
    case "runtime.fresh_read.completed":
      activity.fresh_read_receipt = event.receipt || null;
      upsertMessage(activity, {
        id: `runtime:fresh-read:${event.round_index || "current"}`,
        role: "system", actor: "runtime", actor_label: "ArcOrbit", kind: "ledger",
        content: freshReadSummary(event.receipt), status: "completed"
      });
      break;
    default:
      if (event.type?.includes("error") || event.type?.endsWith(".failed")) activity.error = event.message || event.error || activity.error;
      break;
  }
  activity.timeline = activity.timeline.slice(-200);
  activity.messages = boundRunMessages(activity.messages);
  return activity;
}

function reduceCheckpoint(activity, reduce) {
  if (!isExecutionCheckpoint(activity.execution_checkpoint)) return;
  try {
    activity.execution_checkpoint = reduce(activity.execution_checkpoint);
    if (activity.execution_checkpoint.phase === 'loop') activity.closeout_result = null;
  } catch (error) {
    activity.error = error.message;
  }
}

function applyRuntimeResult(activity, result, validation) {
  if (!result) return;
  activity.round_state = result.round_state || activity.round_state;
  activity.round_state_history = result.round_state_history || activity.round_state_history;
  activity.controller_frame = result.controller_frame || activity.controller_frame;
  activity.execution_gate = result.execution_gate || activity.execution_gate;
  activity.executor_binding = result.executor_binding || activity.executor_binding;
  activity.agent_loop_result = result.agent_loop_result || activity.agent_loop_result;
  activity.artifact_ownership_scan = result.artifact_ownership_scan || activity.artifact_ownership_scan;
  activity.ledger_stage = result.ledger_stage || activity.ledger_stage;
  activity.loop_handoff = result.loop_handoff || activity.loop_handoff;
  activity.case_id = result.case_command?.case_id || result.case_transition?.case_id || result.case_control_handoff?.case_id || activity.case_id;
  activity.validation_valid = validation?.valid ?? activity.validation_valid;
  activity.current_step = result.summary || activity.current_step;
}

function updateGapRound(activity, event = {}, patch = {}) {
  activity.gap_rounds ||= [];
  const roundIndex = Number(event.round_index || activity.round_index || 0);
  if (!roundIndex) return null;
  let round = activity.gap_rounds.find((item) => item.round_index === roundIndex);
  if (!round) {
    round = {
      round_index: roundIndex,
      case_id: "",
      selected_gap_id: "",
      goal: "",
      selection_summary: "",
      work_summary: "",
      outcome: "",
      status: "running",
      started_at: patch.started_at || new Date().toISOString(),
      finished_at: "",
      project_revision: null,
    };
    activity.gap_rounds.push(round);
  }
  const selectedGap = patch.selected_gap;
  const selection = patch.gap_selection;
  if (patch.case_id) round.case_id = patch.case_id;
  if (selectedGap?.id) round.selected_gap_id = selectedGap.id;
  if (selectedGap?.goal) round.goal = selectedGap.goal;
  if (selection) {
    round.selection_summary = selection.comparison_summary || selection.basis || selection.fresh_discovery_summary || round.selection_summary;
    if (!round.selected_gap_id) round.selected_gap_id = selectedGapId(selection);
  }
  for (const key of ["work_summary", "outcome", "status", "started_at", "finished_at", "project_revision", "task_progress", "continuation"]) {
    if (patch[key] !== undefined && patch[key] !== "") round[key] = patch[key];
  }
  activity.gap_rounds.sort((left, right) => left.round_index - right.round_index);
  return round;
}

function selectedGapId(selection = {}) {
  const ref = selection.selected_ref || (selection.considered || []).find((item) => item.disposition === "selected")?.ref || "";
  return String(ref).split(":").at(-1) || "";
}

function gapRoundOutcome(receipt = {}) {
  return receipt.accepted_state_delta?.resolved_gap?.outcome
    || receipt.case_resolution?.reason
    || `${receipt.selected_gap?.id || "Gap"} closeout accepted.`;
}

function applyLedgerWrite(activity, result, event = {}) {
  activity.ledger_write_result = { parsed: result || null };
  if (result?.written) {
    appendAcceptedLedgerReceipt(activity, result, {
      roundIndex: event.round_index,
      acceptedAt: event.occurred_at
    });
    activity.ledger_stage = { ...(activity.ledger_stage || {}), status: "written", writeback_required: false };
    activity.loop_handoff = result.case_transition_result?.case_resolution?.loop_handoff || activity.loop_handoff;
  }
}

function roundCloseoutSummary(receipt = {}) {
  const acceptedFacts = receipt.accepted_state_delta?.facts_added?.length || 0;
  const acceptedGaps = receipt.accepted_state_delta?.gaps_added?.length || 0;
  const judgments = receipt.invariant_assessment?.judgments || [];
  const judgmentSummary = judgments.map((item) => `${item.invariant_ref}=${item.disposition}`).join("、") || "none";
  return `Round ${receipt.round || "?"} 已接受：${receipt.case_id || "Case"} / ${receipt.selected_gap?.id || "Gap"}；facts +${acceptedFacts}，gaps +${acceptedGaps}，invariants ${judgmentSummary}，Project revision ${receipt.resulting_state?.project_revision ?? "?"}。`;
}

function candidateCatalogSummary(event = {}) {
  const candidates = event.candidate_catalog?.persisted_candidates || [];
  const refs = candidates.map((item) => item.ref).filter(Boolean);
  const token = String(event.snapshot_token || "").slice(0, 12);
  return `Round ${event.round_index || "?"} persisted candidates (${refs.length})：${refs.join("、") || "none"}；snapshot ${token || "unknown"}。`;
}

function gapSelectionSummary(event = {}) {
  const selection = event.gap_selection || {};
  const considered = (selection.considered || []).map((item) => {
    const marker = item.disposition === "selected" ? "selected" : item.disposition || "considered";
    return `${item.ref || "unknown"} ${marker}（${item.reason || "no reason"}）`;
  });
  const fresh = selection.fresh_discovery_summary || "no fresh discovery summary";
  return `Gap 比较：${considered.join("；") || "no trace"}。Fresh discovery：${fresh}。`;
}

function freshReadSummary(receipt = {}) {
  const token = String(receipt.snapshot_token || "").slice(0, 12);
  return `Fresh-read 已确认写回后的 canonical state：Project revision ${receipt.project_revision ?? "?"}，snapshot ${token || "unknown"}。`;
}

function applyRunCommandResult(run, commandType, result) {
  const activity = run.activity || createRunActivity(run);
  run.activity = activity;
  const normalized = normalizeCommandResult(result);
  if (commandType === "gate-result") activity.gate_result = normalized;
  if (commandType === "write-ledger") {
    activity.ledger_write_result = normalized;
    if (normalized.parsed?.written) {
      appendAcceptedLedgerReceipt(activity, normalized.parsed);
      activity.ledger_stage = { ...(activity.ledger_stage || {}), status: "written", writeback_required: false };
      activity.loop_handoff = normalized.parsed.case_transition_result?.case_resolution?.loop_handoff || activity.loop_handoff;
    }
  }
  activity.updated_at = new Date().toISOString();
  return activity;
}

function appendAcceptedLedgerReceipt(activity, result, { roundIndex = 0, acceptedAt = "" } = {}) {
  if (result?.written !== true) return;
  activity.ledger_write_receipts ||= [];
  const receipt = {
    schema_version: "desktop-accepted-ledger-receipt/v1",
    receipt_id: acceptedLedgerReceiptId(result),
    round_index: Number(roundIndex || result?.round_closeout?.round || 0),
    accepted_at: acceptedAt || result?.round_closeout?.occurred_at || new Date().toISOString(),
    parsed: structuredClone(result)
  };
  if (!activity.ledger_write_receipts.some((item) => item.receipt_id === receipt.receipt_id)) {
    activity.ledger_write_receipts.push(receipt);
  }
}

function acceptedLedgerReceiptId(result) {
  const caseId = result?.command_receipt?.case_id
    || result?.case_control_result?.case_id
    || result?.case_transition_result?.case_id
    || "unknown-case";
  const kind = result?.case_control_result ? "case-control" : result?.command_receipt ? "semantic-command" : "case-transition";
  const commit = result?.post_commit_snapshot_token
    || result?.round_closeout?.post_commit_snapshot_token
    || result?.round_closeout?.occurred_at
    || result?.runtime_result_ref
    || "unknown-commit";
  return `${kind}:${caseId}:${commit}`;
}

function updateRunActivity(run, patch = {}) {
  const activity = run.activity || createRunActivity(run);
  run.activity = activity;
  Object.assign(activity, Object.fromEntries(Object.entries(patch).filter(([key]) => key !== "timeline")));
  if (patch.timeline) activity.timeline.push({ ...patch.timeline, at: patch.timeline.at || new Date().toISOString() });
  activity.updated_at = new Date().toISOString();
  return activity;
}

function addRunMessage(activity, message) {
  return upsertMessage(activity, message);
}

function upsertMessage(activity, message) {
  const normalized = normalizeRunMessage(message);
  const index = activity.messages.findIndex((item) => item.id === normalized.id);
  if (index >= 0) {
    normalized.created_at = activity.messages[index].created_at;
    normalized.revision = Number(activity.messages[index].revision || 1) + 1;
    activity.messages[index] = normalized;
  } else activity.messages.push(normalized);
  return normalized;
}

function normalizeRunMessage(message) {
  const now = new Date().toISOString();
  return {
    id: String(message.id || `message:${Date.now()}`), role: message.role || "system", actor: message.actor || "runtime",
    actor_label: message.actor_label || "Runtime", kind: message.kind || "status", content: String(message.content || ""),
    detail: String(message.detail || ""), status: message.status || "completed", created_at: message.created_at || now,
    updated_at: now, revision: Number(message.revision || 1),
    run_id: String(message.run_id || ""), task_id: String(message.task_id || ""),
    thread_id: String(message.thread_id || ""), turn_id: String(message.turn_id || ""),
    round_index: Number(message.round_index || 0), item_id: String(message.item_id || ""),
    structured_data: normalizeStructuredData(message.structured_data)
  };
}

function boundRunMessages(messages, nonAgentLimit = MAX_NON_AGENT_RUN_MESSAGES) {
  let remainingNonAgent = nonAgentLimit;
  return [...messages].reverse().filter((message) => {
    if (message.role === "assistant" || message.actor === "agent") return true;
    if (remainingNonAgent <= 0) return false;
    remainingNonAgent -= 1;
    return true;
  }).reverse();
}

function finalizeRunActivity(run, { status, exitCode, parsedResult, errorMessage }) {
  const activity = run.activity || createRunActivity(run);
  run.activity = activity;
  activity.status = status;
  activity.phase = status;
  activity.phase_label = status === "completed" ? "Completed" : status === "aborted" ? "Aborted" : "Failed";
  activity.current_step = summarizeRuntimeResult(status, parsedResult, errorMessage || (status === "failed" ? activity.error : ""));
  activity.error = errorMessage || activity.error;
  activity.exit_code = exitCode;
  activity.finished_at = new Date().toISOString();
  for (const round of activity.gap_rounds || []) {
    if (round.finished_at) continue;
    round.status = status;
    round.finished_at = activity.finished_at;
    if (!round.outcome) round.outcome = errorMessage || activity.current_step;
  }
  if (parsedResult?.runtime_result) applyRuntimeResult(activity, parsedResult.runtime_result, parsedResult.validation);
  if (parsedResult?.closeout_result) activity.closeout_result = parsedResult.closeout_result;
  if (isExecutionCheckpoint(parsedResult?.execution_checkpoint)) {
    activity.execution_checkpoint = structuredClone(parsedResult.execution_checkpoint);
    activity.case_id = parsedResult.execution_checkpoint.case_id;
    if (parsedResult.execution_checkpoint.phase === 'loop') activity.closeout_result = null;
  }
  activity.validation_valid = parsedResult?.validation?.valid ?? activity.validation_valid;
  activity.execution_outcome = executionOutcome({ result: parsedResult, activity, status });
  activity.execution_progress = parsedResult?.execution_progress || activity.execution_progress;
  upsertMessage(activity, {
    id: `runtime:${run.id}:finished`, role: "system", actor: "runtime", actor_label: "Runtime", kind: "status",
    content: activity.current_step, status: status === "completed" ? "completed" : "failed"
  });
  return activity;
}

function emptyTokenUsage() {
  return { schema_version: "runtime-token-usage/v2", summary: counts(), model_context_window: 0, max_context_utilization: 0, threads: [], turns: [], lanes: [], updated_at: "" };
}

function applyTokenUsage(activity, event) {
  const params = event.params || event.raw_rpc?.params || {};
  const usage = params.tokenUsage || {};
  const threadId = String(params.threadId || event.thread_id || "");
  const turnId = String(params.turnId || event.turn_id || "");
  if (!threadId || !turnId || !usage.total) return;
  const projection = activity.token_usage?.schema_version === "runtime-token-usage/v2" ? activity.token_usage : emptyTokenUsage();
  activity.token_usage = projection;
  const total = normalizeCounts(usage.total);
  const last = normalizeCounts(usage.last);
  const window = Math.max(0, Number(usage.modelContextWindow || 0));
  const utilization = window > 0 ? Math.min(last.input_tokens / window, 1) : 0;
  const existingThread = projection.threads.find((item) => item.thread_id === threadId);
  const baseline = projection.turns.find((item) => item.thread_id === threadId && item.turn_id === turnId)?.baseline_total || existingThread?.latest_total || counts();
  replaceBy(projection.threads, "thread_id", { thread_id: threadId, lane: "agent", latest_total: total, model_context_window: window, updated_at: new Date().toISOString() });
  replaceComposite(projection.turns, { thread_id: threadId, turn_id: turnId, lane: "agent", baseline_total: baseline, usage: subtract(total, baseline), last_request: last, model_context_window: window, context_utilization: utilization, updated_at: new Date().toISOString() });
  projection.summary = sum(projection.threads.map((item) => item.latest_total));
  projection.model_context_window = Math.max(0, ...projection.threads.map((item) => item.model_context_window));
  projection.max_context_utilization = Math.max(0, ...projection.turns.map((item) => item.context_utilization));
  projection.lanes = [{ lane: "agent", ...projection.summary }];
  projection.updated_at = new Date().toISOString();
  if (utilization >= 0.8) addUsageWarning(activity, {
    id: `context-pressure-${threadId}-${turnId}`, type: "context_pressure", lane: "agent",
    message: `Latest request uses ${(utilization * 100).toFixed(1)}% of the model context window.`, evidence: `${last.input_tokens}/${window}`
  });
}

function emptyPerformance() { return { turns: [], commands: [], model_time_ms: 0, command_time_ms: 0, slowest_command: null }; }
function markTurn(activity, event, status) {
  const turnId = event.turn_id || event.raw_rpc?.params?.turnId || event.raw_rpc?.params?.turn?.id || activity.turn_id;
  if (!turnId) return;
  const now = Date.now();
  const existing = activity.performance.turns.find((item) => item.turn_id === turnId);
  if (!existing) activity.performance.turns.push({ turn_id: turnId, thread_id: event.thread_id || activity.thread_id, started_at_ms: now, completed_at_ms: status === "completed" ? now : 0, duration_ms: 0 });
  else if (status === "completed") { existing.completed_at_ms = now; existing.duration_ms = Math.max(0, now - existing.started_at_ms); }
  activity.performance.model_time_ms = activity.performance.turns.reduce((sumValue, item) => sumValue + Number(item.duration_ms || 0), 0);
}

function startCommand(activity, event) {
  const item = event.item || event.params?.item || event.raw_rpc?.params?.item || {};
  if (!VISIBLE_TOOL_ITEM_TYPES.has(item.type)) return;
  if (item.type === "commandExecution") activity.performance.commands.push({ item_id: item.id || event.item_id || "", lane: "agent", command: item.command || item.cmd || "", cwd: item.cwd || "", started_at_ms: Number(item.startedAtMs || Date.now()), completed_at_ms: 0, duration_ms: 0, status: "running" });
  upsertMessage(activity, {
    id: `tool:item:${item.id || event.item_id}`, role: "tool", actor: "tool", actor_label: "Tool", kind: toolItemKind(item.type),
    content: toolItemContent(item), status: "streaming", item_id: item.id || event.item_id || ""
  });
}
function finishCommand(activity, event) {
  const item = event.item || event.params?.item || event.raw_rpc?.params?.item || {};
  const command = activity.performance.commands.find((entry) => entry.item_id === (item.id || event.item_id));
  if (!command) return;
  command.completed_at_ms = Number(item.completedAtMs || Date.now()); command.duration_ms = Math.max(0, command.completed_at_ms - command.started_at_ms); command.status = Number(item.exitCode ?? 0) === 0 ? "completed" : "failed";
  activity.performance.command_time_ms = activity.performance.commands.reduce((sumValue, entry) => sumValue + Number(entry.duration_ms || 0), 0);
  activity.performance.slowest_command = [...activity.performance.commands].sort((left, right) => right.duration_ms - left.duration_ms)[0] || null;
}

function projectCompletedItem(activity, event) {
  const item = event.item || event.params?.item || event.raw_rpc?.params?.item || {};
  if (!item.id) return;
  if (item.type === "reasoning") {
    const id = reasoningMessageId(activity, item.id);
    const existing = activity.messages.find((message) => message.id === id);
    const content = reasoningSummaryText(item.summary) || String(existing?.content || "").trim();
    if (content) {
      upsertMessage(activity, {
        id, role: "assistant", actor: "agent", actor_label: "Codex Agent", kind: "reasoning",
        content, status: "completed", item_id: item.id
      });
    } else if (existing) {
      activity.messages = activity.messages.filter((message) => message.id !== id);
    }
  }
  if (item.type === "agentMessage") {
    const id = agentOutputMessageId(activity, item.id, event.turn_id || activity.turn_id);
    const existing = activity.messages.find((message) => message.id === id);
    const text = truncate(String(item.text || existing?.content || activity.agent_text || ""), 256_000);
    activity.agent_text = text;
    projectAgentOutput(activity, {
      text,
      itemId: item.id,
      turnId: event.turn_id || activity.turn_id,
      status: "completed"
    });
  }
  if (VISIBLE_TOOL_ITEM_TYPES.has(item.type)) {
    upsertMessage(activity, {
      id: `tool:item:${item.id}`, role: "tool", actor: "tool", actor_label: "Tool", kind: toolItemKind(item.type),
      content: toolItemContent(item), detail: item.type === "commandExecution" ? item.aggregatedOutput || "" : "",
      status: Number(item.exitCode ?? 0) === 0 ? "completed" : "failed", item_id: item.id
    });
  }
}

function projectAgentOutput(activity, { text, itemId = "", turnId = "", status = "streaming" }) {
  const structuredData = structuredDataFromText(text, { allowPartial: status === "streaming" });
  upsertMessage(activity, {
    id: agentOutputMessageId(activity, itemId, turnId), role: "assistant", actor: "agent", actor_label: "Codex Agent",
    kind: structuredData ? "structured" : "message", content: structuredData ? "" : text, status,
    ...messageAttribution(activity, { itemId, turnId }), structured_data: structuredData
  });
}

function projectStructuredResult(activity, value, { turnId = "", status = "completed" } = {}) {
  const schemaVersion = String(value?.schema_version || "");
  const existing = [...activity.messages].reverse().find((message) => (
    message.kind === "structured"
    && String(message.structured_data?.schema_version || "") === schemaVersion
    && (!turnId || !message.turn_id || message.turn_id === turnId)
  ));
  const id = existing?.id || structuredResultMessageId(activity, schemaVersion, turnId);
  const existingRaw = completeStructuredRaw(existing?.structured_data?.raw, value?.schema_version);
  const structuredData = structuredDataFromValue(value, existingRaw);
  if (!structuredData) return;
  upsertMessage(activity, {
    id, role: "assistant", actor: "agent", actor_label: "Codex Agent",
    kind: "structured", content: "", status,
    ...messageAttribution(activity, { itemId: existing?.item_id || "", turnId }), structured_data: structuredData
  });
}

function completeStructuredRaw(raw, schemaVersion) {
  const text = String(raw || "");
  if (!text.trim()) return "";
  try {
    const value = JSON.parse(text);
    return value?.schema_version === schemaVersion ? text : "";
  } catch {
    return "";
  }
}

function agentOutputMessageId(activity, itemId = "", turnId = "") {
  if (itemId) return `agent:item:${itemId}`;
  return `agent:${turnId || activity.turn_id || activity.round_index}:output`;
}

function structuredResultMessageId(activity, schemaVersion = "", turnId = "") {
  const schemaKey = String(schemaVersion || "result").replace(/[^a-zA-Z0-9._-]+/g, "-");
  return `agent:structured:${turnId || activity.turn_id || activity.round_index}:${schemaKey}`;
}

function messageAttribution(activity, { itemId = "", turnId = "" } = {}) {
  return {
    run_id: activity.run_id || "",
    task_id: activity.task_id || "",
    thread_id: activity.thread_id || "",
    turn_id: turnId || activity.turn_id || "",
    round_index: Number(activity.round_index || 0),
    item_id: itemId || ""
  };
}

function reasoningMessageId(activity, itemId = "") {
  return `agent:reasoning:${itemId || activity.turn_id || activity.round_index}`;
}

function reasoningSummaryText(summary) {
  if (typeof summary === "string") return summary.trim();
  if (Array.isArray(summary)) {
    return summary.map((entry) => reasoningSummaryText(entry)).filter(Boolean).join("\n\n").trim();
  }
  if (!summary || typeof summary !== "object") return "";
  return reasoningSummaryText(summary.text ?? summary.content ?? summary.summary ?? "");
}

function structuredDataFromText(text, { allowPartial = false } = {}) {
  const raw = String(text || "");
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{")) return null;
  try {
    const value = JSON.parse(trimmed);
    if (!value || typeof value !== "object" || Array.isArray(value) || !value.schema_version) return null;
    return structuredDataFromValue(value, raw);
  } catch {
    if (!allowPartial) return null;
    const schemaVersion = trimmed.match(/"schema_version"\s*:\s*"([^"]+)"/)?.[1] || "";
    return { schema_version: schemaVersion, value: null, raw };
  }
}

function structuredDataFromValue(value, raw = "") {
  if (!value || typeof value !== "object" || Array.isArray(value) || !value.schema_version) return null;
  return {
    schema_version: String(value.schema_version),
    value,
    raw: raw || JSON.stringify(value, null, 2)
  };
}

function normalizeStructuredData(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return {
    schema_version: String(value.schema_version || value.value?.schema_version || ""),
    value: value.value && typeof value.value === "object" ? value.value : null,
    raw: String(value.raw || "")
  };
}

function toolItemKind(type) {
  return ({ commandExecution: "command", toolCall: "tool_call", webSearch: "web_search", fileChange: "file_change" })[type] || "tool";
}

function toolItemContent(item) {
  if (item.type === "commandExecution") return item.command || item.cmd || "Command";
  if (item.type === "webSearch") return item.query || item.searchQuery || "Web search";
  if (item.type === "fileChange") {
    const paths = (item.changes || []).map((change) => change.path || change.filePath).filter(Boolean);
    return paths.join(", ") || item.path || item.filePath || "Files changed";
  }
  return item.tool || item.name || item.server || "Tool call";
}

function updateCompaction(activity, event, status) {
  const item = { thread_id: event.thread_id || activity.thread_id, source_turn_id: event.source_turn_id || event.turn_id || "", compaction_turn_id: event.compaction_turn_id || "", context_utilization: Number(event.context_utilization || 0), status, updated_at: new Date().toISOString() };
  const index = activity.context_compactions.findIndex((entry) => entry.source_turn_id === item.source_turn_id);
  if (index >= 0) activity.context_compactions[index] = item; else activity.context_compactions.push(item);
}

function addUsageWarning(activity, warning) {
  const entry = { ...warning, blocking: false, created_at: new Date().toISOString() };
  const index = activity.usage_warnings.findIndex((item) => item.id === entry.id);
  if (index >= 0) activity.usage_warnings[index] = entry; else activity.usage_warnings.push(entry);
  activity.usage_warnings = activity.usage_warnings.slice(-50);
}

function normalizeCommandResult(result) {
  if (!result) return { ok: false, exit_code: null, stdout: "", stderr: "", parsed: null };
  const stdout = String(result.stdout || "");
  let parsed = result.parsed || null;
  if (!parsed && stdout.trim()) { try { parsed = JSON.parse(stdout); } catch {} }
  return { ok: result.ok ?? result.exit_code === 0, exit_code: result.exit_code ?? null, stdout, stderr: String(result.stderr || ""), parsed };
}
function summarizeCommandResult(result) { const normalized = normalizeCommandResult(result); return normalized.parsed ? JSON.stringify(normalized.parsed) : normalized.stderr || normalized.stdout || "No command output."; }
function summarizeRuntimeResult(status, parsedResult, errorMessage) {
  if (status === "aborted") return errorMessage ? `Run aborted: ${errorMessage}` : "Run aborted.";
  if (errorMessage) return `Run failed: ${errorMessage}`;
  if (parsedResult?.closeout_result) return parsedResult.closeout_result.summary || "Task closeout completed.";
  const result = parsedResult?.runtime_result;
  if (!result) return status === "completed" ? "Run completed." : `Run ${status}.`;
  return [`Round result: ${result.round_result || "unknown"}.`, result.summary || "", parsedResult.validation?.valid === true ? "Validation: valid." : "Validation: invalid."].filter(Boolean).join("\n\n");
}

function parseEventLine(line) { try { return JSON.parse(line); } catch { return null; } }
function counts() { return { logical_total_tokens: 0, input_tokens: 0, cached_input_tokens: 0, uncached_input_tokens: 0, output_tokens: 0, reasoning_output_tokens: 0 }; }
function normalizeCounts(value = {}) { const input = Number(value.inputTokens || 0); const cached = Number(value.cachedInputTokens || 0); return { logical_total_tokens: Number(value.totalTokens || input + Number(value.outputTokens || 0)), input_tokens: input, cached_input_tokens: cached, uncached_input_tokens: Math.max(0, input - cached), output_tokens: Number(value.outputTokens || 0), reasoning_output_tokens: Number(value.reasoningOutputTokens || 0) }; }
function subtract(value, baseline) { return Object.fromEntries(Object.keys(counts()).map((key) => [key, Math.max(0, Number(value[key] || 0) - Number(baseline[key] || 0))])); }
function sum(values) { return values.reduce((result, value) => { for (const key of Object.keys(result)) result[key] += Number(value?.[key] || 0); return result; }, counts()); }
function replaceBy(items, key, value) { const index = items.findIndex((item) => item[key] === value[key]); if (index >= 0) items[index] = value; else items.push(value); }
function replaceComposite(items, value) { const index = items.findIndex((item) => item.thread_id === value.thread_id && item.turn_id === value.turn_id); if (index >= 0) items[index] = value; else items.push(value); }
function appendLimited(current, delta, limit) { const next = `${current || ""}${delta || ""}`; return next.length > limit ? next.slice(-limit) : next; }
function truncate(value, limit) { const text = String(value || ""); return text.length > limit ? `${text.slice(0, limit - 1)}…` : text; }

export {
  addRunMessage,
  applyRunCommandResult,
  applyRunEvent,
  boundRunMessages,
  createRunActivity,
  finalizeRunActivity,
  normalizeCommandResult,
  parseEventLine,
  summarizeCommandResult,
  summarizeRuntimeResult,
  updateRunActivity
};
