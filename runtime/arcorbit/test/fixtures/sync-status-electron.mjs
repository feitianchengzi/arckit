import assert from "node:assert/strict";
import { app, BrowserWindow } from "electron";
import { rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const fixtureDir = dirname(fileURLToPath(import.meta.url));
const userData = join(tmpdir(), `arcorbit-work-navigation-${process.pid}`);
const resultPath = process.env.ARCORBIT_ELECTRON_RESULT_FILE;
app.setPath("userData", userData);
app.disableHardwareAcceleration();

app.whenReady().then(async () => {
  const window = new BrowserWindow({
    show: false,
    width: 1440,
    height: 900,
    webPreferences: {
      preload: join(fixtureDir, "organization-center-preload.cjs"),
      contextIsolation: true,
      backgroundThrottling: false,
      sandbox: false
    }
  });
  const errors = [];
  window.webContents.on("console-message", (_event, level, message, lineNumber, sourceId) => {
    if (level >= 2) errors.push(`${message} @ ${sourceId}:${lineNumber}`);
  });
  try {
    await window.loadFile(join(fixtureDir, "../../desktop/renderer/index.html"));
    await new Promise((resolveWait) => setTimeout(resolveWait, 300));
    const inspect = () => window.webContents.executeJavaScript(`(() => {
      const menu = document.getElementById('globalRuntimeMenu'); menu.open = true;
      const panel = menu.querySelector('.sync-popover');
      const rect = panel.getBoundingClientRect();
      return { text: document.getElementById('globalSyncDetails').innerText, width: rect.width, height: rect.height,
        inViewport: rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight,
        horizontalOverflow: panel.scrollWidth > panel.clientWidth };
    })()`);
    const normal = await inspect();
    const emit = event => window.webContents.executeJavaScript(`window.arckitDesktop.emitTestWorkSyncEvent(${JSON.stringify(event)})`);
    const deadline = new Date(Date.now() + 1800).toISOString();
    await emit({type:'work.sync', project_id:'11', state:'degraded', connection_status:'connected', retry_at:deadline, error:'HTTP 429'});
    const cooling = await inspect();
    await new Promise(resolve => setTimeout(resolve, 4500));
    const expired = await inspect();
    window.setSize(800, 650);
    await new Promise(resolve => setTimeout(resolve, 200));
    const narrowExpired = await inspect();
    await emit({type:'work.sync', project_id:'11', state:'connected', connection_status:'connected', retry_at:'', error:''});
    const recovered = await inspect();
    window.setSize(800, 650);
    await new Promise(resolve => setTimeout(resolve, 200));
    const narrow = await inspect();
    assert.match(cooling.text, /已连接 · 数据同步异常/);
    assert.match(cooling.text, /限流冷却中/);
    assert.match(expired.text, /冷却已结束 · 等待同步恢复/);
    assert.match(recovered.text, /请求状态\n正常/);
    for (const view of [normal, cooling, expired, recovered, narrow, narrowExpired]) {
      assert.equal(view.inViewport, true);
      assert.equal(view.horizontalOverflow, false);
    }
    const result = {normal, cooling, expired, recovered, narrow, narrowExpired, errors};
    if (resultPath) await writeFile(resultPath, JSON.stringify(result), "utf8");
    else process.stdout.write(`${JSON.stringify(result)}\n`);
  } catch (error) {
    const result = { fixture_error: error?.stack || error?.message || String(error), errors };
    if (resultPath) await writeFile(resultPath, JSON.stringify(result), "utf8");
    else process.stdout.write(`${JSON.stringify(result)}\n`);
  } finally {
    window.destroy();
    await rm(userData, { recursive: true, force: true });
    app.exit(0);
  }
}).catch(async (error) => {
  if (resultPath) await writeFile(resultPath, JSON.stringify({ fixture_error: error.stack || error.message }), "utf8");
  await new Promise((resolveWrite) => process.stderr.write(`${error.stack || error.message}\n`, resolveWrite));
  app.exit(1);
});
