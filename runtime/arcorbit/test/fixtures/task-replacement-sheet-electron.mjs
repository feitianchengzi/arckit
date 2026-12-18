import { app, BrowserWindow } from "electron";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const fixtureDir = dirname(fileURLToPath(import.meta.url));
const userData = join(tmpdir(), `arcorbit-task-replacement-sheet-${process.pid}`);
app.setPath("userData", userData);
app.disableHardwareAcceleration();
app.on("window-all-closed", () => {});

app.whenReady().then(async () => {
  const errors = [];
  const window = new BrowserWindow({
    show: false,
    width: 1440,
    height: 900,
    webPreferences: {
      preload: join(fixtureDir, "organization-center-preload.cjs"),
      contextIsolation: true,
      sandbox: false
    }
  });
  window.webContents.on("console-message", (_event, level, message, lineNumber, sourceId) => {
    if (level >= 2) errors.push(`${message} @ ${sourceId}:${lineNumber}`);
  });
  try {
    await window.loadFile(join(fixtureDir, "../../desktop/renderer/index.html"));
    await new Promise((resolve) => setTimeout(resolve, 250));
    const result = await window.webContents.executeJavaScript(`(async () => {
      const rendererErrors = [];
      const originalConsoleError = console.error;
      console.error = (value) => { rendererErrors.push(value?.stack || String(value)); originalConsoleError(value?.stack || value); };
      const wait = (duration = 90) => new Promise((resolve) => setTimeout(resolve, duration));
      const click = (selector) => {
        const node = document.querySelector(selector);
        if (!node) throw new Error('Missing control: ' + selector);
        node.click();
      };
      window.confirm = () => true;

      const until = async (selector) => {
        for (let attempt = 0; attempt < 100; attempt++) {
          if (document.querySelector(selector)?.getClientRects().length) return;
          await wait(30);
        }
        throw new Error('Control not visible: ' + selector);
      };
      await until('[data-workspace-product="11"]');
      click('[data-workspace-product="11"]');
      await until('[data-workspace-product="11"][aria-current="true"]');
      click('[data-page="work"]');
      await until('[data-platform-task-select="W-11"]');
      function checkProducts() {
        const productSelect = document.querySelector('[name="project_id"]');
        const team = productSelect.querySelector('optgroup');
        if (team?.label !== '飞天橙子' || Array.from(team.children, option => option.value).join() !== '11,12' || productSelect.value !== '11') {
          throw new Error('Unexpected product groups: ' + productSelect.outerHTML);
        }
      }
      click('#createTaskButton');
      await wait();
      checkProducts();
      click('#cancelPlatformActionButton');
      await wait();
      click('[data-platform-task-select="W-11"]');
      await until('[data-work-inspector-edit="W-11"]');
      click('[data-work-inspector-edit="W-11"]');
      await wait();

      checkProducts();
      document.querySelector('[name="project_id"]').value = '12';
      document.querySelector('[name="project_id"]').dispatchEvent(new Event('change', { bubbles: true }));
      document.querySelector('[name="content"]').value = 'Preserve this cross-product draft';
      document.querySelector('[name="state"]').value = 'blocked';
      document.querySelector('[name="priority"]').value = '2';

      await window.arckitDesktop.setTestTaskReplacementScenario('create_failure');
      document.querySelector('#platformActionForm').requestSubmit();
      await wait(140);
      const createFailure = {
        sheetOpen: !document.querySelector('#platformActionOverlay').classList.contains('hidden'),
        projectId: document.querySelector('[name="project_id"]').value,
        content: document.querySelector('[name="content"]').value,
        state: document.querySelector('[name="state"]').value,
        priority: document.querySelector('[name="priority"]').value,
        status: document.querySelector('#platformActionStatus').textContent,
        submitEnabled: !document.querySelector('#confirmPlatformActionButton').disabled
      };

      await window.arckitDesktop.setTestTaskReplacementScenario('delete_failure');
      document.querySelector('#platformActionForm').requestSubmit();
      await wait(180);
      const deleteFailure = {
        sheetOpen: !document.querySelector('#platformActionOverlay').classList.contains('hidden'),
        content: document.querySelector('[name="content"]').value,
        status: document.querySelector('#platformActionStatus').textContent,
        retryVisible: Boolean(document.querySelector('[data-platform-task-replacement-retry="11:W-11"]')),
        keepVisible: Boolean(document.querySelector('[data-platform-task-replacement-keep="11:W-11"]'))
      };

      await window.arckitDesktop.setTestTaskReplacementScenario('success');
      click('[data-platform-task-replacement-retry="11:W-11"]');
      await wait(180);
      const recovery = {
        sheetClosed: document.querySelector('#platformActionOverlay').classList.contains('hidden'),
        selectedProduct: document.querySelector('[data-workspace-product][aria-current=true]')?.dataset.workspaceProduct
      };

      return { createFailure, deleteFailure, recovery, rendererErrors, calls: await window.arckitDesktop.getTestCalls() };
    })()`);
    process.stdout.write(`${JSON.stringify({ ...result, errors })}\n`);
  } finally {
    window.destroy();
    await rm(userData, { recursive: true, force: true, maxRetries: 3 });
  }
  app.exit(0);
}).catch((error) => {
  process.stderr.write(`${error.stack || error.message}\n`);
  app.exit(1);
});
