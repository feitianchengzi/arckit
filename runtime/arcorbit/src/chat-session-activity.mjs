export function chatSessionIsActive(session, account) {
  return Boolean(account && Array.isArray(session.chat_active_accounts) && session.chat_active_accounts.includes(account));
}

export function setChatSessionActivity(session, account, active) {
  if (!account) return;
  const accounts = new Set(Array.isArray(session.chat_active_accounts) ? session.chat_active_accounts : []);
  if (active) accounts.add(account);
  else accounts.delete(account);
  session.chat_active_accounts = [...accounts];
}
