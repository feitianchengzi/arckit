export function createNetworkSettingsForm({ api, document, onSaved = () => {} }) {
  let generation = 0, statusRevision = 0;
  const rows = [
    { consumer: 'application', mode: 'applicationProxyMode', url: 'applicationProxyUrl', save: 'saveApplicationProxyButton', feedback: 'applicationProxyFeedback', status: 'applicationProxyStatus', test: 'testApplicationProxyButton' },
    { consumer: 'codex', mode: 'codexProxyMode', url: 'codexProxyUrl', save: 'saveProxySettingsButton', feedback: 'proxySettingsFeedback', status: 'codexProxyStatus', test: 'testCodexProxyButton' }
  ];
  const el = id => document.getElementById(id);
  function updateDisabled(row) { el(row.url).disabled = el(row.mode).value !== 'manual'; }
  async function refresh(refreshSystem = false) {
    const epoch = generation, revision = ++statusRevision;
    if (!api.networkStatus) return;
    el('refreshSystemProxyButton').disabled = true;
    try {
      const result = await api.networkStatus({ refresh: refreshSystem });
      if (epoch !== generation || revision !== statusRevision) return;
      for (const row of rows) el(row.status).textContent = (row.consumer === 'application' ? result.application : result.agents?.codex)?.message || '状态未知';
    } catch { if (epoch === generation && revision === statusRevision) for (const row of rows) el(row.status).textContent = '状态读取失败，请刷新重试。'; }
    finally { if (epoch === generation && revision === statusRevision) el('refreshSystemProxyButton').disabled = false; }
  }
  for (const row of rows) {
    row.operation = 0;
    el(row.mode).addEventListener('change', () => updateDisabled(row));
    el(row.save).addEventListener('click', async () => {
      if (el(row.save).disabled) return;
      const epoch = generation, operation = ++row.operation;
      const config = { mode: el(row.mode).value, manual_url: el(row.url).value.trim() };
      if (config.mode === 'manual' && !config.manual_url && !el(row.url).dataset.configured) {
        el(row.test).disabled = false;
        el(row.feedback).textContent = '手动代理需要填写地址。';
        return;
      }
      const controls = [row.mode, row.url, row.save, row.test].map(el);
      controls.forEach(c => { c.disabled = true; });
      el(row.feedback).textContent = '正在保存…';
      try {
        const patch = row.consumer === 'application' ? { application: config } : { agents: { codex: config } };
        const saved = await api.updateSettings({ network: patch });
        if (epoch !== generation || operation !== row.operation) return;
        onSaved(saved.network);
        el(row.feedback).textContent = row.consumer === 'application' ? '已保存，应用后续请求使用此配置。' : '已保存，新启动的 Codex 进程使用此配置；正在运行的进程需重新启动。';
        void refresh();
      } catch { if (epoch === generation && operation === row.operation) el(row.feedback).textContent = '保存失败，请检查地址和模式后重试。当前输入已保留。'; }
      finally { if (epoch === generation && operation === row.operation) { controls.forEach(c => { c.disabled = false; }); updateDisabled(row); } }
    });
    el(row.test).addEventListener('click', async () => {
      if (!api.testNetwork || el(row.test).disabled) return;
      const epoch = generation, operation = ++row.operation;
      el(row.test).disabled = true;
      el(row.feedback).textContent = '正在测试已保存的配置…';
      try { const result = await api.testNetwork(row.consumer); if (epoch === generation && operation === row.operation) el(row.feedback).textContent = result.message; }
      catch { if (epoch === generation && operation === row.operation) el(row.feedback).textContent = '测试失败，系统规则可能不受支持；请刷新状态或修改配置。'; }
      finally { if (epoch === generation && operation === row.operation) el(row.test).disabled = false; }
    });
  }
  el('refreshSystemProxyButton').addEventListener('click', () => refresh(true));
  return {
    reset(network) {
      generation++;
      for (const row of rows) {
        row.operation++;
        for (const id of [row.mode, row.url, row.save, row.test]) el(id).disabled = false;
        const config = (row.consumer === 'application' ? network?.application : network?.agents?.codex) || { mode: 'system', manual_url: '' };
        el(row.mode).value = config.mode;
        el(row.url).value = config.manual_url || '';
        el(row.url).dataset.configured = config.manual_url_configured ? 'true' : '';
        el(row.url).placeholder = config.manual_url_configured && !config.manual_url ? '已保存含认证的地址；留空保留' : 'http://127.0.0.1:7890';
        el(row.feedback).textContent = '';
        el(row.status).textContent = '正在读取已保存配置的状态…';
        updateDisabled(row);
      }
      el('refreshSystemProxyButton').disabled = false;
      void refresh();
    }
  };
}
