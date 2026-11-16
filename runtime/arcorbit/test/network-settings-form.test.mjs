import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate } from 'node:timers/promises';
import { createNetworkSettingsForm } from '../desktop/renderer/network-settings-form.mjs';

class Control extends EventTarget {
  disabled = false;
  dataset = {};
  value = '';
  textContent = '';
  click() { if (!this.disabled) this.dispatchEvent(new Event('click')); }
}
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
for (const action of ['save', 'test']) {
  test(`reopening during pending ${action} restores controls and ignores stale feedback`, async () => {
    const controls = new Map();
    const el = id => { if (!controls.has(id)) controls.set(id, new Control()); return controls.get(id); };
    const first = deferred(), second = deferred();
    let calls = 0;
    const pending = () => (++calls === 1 ? first.promise : second.promise);
    const api = {
      updateSettings: pending, testNetwork: pending,
      networkStatus: async () => ({ application: { message: 'Current' }, agents: { codex: { message: 'Current' } } })
    };
    let saved = 0;
    const form = createNetworkSettingsForm({ api, document: { getElementById: el }, onSaved: () => saved++ });
    const network = { application: { mode: 'system' }, agents: { codex: { mode: 'manual', manual_url: 'http://proxy:7890' } } };
    form.reset(network);
    const trigger = el(action === 'save' ? 'saveProxySettingsButton' : 'testCodexProxyButton');
    trigger.click();
    assert.equal(trigger.disabled, true);
    form.reset(network);
    for (const id of ['codexProxyMode', 'codexProxyUrl', 'saveProxySettingsButton', 'testCodexProxyButton']) assert.equal(el(id).disabled, false, id);
    trigger.click();
    assert.equal(calls, 2);
    first.resolve({ network, message: 'Stale result' });
    await setImmediate();
    assert.equal(trigger.disabled, true, 'old finally must not enable the current pending operation');
    assert.equal(el('proxySettingsFeedback').textContent.includes('Stale'), false);
    assert.equal(saved, 0);
    second.resolve({ network, message: 'Current test result' });
    await setImmediate();
    assert.equal(trigger.disabled, false);
    assert.equal(saved, action === 'save' ? 1 : 0);
    assert.match(el('proxySettingsFeedback').textContent, action === 'save' ? /已保存/ : /Current test result/);
    assert.equal(el('applicationProxyUrl').disabled, true, 'system mode still disables its address');
  });
}

test('invalid save during a connection test does not leave test disabled or replace validation with stale output', async () => {
  const controls = new Map();
  const el = id => { if (!controls.has(id)) controls.set(id, new Control()); return controls.get(id); };
  const pending = deferred();
  const form = createNetworkSettingsForm({ api: { testNetwork: () => pending.promise }, document: { getElementById: el } });
  form.reset({ agents: { codex: { mode: 'manual', manual_url: '' } } });
  el('testCodexProxyButton').click();
  assert.equal(el('testCodexProxyButton').disabled, true);
  el('saveProxySettingsButton').click();
  assert.equal(el('testCodexProxyButton').disabled, false);
  assert.match(el('proxySettingsFeedback').textContent, /需要填写地址/);
  pending.resolve({ message: 'stale test' });
  await setImmediate();
  assert.match(el('proxySettingsFeedback').textContent, /需要填写地址/);
});
