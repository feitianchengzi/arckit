// Auto delivery wire contract; the installed ledger has no Host dependency.
const STATUSES = ['completed', 'resume_loop', 'stopped', 'needs_human', 'external_wait', 'failed'];
export function isTaskCloseoutResult(value) {
  return value?.schema_version === 'arckit-task-closeout-result/v2'
    && STATUSES.includes(value.status)
    && ['committed', 'no_changes', 'none'].includes(value.outcome)
    && typeof value.summary === 'string' && Array.isArray(value.evidence)
    && value.evidence.every((item) => typeof item === 'string')
    && typeof value.commit_hash === 'string' && typeof value.error === 'string'
    && (value.status !== 'completed' || (value.outcome !== 'none' && (value.outcome !== 'committed' || value.commit_hash.trim().length > 0)))
    && (value.status !== 'resume_loop' || (value.outcome === 'none' && value.summary.trim().length > 0 && value.evidence.some((ref) => ref.trim())));
}

export function taskCloseoutResultIssue(value) {
  if (!value || typeof value !== 'object') return 'delivery result is missing';
  for (const key of ['schema_version', 'status', 'outcome', 'summary', 'commit_hash', 'error']) {
    if (typeof value[key] !== 'string') return `${key} must be a string (use an empty string when not applicable)`;
  }
  if (!Array.isArray(value.evidence) || !value.evidence.every(item => typeof item === 'string')) return 'evidence must be an array of strings';
  if (!isTaskCloseoutResult(value)) return 'schema_version, status, outcome or completion/continuation fields are inconsistent';
  if (value.status === 'completed' && (!value.summary.trim() || !value.evidence.some(item => item.trim()))) return 'completed delivery requires summary and inspection evidence';
  if (value.status === 'completed' && value.outcome === 'committed' && !/^[a-f0-9]{40,64}$/.test(value.commit_hash)) return 'commit_hash must be a full Git object ID';
  return '';
}

