// ClientRequest owns its proxy-auth callback. Never consult application settings
// for an Agent test, and never share the application's authentication cache.
export function requestProxyTest(requestFactory, { session, url, config, timeoutMs = 8000 }) {
  return new Promise((resolve, reject) => {
    const request = requestFactory({ session, url, method: 'HEAD', redirect: 'error', useSessionCookies: false });
    let attempted = false;
    const timer = setTimeout(() => { request.abort(); reject(new Error('Proxy test timed out.')); }, timeoutMs);
    request.on('login', (auth, callback) => {
      if (attempted || !auth.isProxy || config.mode !== 'manual') return callback();
      attempted = true;
      try {
        const proxy = new URL(config.manual_url);
        if (proxy.hostname.replace(/^\[|\]$/g, '') !== String(auth.host).replace(/^\[|\]$/g, '') || Number(proxy.port || (proxy.protocol === 'https:' ? 443 : 80)) !== auth.port) return callback();
        callback(decodeURIComponent(proxy.username), decodeURIComponent(proxy.password));
      } catch { callback(); }
    });
    request.on('response', response => {
      response.on('data', () => {});
      response.on('end', () => { clearTimeout(timer); resolve({ status: response.statusCode }); });
      response.on('error', error => { clearTimeout(timer); reject(error); });
    });
    request.on('error', error => { clearTimeout(timer); reject(error); });
    request.on('abort', () => { clearTimeout(timer); reject(new Error('Proxy test aborted.')); });
    request.end();
  });
}
