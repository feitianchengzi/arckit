import { app, BrowserWindow } from "electron";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const temp = await mkdtemp(join(tmpdir(), "arcorbit-product-workspace-"));
const evidence = process.env.ARCORBIT_TEST_OUTPUT;
process.env.ARCORBIT_ELECTRON_FEEDBACK_V2_TEST = "1";
process.env.ARCORBIT_WORK_DETAIL_REFRESH_FIXTURE = "1";
app.setPath("userData", temp);
app.disableHardwareAcceleration();
app.on("window-all-closed", () => {});
app.whenReady().then(async () => {

  const window = new BrowserWindow({
    show: false,
    width: 1440,
    height: 900,
    webPreferences: {
      preload: fileURLToPath(new URL("./organization-center-preload.cjs", import.meta.url)),
      contextIsolation: true,
      sandbox: false,
      backgroundThrottling: false
    }
  });

  const run = expression => window.webContents.executeJavaScript(expression, true);
  const click = selector => run(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const drag = async (selector, dx) => {
    const rect = await run(`document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().toJSON()`);
    const x = Math.floor(rect.x + rect.width / 2);
    const y = Math.floor(rect.y + rect.height / 2);
    const protocol = window.webContents.debugger;
    if (!protocol.isAttached()) protocol.attach("1.3");
    for (const [type, offset, buttons] of [["mousePressed", 0, 1], ["mouseMoved", dx, 1], ["mouseReleased", dx, 0]]) {
      await protocol.sendCommand("Input.dispatchMouseEvent", { type, x: x + offset, y, button: "left", buttons, clickCount: 1 });
    }
  };
  const drawer = "#productWorkspaceDetail";
  const isOpen = kind => `!document.querySelector('${drawer}').hidden && document.querySelector('${drawer}').dataset.kind === '${kind}'`;
  const closed = `document.querySelector('${drawer}').hidden`;
  const escape = () => run("document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true}))");
  const wait = async (expression) => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await run(expression)) return;
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    throw new Error(`Timed out: ${expression}`);
  };
  const screenshot = async name => {
    if (!evidence) return;
    await mkdir(evidence, { recursive: true });
    await writeFile(join(evidence, name), (await window.webContents.capturePage()).toPNG());
  };
  const draft = (selector, value) => run(`(() => {
    const input = document.querySelector(${JSON.stringify(selector)});
    input.focus();
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event('input', {bubbles:true}));
  })()`);
  const workRow = id => `[data-platform-task-select="${id}"]`;
  const feedbackRow = id => `[data-feedback-select="${id}"]`;

  let exitCode = 0;
  try {
    await window.loadFile(fileURLToPath(new URL("../../desktop/renderer/index.html", import.meta.url)));
    await wait('Boolean(document.querySelector(\'[data-workspace-product="11"]\'))');
    await click('[data-workspace-product="11"]');
    await wait('Boolean(document.querySelector(\'[data-workspace-product="11"][aria-current="true"]\'))');
    const panelWidth = selector => run(`document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().width`);
    const leftPanel = "#productWorkspaceCatalog";
    const rightPanel = "#productWorkspaceStages";
    const resize = (selector, key) => run(`document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(key)}, bubbles: true }))`);
    assert.equal(await panelWidth(leftPanel), 240);
    assert.equal(await panelWidth(rightPanel), 320);
    assert.equal(await run('document.querySelector("#productDirectoryButton, #productListHost, #newProductIdeaButton")'), null);
    assert.equal(await run(`document.querySelector('.product-workspace-group [data-new-product-idea="31"]').getAttribute('aria-label')`), "在飞天橙子新建 Idea");
    await drag("#productCatalogResize", 20);
    await drag("#productStagesResize", -20);
    for (const [side, panel, expected] of [["Catalog", leftPanel, 260], ["Stages", rightPanel, 340]]) {
      await click(`#product${side}Close`);
      assert.equal(await panelWidth(panel), 0);
      assert.equal(await run('document.activeElement.id'), `product${side}Toggle`);
      await click(`#product${side}Toggle`);
      assert.equal(await panelWidth(panel), expected);
    }
    await run(`(async () => {
      const snapshot = await window.arckitDesktop.platformSnapshot({ sections: ["tasks"] });
      const task = snapshot.tasks.find(item => item.id === "W-11");
      const more = Array.from({length: 45}, (_, index) => ({
        ...task, id: "SCROLL-" + index, content: "Scrollable task " + index, priority: 1
      }));
      await window.arckitDesktop.setTestPlatformTasks([...snapshot.tasks, ...more]);
    })()`);
    await click('[data-page="work"]');
    await wait(`Boolean(document.querySelector('${workRow("W-11")}'))`);
    assert.equal(await run(closed), true);
    assert.equal(await run(`Boolean(document.querySelector('${workRow("W-12")}'))`), false);

    const width = await panelWidth("#workView");
    await click(workRow("W-11"));
    await wait('Boolean(document.querySelector("[data-task-comment-input]"))');
    assert.equal(await run(isOpen("work")), true);
    assert.equal(await panelWidth(rightPanel), 0);
    assert.equal(await run('document.getElementById("productStagesResize").hidden'), true);
    assert.equal(await panelWidth(drawer), 540);
    assert.equal(await panelWidth("#workView"), width - (540 - 340));
    assert.equal(await run('document.getElementById("productWorkspaceDetail").getBoundingClientRect().left === document.getElementById("workView").getBoundingClientRect().right'), true);
    assert.equal(await run(`getComputedStyle(document.querySelector("${drawer}")).boxShadow`), "none");
    await drag("#productDetailResize", -20);
    await resize("#productDetailResize", "ArrowLeft");
    assert.equal(await panelWidth(drawer), 580);
    assert.equal(await panelWidth("#workView"), width - (580 - 340));
    assert.equal(await run('localStorage.getItem("arcorbit.product.detailWidth")'), "580");
    assert.equal(await run('localStorage.getItem("arcorbit.product.rightSidebarWidth")'), "340");
    await draft("[data-task-comment-input]", "保留的待办评论");
    const scroll = await run('(() => { const list = document.getElementById("platformWorkTable"); list.scrollTop = 200; return list.scrollTop; })()');
    assert.ok(scroll > 0);
    await screenshot("work-wide.png");
    await escape();
    assert.equal(await run(closed), true);
    assert.equal(await run('document.activeElement.dataset.platformTaskSelect'), "W-11");
    assert.equal(await run('document.getElementById("platformWorkTable").scrollTop'), scroll);
    assert.equal(await panelWidth(rightPanel), 340);
    assert.equal(await panelWidth("#workView"), width);

    await click(workRow("W-UNKNOWN"));
    await wait('document.getElementById("platformWorkInspector").textContent.includes("Keep an unresolved executor id internal")');
    await click(workRow("W-11"));
    await wait('document.querySelector("[data-task-comment-input]")?.value === "保留的待办评论"');
    await click("#productWorkspaceDetailClose");

    await click('[data-page="feedback"]');
    await wait(`Boolean(document.querySelector('${feedbackRow("F-11-V2")}'))`);
    assert.equal(await run(`Boolean(document.querySelector('${feedbackRow("F-12")}'))`), false);
    assert.equal(await run('window.arckitDesktop.getTestCalls().then(calls => calls.some(([action]) => action === "markFeedbackV2Read"))'), false);
    await click(feedbackRow("F-11-V2"));
    await wait('Boolean(document.querySelector("[data-feedback-reply]"))');
    assert.equal(await panelWidth(drawer), 580);
    assert.equal(await panelWidth(rightPanel), 0);
    await draft("[data-feedback-reply]", "保留的反馈回复");
    await screenshot("feedback-wide.png");
    await click("#productWorkspaceDetailClose");
    assert.equal(await run('document.activeElement.dataset.feedbackSelect'), "F-11-V2");
    await click("#productStagesClose");
    await click(feedbackRow("F-11-V2"));
    assert.equal(await panelWidth(drawer), 580);
    await escape();
    assert.equal(await run('document.getElementById("productStagesToggle").hidden'), false);
    await click("#productStagesToggle");
    assert.equal(await panelWidth(rightPanel), 340);
    await click(feedbackRow("F-11-V2"));
    window.setSize(1050, 800);
    await wait('innerWidth === 1050 && document.getElementById("productWorkspaceDetail").getBoundingClientRect().width < 580');
    assert.ok(await panelWidth("#feedbackView") >= 280);
    assert.equal(await run('document.getElementById("feedbackView").inert'), false);
    assert.equal(await run('localStorage.getItem("arcorbit.product.detailWidth")'), "580");
    window.setSize(700, 800);
    await wait('innerWidth <= 740 && document.getElementById("feedbackView").inert');
    assert.equal(await run(isOpen("feedback")), true);
    assert.equal(await run('document.getElementById("feedbackView").inert'), true);
    assert.equal(await run('document.getElementById("productWorkspaceDetail").clientWidth >= document.getElementById("productWorkspace").clientWidth - 1'), true);
    assert.equal(await run('document.getElementById("productDetailResize").hidden'), true);
    assert.equal(await run('document.querySelector("[data-feedback-reply]").value'), "保留的反馈回复");
    await screenshot("feedback-narrow.png");
    await escape();
    assert.equal(await run('document.getElementById("feedbackView").inert'), false);
    assert.equal(await run(`document.querySelector('[data-page="feedback"]').getAttribute('aria-current')`), "page");

    await click("#productStagesToggle");
    await click('[data-page="work"]');
    assert.equal(await run('document.getElementById("productWorkspaceStages").hidden'), true);
    await wait(`Boolean(document.querySelector('${workRow("W-11")}'))`);
    await click(workRow("W-11"));
    await wait('document.querySelector("[data-task-comment-input]")?.value === "保留的待办评论"');
    assert.equal(await run('document.getElementById("workView").inert'), true);
    await screenshot("work-narrow.png");
    await escape();
    assert.equal(await run(closed), true);

    window.setSize(1440, 900);
    await wait('innerWidth >= 1400');
    await click('[data-page="command"]');
    const scrollable = await run(`(() => {
      const list = document.getElementById('executionHistoryList');
      const card = list.parentElement;
      const original = card.clientHeight;
      const rows = Array.from({ length: 60 }, () => {
        const row = document.createElement('p');
        row.textContent = 'Sample execution';
        return row;
      });
      list.append(...rows);
      list.scrollTop = 200;
      const result = { overflow: list.scrollHeight > list.clientHeight, innerScroll: list.scrollTop, cardHeight: card.clientHeight - original };
      rows.forEach(row => row.remove());
      return result;
    })()`);
    assert.equal(scrollable.overflow, true);
    assert.ok(scrollable.innerScroll > 0);
    assert.ok(scrollable.cardHeight <= 360);
    await click("#automationDetailButton");
    await wait(isOpen("command"));
    assert.equal(await panelWidth(drawer), 580);
    assert.match(await run('document.getElementById("currentRunPanel").textContent'), /Running work/);
    assert.doesNotMatch(await run('document.getElementById("currentRunPanel").textContent'), /Outside Workset/);
    await click('[data-automation-execution="EXECUTION-W-RUNNING"]');
    await wait('document.getElementById("currentRunPanel").querySelector("h3")?.textContent.includes("Running work")');
    assert.equal(await run('document.getElementById("globalRuntimeObjects").textContent.includes("Outside Workset")'), true);
    await escape();

    await click('[data-page="operations"]');
    await wait('document.getElementById("operationsScope").textContent.includes("ArcOrbit")');
    assert.doesNotMatch(await run('document.getElementById("operationsScope").textContent'), /Workshop Todo/);
    await click('[data-page="idea"]');
    assert.equal(await run('document.getElementById("ideaView").classList.contains("is-active")'), true);
    await click('[data-page="release"]');
    await wait('document.querySelector("#releaseView").classList.contains("is-active")');
    await wait('document.querySelector("#publication-records-title")?.textContent === "发布记录"');
    assert.equal(await run(closed), true);
    assert.equal(await run('document.querySelector(".release-navigation") === null'), true);

    await run("window.arckitDesktop.setTestVisibleProjects([])");
    await click("#syncButton");
    await wait(`document.querySelector('#productWorkspaceProjects > [data-new-product-idea=""]')?.textContent.includes('新建 Idea')`);
    assert.equal(await run('document.querySelectorAll("[data-workspace-product]").length'), 1);
    assert.equal(await run('document.querySelector("[data-workspace-product][aria-current=true]").dataset.workspaceProduct'), "all");

    console.log("Passed product scope isolation, Work and Feedback detail focus, drafts and width, compact stage switching, scoped Automation with global visibility, Idea, Operations, and Release navigation.");
  } catch (error) {
    console.error(error);
    await screenshot("product-workspace-failure.png").catch(() => {});
    exitCode = 1;
  } finally {
    window.destroy();
    await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 });
    app.exit(exitCode);
  }
});
