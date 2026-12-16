import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { validateProxyUrl } from './network-settings.mjs';
const exec = promisify(execFile);
const direct = () => ({ kind: 'direct', proxies: {}, no_proxy: '' });
const automatic = () => ({ kind: 'automatic', proxies: {}, no_proxy: '' });
function normalizeBypass(values) {
  return values.map(value => {
    const host = value.trim();
    if (host.startsWith('*.') && !host.slice(2).includes('*')) return host.slice(1);
    if (host !== '*' && (host.includes('*') || host.includes('?'))) throw Error('系统代理绕过规则无法完整转换，请使用手动代理。');
    return host;
  }).filter(Boolean).join(',');
}
const proxyUrl = (scheme, host, port) => {
  if (!host || !Number.isInteger(Number(port)) || Number(port) < 1 || Number(port) > 65535) throw Error('系统代理地址或端口无效。');
  const name = String(host).includes(':') && !String(host).startsWith('[') ? `[${host}]` : host;
  return validateProxyUrl(`${scheme}://${name}:${port}`);
};
export function parseMacSystemProxy(text) {
  if (/__(SCOPED|SUPPLEMENTAL)__/.test(text)) throw Error('系统代理包含按网络接口或域名分流的规则，请使用手动代理。');
  if (!text.includes('<dictionary>')) throw Error('无法识别系统代理配置。');
  const values = Object.fromEntries([...text.matchAll(/^\s*(\w+)\s+:\s+([^\n]+)$/gm)].map(m => [m[1], m[2].trim()]));
  if (values.ProxyAutoConfigEnable === '1' || values.ProxyAutoDiscoveryEnable === '1') return automatic();
  const proxies = {};
  for (const [name, key, scheme] of [['HTTP', 'HTTP_PROXY', 'http'], ['HTTPS', 'HTTPS_PROXY', 'http'], ['SOCKS', 'ALL_PROXY', 'socks5']]) {
    if (values[`${name}Enable`] === '1') proxies[key] = proxyUrl(scheme, values[`${name}Proxy`], values[`${name}Port`]);
  }
  const exceptions = text.match(/ExceptionsList\s*:\s*<array>\s*\{([^}]+)\}/)?.[1] || '';
  const bypass = [...exceptions.matchAll(/\d+\s+:\s+([^\n]+)/g)].map(m => m[1].trim());
  if (values.ExcludeSimpleHostnames === '1') throw Error('系统配置包含简单主机名绕过规则，Agent 环境变量无法完整表达；请使用手动代理。');
  return { kind: Object.keys(proxies).length ? 'fixed' : 'direct', proxies, no_proxy: normalizeBypass(bypass) };
}
export function parseWindowsSystemProxy(value) {
  if (value.AutoConfigURL || value.AutoDetect) return automatic();
  if (!value.ProxyEnable) return direct();
  const proxies = {};
  const parse = v => validateProxyUrl(v.includes('://') ? v : `http://${v}`);
  const server = String(value.ProxyServer || '').trim();
  if (!server) throw Error('系统代理已启用但地址为空。');
  if (!server.includes('=')) proxies.HTTP_PROXY = proxies.HTTPS_PROXY = parse(server);
  else for (const rule of server.split(';').filter(Boolean)) {
    const [protocol, address] = rule.split('=');
    const key = { http: 'HTTP_PROXY', https: 'HTTPS_PROXY', socks: 'ALL_PROXY' }[protocol.toLowerCase()];
    if (key) proxies[key] = protocol === 'socks' ? parse(`socks5://${address}`) : parse(address);
  }
  const bypass = String(value.ProxyOverride || '');
  if (bypass.includes('<local>')) throw Error('系统配置包含 <local> 绕过规则，Agent 环境变量无法完整表达；请使用手动代理。');
  return { kind: 'fixed', proxies, no_proxy: normalizeBypass(bypass.split(';')) };
}
export async function readSystemProxy({ platform = process.platform, run = exec, env = process.env } = {}) {
  const call = async (command, args) => (await run(command, args, { timeout: 1500, maxBuffer: 64 * 1024, windowsHide: true })).stdout;
  if (platform === 'darwin') return parseMacSystemProxy(await call('/usr/sbin/scutil', ['--proxy']));
  if (platform === 'win32') {
    const script = "$p=Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings' -ErrorAction Stop; $c=Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings\\Connections' -ErrorAction SilentlyContinue; @{ProxyEnable=$p.ProxyEnable;ProxyServer=$p.ProxyServer;ProxyOverride=$p.ProxyOverride;AutoConfigURL=$p.AutoConfigURL;AutoDetect=($c.DefaultConnectionSettings.Length -gt 8 -and ($c.DefaultConnectionSettings[8] -band 8) -ne 0)} | ConvertTo-Json -Compress";
    return parseWindowsSystemProxy(JSON.parse(await call('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script])));
  }
  if (platform === 'linux') {
    // GNOME desktop settings are authoritative when available. Other desktops can
    // supply the standard session proxy variables; an unknown source is an error.
    try {
      const output = await call('gsettings', ['list-recursively', 'org.gnome.system.proxy']);
      const rows = new Map(output.trim().split('\n').map(line => { const m = line.match(/^(\S+)\s+(\S+)\s+(.*)$/); return m ? [`${m[1]}.${m[2]}`, m[3]] : ['', '']; }));
      const get = (key) => (rows.get(`org.gnome.system.proxy.${key}`) || '').replace(/^'|'$/g, '');
      if (get('mode') === 'none') return direct();
      if (get('mode') === 'auto') return automatic();
      if (get('mode') !== 'manual') throw Error();
      if (get('http.use-authentication') === 'true') throw Error('系统代理认证无法通过当前 Agent 环境表达，请配置手动代理。');
      const proxies = {};
      for (const [name, key, scheme] of [['http', 'HTTP_PROXY', 'http'], ['https', 'HTTPS_PROXY', 'http'], ['socks', 'ALL_PROXY', 'socks5']]) {
        if (get(`${name}.host`)) proxies[key] = proxyUrl(scheme, get(`${name}.host`), get(`${name}.port`));
      }
      if (get('use-same-proxy') === 'true' && proxies.HTTP_PROXY) proxies.HTTPS_PROXY = proxies.HTTP_PROXY;
      return { kind: Object.keys(proxies).length ? 'fixed' : 'direct', proxies, no_proxy: normalizeBypass([...get('ignore-hosts').matchAll(/'([^']+)'/g)].map(m => m[1])) };
    } catch (error) {
      if (error.message?.includes('认证') || error.message?.includes('绕过') || error.message?.includes('端口')) throw error;
      const proxies = {};
      for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY']) if (env[key.toLowerCase()] || env[key]) proxies[key] = validateProxyUrl(env[key.toLowerCase()] || env[key]);
      if (!Object.keys(proxies).length) throw Error('无法读取此 Linux 桌面的系统代理；请选择手动代理或直连。');
      return { kind: 'fixed', proxies, no_proxy: env.no_proxy || env.NO_PROXY || '' };
    }
  }
  throw Error('当前平台不支持系统代理检测，请选择手动代理或直连。');
}
export function createSystemProxyReader({ read = readSystemProxy, now = Date.now, ttlMs = 5000, timeoutMs = 2000 } = {}) {
  let cache, expires = 0, pending, generation = 0;
  function invalidate() { generation++; cache = undefined; expires = 0; pending = undefined; }
  async function get({ refresh = false } = {}) {
    if (refresh) invalidate();
    if (cache && now() < expires) return structuredClone(cache);
    if (!pending) {
      const revision = generation;
      let timer;
      const work = Promise.race([Promise.resolve().then(read), new Promise((_, reject) => { timer = setTimeout(() => reject(Error('读取系统代理超时，请重试或使用手动代理。')), timeoutMs); })]);
      pending = work.then(value => { if (revision === generation) { cache = value; expires = now() + ttlMs; } return value; }).finally(() => { clearTimeout(timer); if (revision === generation) pending = undefined; });
    }
    return structuredClone(await pending);
  }
  return { get, invalidate };
}
