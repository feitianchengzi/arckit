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
    await wait('document.querySelector("#productScopeSelect").value === "11"');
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

    const width = await run('document.getElementById("platformWorkTable").clientWidth');
    await click(workRow("W-11"));
    await wait('Boolean(document.querySelector("[data-task-comment-input]"))');
    assert.equal(await run(isOpen("work")), true);
    assert.equal(await run('document.getElementById("productWorkspaceStages").inert'), true);
    assert.equal(await run('document.getElementById("platformWorkTable").clientWidth'), width);
    assert.equal(await run('document.getElementById("productWorkspaceDetail").getBoundingClientRect().right === document.getElementById("productWorkspaceStages").getBoundingClientRect().right'), true);
    await draft("[data-task-comment-input]", "保留的待办评论");
    const scroll = await run('(() => { const list = document.getElementById("platformWorkTable"); list.scrollTop = 200; return list.scrollTop; })()');
    assert.ok(scroll > 0);
    await screenshot("work-wide.png");
    await escape();
    assert.equal(await run(closed), true);
    assert.equal(await run('document.activeElement.dataset.platformTaskSelect'), "W-11");
    assert.equal(await run('document.getElementById("platformWorkTable").scrollTop'), scroll);
    assert.equal(await run('document.getElementById("productWorkspaceStages").inert'), false);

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
    await draft("[data-feedback-reply]", "保留的反馈回复");
    await screenshot("feedback-wide.png");
    await click("#productWorkspaceDetailClose");
    assert.equal(await run('document.activeElement.dataset.feedbackSelect'), "F-11-V2");
    await click(feedbackRow("F-11-V2"));
    window.setSize(700, 800);
    await wait('innerWidth <= 740 && document.getElementById("feedbackView").inert');
    assert.equal(await run(isOpen("feedback")), true);
    assert.equal(await run('document.getElementById("feedbackView").inert'), true);
    assert.equal(await run('document.getElementById("productWorkspaceDetail").clientWidth >= document.getElementById("productWorkspace").clientWidth - 1'), true);
    assert.equal(await run('document.querySelector("[data-feedback-reply]").value'), "保留的反馈回复");
    await screenshot("feedback-narrow.png");
    await escape();
    assert.equal(await run('document.getElementById("feedbackView").inert'), false);
    assert.equal(await run('document.getElementById("productStageSelect").value'), "feedback");

    await run(`(() => {
      const select = document.getElementById('productStageSelect');
      select.value = 'work';
      select.dispatchEvent(new Event('change'));
    })()`);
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
    await click("#automationDetailButton");
    await wait(isOpen("command"));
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
