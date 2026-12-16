import { requestProxyTest } from './network-test-request.mjs';
import { ProxyAgent } from 'arcorbit-proxy-agent';
import { configuredProxy, proxyEnvironment, resolveFixedProxy, normalizeNetworkSettings, mergeNetworkSettings } from './network-settings.mjs';
import { createSystemProxyReader } from './system-proxy.mjs';
export const systemProxyReader = createSystemProxyReader();
export async function resolveProcessProxy(settings, consumer = 'codex', reader = systemProxyReader) {
  const config = configuredProxy(settings, consumer);
  const resolved = config.mode === 'system' ? await reader.get() : resolveFixedProxy(config);
  if (resolved.kind === 'automatic') throw new Error('系统使用 PAC/自动代理，此进程无法完整应用动态分流；请在网络与代理中选择手动代理或直连。');
  return resolved;
}
export async function buildNetworkEnv(base, settings, consumer = 'codex', reader = systemProxyReader) {
  return proxyEnvironment(base, await resolveProcessProxy(settings, consumer, reader));
}
export function electronProxyConfig(config) {
  if (config.mode !== 'manual') return { mode: config.mode };
  const url = new URL(resolveFixedProxy(config).proxies.HTTP_PROXY);
  // Chromium proxy rules do not carry userinfo. Authentication is handled in main.
  url.username = ''; url.password = '';
  if (url.protocol === 'socks5h:') url.protocol = 'socks5:';
  return { mode: 'fixed_servers', proxyRules: url.href.replace(/\/$/, ''), proxyBypassRules: 'localhost;127.0.0.1;[::1]' };
}
export function createNetworkContext({ getSettings, applicationSession, makeTestSession, requestFactory, reader = systemProxyReader, testTargets = {} }) {
  let applied = '', serial = Promise.resolve();
  function applyApplication() {
    const work = serial.catch(() => {}).then(async () => {
      const config = configuredProxy(await getSettings(), 'application');
      const signature = JSON.stringify(config);
      if (signature !== applied) {
        await applicationSession.setProxy(electronProxyConfig(config));
        await applicationSession.closeAllConnections();
        applied = signature;
      }
      return config;
    });
    serial = work;
    return work;
  }
  function saveSettings(input, persist) {
    if (!input.network?.application && !input.codex_proxy) return persist();
    const work = serial.catch(() => {}).then(async () => {
      const old = await getSettings();
      const candidate = input.network ? mergeNetworkSettings(old, input.network) : normalizeNetworkSettings({ codex_proxy: input.codex_proxy });
      try {
        await applicationSession.setProxy(electronProxyConfig(candidate.application));
        await applicationSession.closeAllConnections();
        const result = await persist();
        applied = JSON.stringify(candidate.application);
        return result;
      } catch {
        applied = '';
        try {
          await applicationSession.setProxy(electronProxyConfig(configuredProxy(old, 'application')));
          await applicationSession.closeAllConnections();
        } catch { /* Next request retries the persisted setting. */ }
        throw new Error('代理保存失败，原配置保留，请重试。');
      }
    });
    serial = work;
    return work;
  }
  async function environment(base = process.env, consumer = 'codex') {
    return buildNetworkEnv(base, await getSettings(), consumer, reader);
  }
  async function fetch(url, init) { await applyApplication(); return applicationSession.fetch(url, init); }
  async function status({ refresh = false } = {}) {
    if (refresh) { reader.invalidate(); await applicationSession.forceReloadProxyConfig(); }
    const settings = await getSettings();
    const network = normalizeNetworkSettings(settings);
    const describe = async (config, consumer) => {
      try {
        const r = config.mode === 'system' ? await reader.get() : resolveFixedProxy(config);
        const urls = [...new Set(Object.values(r.proxies || {}))].map(value => { const u = new URL(value); u.username = ''; u.password = ''; return u.href.replace(/\/$/, ''); });
        return { state: r.kind, message: r.kind === 'automatic' ? (consumer === 'application' ? '系统自动代理；应用请求按目标分流，安装命令需固定代理。' : '系统自动代理：此 Agent 需改用手动代理或直连。') : r.kind === 'direct' ? '当前直连' : `当前代理：${urls.join('、')}` };
      } catch { return { state: 'error', message: '系统代理读取失败或规则不受支持；请刷新重试，或选择手动代理/直连。' }; }
    };
    return { application: await describe(network.application, 'application'), agents: { codex: await describe(network.agents.codex, 'codex') } };
  }
  const websocketAgent = new ProxyAgent({ getProxyForUrl: async url => {
    await applyApplication();
    const result = await applicationSession.resolveProxy(url.replace(/^ws/, 'http'));
    const first = result.split(';')[0].trim();
    if (first === 'DIRECT') return '';
    const match = first.match(/^(PROXY|HTTPS|SOCKS5|SOCKS)\s+(.+)$/);
    if (!match) throw Error('无法解析实时连接的系统代理。');
    let address = `${{ PROXY: 'http', HTTPS: 'https', SOCKS5: 'socks5', SOCKS: 'socks' }[match[1]]}://${match[2]}`;
    const config = configuredProxy(await getSettings(), 'application');
    if (config.mode === 'manual') address = config.manual_url;
    return address;
  } });
  async function test(consumer) {
    if (!['application', 'codex'].includes(consumer)) throw Error('不支持的代理测试对象。');
    const settings = await getSettings();
    let config = configuredProxy(settings, consumer), bypass;
    if (consumer !== 'application') {
      const r = await resolveProcessProxy(settings, consumer, reader);
      // Test only the HTTPS target, never claim it proves all destinations.
      bypass = r.no_proxy;
      const address = r.proxies.HTTPS_PROXY || r.proxies.ALL_PROXY;
      config = address ? { mode: 'manual', manual_url: address } : { mode: 'direct' };
    }
    const ses = makeTestSession();
    try {
      const proxyConfig = electronProxyConfig(config);
      if (bypass && config.mode === 'manual') proxyConfig.proxyBypassRules = ['localhost', '127.0.0.1', '[::1]', ...bypass.split(',').flatMap(host => host.startsWith('.') ? [host.slice(1), `*${host}`] : [host])].join(';');
      await ses.setProxy(proxyConfig);
      const target = consumer === 'application' ? (testTargets.application || 'https://api.feitianchengzi.com') : (testTargets.codex || 'https://api.openai.com');
      const response = requestFactory
        ? await requestProxyTest(requestFactory, { session: ses, url: target, config })
        : await ses.fetch(target, { method: 'HEAD', signal: AbortSignal.timeout(8000), credentials: 'omit', redirect: 'error' });
      await response.body?.cancel();
      if (response.status === 407) throw Error('Proxy authentication failed.');
      return { ok: true, message: `测试目标已响应（HTTP ${response.status}）。仅代表该目标网络可达，不代表认证或所有请求成功。` };
    } catch { return { ok: false, message: '测试连接失败，请检查代理地址、认证和网络后重试。' }; }
    finally { await ses.closeAllConnections(); }
  }
  return { environment, fetch, status, test, saveSettings, applyApplication, websocketAgent, invalidate: () => reader.invalidate() };
}
