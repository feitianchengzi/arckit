import { app, session, BrowserWindow, net } from 'electron';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import assert from 'node:assert/strict';
import { createNetworkContext } from '../../src/network-context.mjs';
const root = process.env.ARCORBIT_NETWORK_TEST_ROOT;
if (!root) throw Error('Fixture requires an isolated userData directory.');
app.setPath('userData', root);
app.on('window-all-closed', () => {});
app.commandLine.appendSwitch('host-resolver-rules', 'MAP bypass.test 127.0.0.1');
const servers = [];
async function server(label, status = 200) {
  const s = createServer((_req, res) => { res.statusCode = status; res.end(label); });
  s.listen(0, '127.0.0.1'); await once(s, 'listening'); servers.push(s);
  return `http://127.0.0.1:${s.address().port}`;
}
app.whenReady().then(async () => {
  try {
    const application = await server('application-proxy');
    const agent = await server('agent-proxy');
    const origin = await server('direct-origin');
    let settings = { network: { application: { mode: 'manual', manual_url: application }, agents: { codex: { mode: 'manual', manual_url: agent } } } };
    const ctx = createNetworkContext({ getSettings: async () => settings, applicationSession: session.defaultSession, makeTestSession: () => session.fromPartition(`test-${Date.now()}`) });
    assert.equal(await (await ctx.fetch('http://arcorbit-test.invalid')).text(), 'application-proxy');
    const command = process.platform === 'win32' ? 'curl.exe' : '/usr/bin/curl';
    const run = promisify(execFile);
    const execute = async env => (await run(command, ['--max-time', '3', '--silent', '--show-error', 'http://arcorbit-test.invalid'], { env })).stdout;
    assert.equal(await execute(await ctx.environment(process.env)), 'agent-proxy');
    settings.network.application.mode = 'direct';
    await ctx.applyApplication();
    assert.equal(await (await ctx.fetch(origin)).text(), 'direct-origin');
    assert.equal(await execute(await ctx.environment(process.env)), 'agent-proxy');
    settings.network.agents.codex.mode = 'direct';
    const env = await ctx.environment({ ...process.env, HTTP_PROXY: application, https_proxy: application, ALL_PROXY: application });
    assert.equal(env.HTTP_PROXY, undefined);
    assert.equal((await run(command, ['--max-time', '3', '--silent', origin], { env })).stdout, 'direct-origin');
    const credentials = [];
    const authProxy = createServer((req, res) => {
      if (!req.headers['proxy-authorization']) { res.writeHead(407, { 'Proxy-Authenticate': 'Basic realm="fixture"' }); res.end(); return; }
      credentials.push(req.headers['proxy-authorization']); res.end();
    });
    authProxy.listen(0, '127.0.0.1'); await once(authProxy, 'listening'); servers.push(authProxy);
    const port = authProxy.address().port;
    const authSettings = { network: { application: {mode:'manual',manual_url:`http://app:app-secret@127.0.0.1:${port}`}, agents: {codex:{mode:'manual',manual_url:`http://agent:agent-secret@127.0.0.1:${port}`}} } };
    const authenticated = createNetworkContext({ getSettings:async()=>authSettings, applicationSession:session.defaultSession,
      requestFactory:options=>net.request(options), makeTestSession:()=>session.fromPartition(`auth-test-${Math.random()}`),
      testTargets:{application:'http://arcorbit-test.invalid',codex:'http://arcorbit-test.invalid'} });
    assert.equal((await authenticated.test('application')).ok,true);
    assert.equal((await authenticated.test('codex')).ok,true);
    assert.deepEqual(credentials, ['Basic '+Buffer.from('app:app-secret').toString('base64'),'Basic '+Buffer.from('agent:agent-secret').toString('base64')]);
    const bypassOrigin = await server('bypass-origin', 201);
    const bypass = createNetworkContext({getSettings:async()=>({}),applicationSession:session.defaultSession,
      reader:{get:async()=>({kind:'fixed',proxies:{HTTPS_PROXY:application},no_proxy:'bypass.test'})},
      requestFactory:options=>net.request(options),makeTestSession:()=>session.fromPartition('bypass-test'),
      testTargets:{codex:bypassOrigin.replace('127.0.0.1','bypass.test')}});
    const bypassResult = await bypass.test('codex');
    assert.equal(bypassResult.ok, true);
    assert.match(bypassResult.message, /HTTP 201/);
    const window = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, nodeIntegration: false } });
    try {
      await window.loadURL(new URL('../../../../arckit/interaction/chat-workspace/default.html', import.meta.url).href);
      const prototype = await window.webContents.executeJavaScript(`(() => { try {
        S.state().route='settings';S.state().settingsTab='network';U.refresh();
        const field=name=>document.querySelector('[name="'+name+'"]');
        const change=(name,value)=>{field(name).value=value;field(name).dispatchEvent(new Event('change',{bubbles:true}));};
        const type=(name,value)=>{field(name).value=value;field(name).dispatchEvent(new Event('input',{bubbles:true}));};
        const save=prefix=>document.querySelector('[data-suite-form="'+prefix+'-proxy-save"]').requestSubmit();
        change('appProxyMode','manual');type('appProxyUrl','http://app:7890');
        change('agentProxyMode','manual');type('agentProxyUrl','http://agent:8123');save('agent');
        if(S.state().settings.appProxyUrl!==''||S.state().settings.agentProxyUrl!=='http://agent:8123')throw Error('Prototype independent save failed');
        if(field('appProxyUrl').value!=='http://app:7890')throw Error('Prototype lost app draft');
        M.s.fail=true;save('app');
        if(!document.querySelector('[data-suite-form="app-proxy-save"] [data-error]').textContent.includes('失败'))throw Error('Prototype failure missing');
        M.s.fail=false;save('app');change('appProxyMode','direct');save('app');change('appProxyMode','manual');
        if(field('appProxyUrl').value!=='http://app:7890')throw Error('Prototype mode switch lost address');
        document.querySelector('[data-suite="proxy-test"]').click();
        if(!S.state().proxyStatus.includes('模拟'))throw Error('Prototype failed to distinguish simulated result');
        return true;
      } catch(error) { return { error: error.stack }; } })()`);
      assert.equal(prototype, true, JSON.stringify(prototype));
    } finally { window.destroy(); }
    process.stdout.write(JSON.stringify({ application_proxy: true, agent_proxy: true, independent_change: true, direct_clears_inherited: true, prototype: true, authentication_isolated: true, bypass: true })+'\n');
  } catch (error) { process.stderr.write(error.stack+'\n'); process.exitCode = 1; }
  finally { for (const s of servers) { s.closeAllConnections(); s.close(); } app.exit(process.exitCode || 0); }
});
