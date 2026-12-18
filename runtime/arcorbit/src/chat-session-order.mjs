// Both list views preserve the same order across sends and activity changes.
export function compareChatSessions(left, right) {
  return String(right.created_at || '').localeCompare(String(left.created_at || ''))
    || String(left.id || '').localeCompare(String(right.id || ''));
}
