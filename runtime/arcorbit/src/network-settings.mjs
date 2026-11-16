// Persisted choices only. Detected system values never become user preferences.
export const PROXY_ENV_KEYS = ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy'];
export const defaultProxy = () => ({ mode: 'system', manual_url: '' });
export function normalizeNetworkSettings(settings = {}) {
  const legacy = settings.codex_proxy;
  const migrated = legacy && Object.hasOwn(legacy, 'enabled')
    ? { mode: legacy.enabled ? 'manual' : 'direct', manual_url: String(legacy.url || 'http://127.0.0.1:7890').trim() }
    : defaultProxy();
  const network = settings.network || {};
  return {
    application: normalizeProxy(network.application || migrated),
    agents: Object.fromEntries(Object.entries({ codex: migrated, ...network.agents }).map(([id, value]) => [id, normalizeProxy(value)]))
  };
}
export function normalizeProxy(value = {}) {
  return { mode: ['system', 'manual', 'direct'].includes(value.mode) ? value.mode : 'system', manual_url: String(value.manual_url || '').trim() };
}
export function validateProxyUrl(value) {
  try {
    const url = new URL(value);
    if (!['http:', 'https:', 'socks5:', 'socks5h:'].includes(url.protocol) || !url.hostname || url.search || url.hash || (url.pathname && url.pathname !== '/')) throw Error();
    return value;
  } catch { throw new Error('代理地址无效，请填写 http://、https:// 或 socks5:// 主机和端口，不包含路径。'); }
}
export function mergeNetworkSettings(settings, patch) {
  const current = normalizeNetworkSettings(settings);
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('网络配置无效。');
  const merge = (old, input) => {
    if (!input || typeof input !== 'object' || !['system', 'manual', 'direct'].includes(input.mode ?? old.mode)) throw new Error('代理模式无效。');
    const value = normalizeProxy({ ...old, ...input });
    // Redacted credential-bearing addresses are represented by an empty draft.
    if (input.manual_url === '' && hasCredentials(old.manual_url)) value.manual_url = old.manual_url;
    if (value.manual_url) validateProxyUrl(value.manual_url);
    if (value.mode === 'manual' && !value.manual_url) throw new Error('手动代理需要填写地址。');
    return value;
  };
  if (patch.application) current.application = merge(current.application, patch.application);
  for (const [id, value] of Object.entries(patch.agents || {})) {
    if (id !== 'codex') throw new Error('不支持的 Agent 代理配置。');
    current.agents[id] = merge(current.agents[id] || defaultProxy(), value);
  }
  return current;
}
export function hasCredentials(value) { try { const u = new URL(value); return Boolean(u.username || u.password); } catch { return false; } }
export function publicNetworkSettings(network) {
  const project = value => ({ ...value, manual_url: hasCredentials(value.manual_url) ? '' : value.manual_url, manual_url_configured: Boolean(value.manual_url) });
  return { application: project(network.application), agents: Object.fromEntries(Object.entries(network.agents).map(([id, value]) => [id, project(value)])) };
}
export function proxyEnvironment(base, resolved) {
  const env = { ...base };
  for (const key of Object.keys(env)) if (PROXY_ENV_KEYS.some(k => k.toLowerCase() === key.toLowerCase())) delete env[key];
  for (const [key, value] of Object.entries(resolved.proxies || {})) {
    if (value) { env[key] = value; env[key.toLowerCase()] = value; }
  }
  const bypass = Object.keys(resolved.proxies || {}).length ? [...new Set(['localhost', '127.0.0.1', '::1', ...(resolved.no_proxy || '').split(',').filter(Boolean)])].join(',') : '';
  if (bypass) env.NO_PROXY = env.no_proxy = bypass;
  return env;
}
export function configuredProxy(settings, consumer = 'codex') {
  const n = normalizeNetworkSettings(settings);
  const config = consumer === 'application' ? n.application : n.agents[consumer];
  if (!config) throw new Error('不支持的 Agent。');
  return config;
}
export function resolveFixedProxy(config) {
  if (config.mode === 'system') throw new Error('系统代理尚未解析。');
  if (config.mode === 'direct') return { kind: 'direct', proxies: {}, no_proxy: '' };
  const url = validateProxyUrl(config.manual_url);
  return { kind: 'fixed', proxies: { HTTP_PROXY: url, HTTPS_PROXY: url, ALL_PROXY: url }, no_proxy: 'localhost,127.0.0.1,::1' };
}
