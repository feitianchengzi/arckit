import { createChatFiles } from "../../src/chat-files.mjs";
import { createChatGit } from "../../src/chat-git.mjs";
import { execFileSync } from "node:child_process";
import { app, BrowserWindow, ipcMain } from "electron";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const temp = await mkdtemp(join(tmpdir(), "arcorbit-product-workspace-"));
const evidence = process.env.ARCORBIT_TEST_OUTPUT;
process.env.ARCORBIT_ELECTRON_FEEDBACK_V2_TEST = "1";
process.env.ARCORBIT_AUTO_CHAT_FIXTURE = "1";
process.env.ARCORBIT_WORK_DETAIL_REFRESH_FIXTURE = "1";
app.setPath("userData", temp);
app.disableHardwareAcceleration();
app.on("window-all-closed", () => {});
app.whenReady().then(async () => {

  process.env.ARCORBIT_PRODUCT_TOOLS_FIXTURE = "1";
  const root = join(temp, 'workspace');
  await mkdir(root);
  execFileSync('git', ['init', '-b', 'main'], {cwd:root});
  await writeFile(join(root, 'example.js'), 'const example = 1;');
  const other = join(temp, 'other');
  await mkdir(other);
  const store = {projects:[{id:'local-11',name:'ArcOrbit',path:root},{id:'local-21',name:'Other',path:other}],
    sessions:{'local-21':[{id:'CHAT-T-21',project_id:'local-21',kind:'chat'}]}};
  const options = {runManager:{readDesktopStore:async()=>store,readDesktopChatMetadata:async()=>store},getAccountScope:async()=>'fixture',authorizeSession:async()=>true};
  const files = createChatFiles(options);
  const git = createChatGit(options);
  ipcMain.handle('arckit:chat-files', (_, action, input) => files.command(action,input));
  ipcMain.handle('test:chat-git', (_, action, input) => git.command(action,input));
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
    await run("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))");
    await new Promise(resolve=>setTimeout(resolve,100));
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
    assert.ok(await panelWidth('#productWorkspaceCatalog #chatSessionList') > 0);
    assert.equal(await panelWidth('[data-page="chat"]'), 0);
    assert.equal(await run("document.querySelectorAll('[data-chat-session-id]').length"), 0);
    const chatBefore = await run('arcorbitChatFiles.chats.current()');
    await click('#chatSidebarFiles');
    await wait("document.querySelector('[data-file-row]')?.offsetWidth > 0");
    await click('[data-file-row="example.js"] button');
    await wait("arcorbitChatFiles.editor()?.getModel()?.getValue().includes('example')");
    await screenshot('files-stage.png');
    await click('#chatSidebarGit');
    await wait("document.querySelector('[data-git-row] button')?.offsetWidth > 0");
    await click('[data-git-row] button');
    await wait("document.querySelector('.chat-git-document')?.offsetHeight > 0");
    assert.equal(await run("document.querySelectorAll('[data-chat-file=tab]').length"), 2);
    await screenshot('git-stage.png');
    await click('[data-chat-file=stage]');
    assert.equal(await run('arcorbitChatFiles.chats.current()'),chatBefore);
    assert.ok(await panelWidth('#chatGitPanel') > 0);
    await click('#workspaceProduct');
    await screenshot('stage-tabs.png');
    await click('[data-chat-file=stage]');
    assert.equal(await run("document.querySelectorAll('[data-chat-file=stage]').length"),1);
    await click('[data-workspace-product="12"]');
    await click('#chatSidebarGit');
    await wait("document.querySelector('.workspace-empty').offsetWidth>0");
    assert.equal(await panelWidth('#chatGitPanel'),0);
    assert.equal(await run("document.querySelectorAll('[data-chat-file=tab]').length"),0);
    await click('[data-workspace-product="11"]');
    await wait("document.querySelectorAll('[data-chat-file=tab]').length===2");
    assert.ok(await run("document.querySelector('[data-chat-file=stage]').getAttribute('aria-selected')==='true'"));
    const otherWaiting = '[data-workspace-product="21"] [data-state="waiting"]';
    await run("arckitDesktop.setTestConversationExecution({id:'CHAT-T-21',projectId:'local-21',turn:{status:'waiting_approval',started_at:'2026-12-10T10:00:00Z'}})");
    await wait(`document.querySelector('${otherWaiting}')?.title === '待处理 1'`);
    assert.equal(await run("document.querySelector('[data-workspace-product][aria-current=true]').dataset.workspaceProduct"), "11");
    await resize('.workspace-split', 'ArrowDown');
    assert.equal(await run("localStorage.getItem('arcorbit.workspace.productHeightPercent')"), '50');
    await click('[data-chat-list-mode="all"]');
    assert.equal(await run("!!document.querySelector('[data-chat-session-id=CHAT-T-21]')"), false);
    await click('[data-workspace-product="21"]');
    await wait("Boolean(document.querySelector('[data-chat-session-id=CHAT-T-21]'))");
    await click('[data-page="operations"]');
    await click('[data-chat-session-id="CHAT-T-21"]');
    await wait("document.body.classList.contains('chat-active')");
    assert.ok(await panelWidth('#chatSessionsPanel .workspace-split') > 0);
    await wait("document.querySelector('#chatInput').offsetWidth > 0 && document.querySelector('#productWorkspaceStages').hidden");
    assert.ok(await run("document.querySelector('#chatTranscript').textContent.includes('Outside Workset transcript')"));
    assert.equal(await run("document.querySelectorAll('[data-chat-file=tab]').length"),0);
    await wait("document.querySelector('#conversationTask').textContent.includes('优化阅读体验')");
    await screenshot('overview.png');
    await click('[data-overview=comments]');
    await wait("document.querySelector('#chatTaskInspector [data-task-comment-input]')?.offsetWidth>0");
    await draft('#chatTaskInspector [data-task-comment-input]', '保留我的评论');
    await screenshot('task.png');
    await click('#chatSidebarFiles');
    assert.ok(await panelWidth('#chatTaskInspector')>0);
    await click('#workspaceConversation');
    await click('[data-chat-file=chat-page]');
    await click('[data-overview=task]');
    assert.equal(await run("document.querySelector('#chatTaskInspector [data-task-comment-input]').value"),'保留我的评论');
    assert.equal(await run("document.querySelectorAll('[data-chat-file=object]').length"),1);
    await click('[data-chat-file=object-close]');
    assert.ok(await panelWidth('#chatInput')>0);
    await click('#workspaceProduct');
    assert.ok(await panelWidth('[data-page=operations]') > 0);
    await click('[data-page=feedback]');
    await wait("document.querySelector('[data-chat-file=stage][data-path=feedback]')?.offsetWidth>0");
    await click('[data-chat-file=chat-page]');
    await wait("document.querySelector('#chatInput').offsetWidth>0");
    await click('[data-chat-file=stage-close][data-path=feedback]');
    assert.equal(await run("document.querySelectorAll('[data-chat-file=stage][data-path=feedback]').length"),0);
    assert.ok(await panelWidth('#chatInput')>0);
    await click('#workspaceProduct');
    await click('[data-page=operations]');
    await click('[data-workspace-product="21"]');
    await wait("document.querySelector('#operationsView').classList.contains('is-active')");
    assert.ok(await run("!document.querySelector('#productWorkspaceStages').hidden && !document.querySelector('#chatInput').offsetWidth"));
    await click('[data-workspace-product="11"]');
    await wait("document.querySelector('[data-page=scheduled]').classList.contains('is-active')");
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
    await click('#chatSidebarFiles');
    await wait("document.querySelector('#chatFilesTree').offsetWidth>0");
    await click('#workspaceProduct');
    await wait(isOpen('work'));
    assert.equal(await run('document.querySelector("[data-task-comment-input]").value'),'保留的待办评论');
    await escape();
    assert.equal(await run(closed), true);
    assert.equal(await run('document.activeElement.dataset.platformTaskSelect'), "W-11");
    assert.equal(await run('document.getElementById("platformWorkTable").scrollTop'), scroll);
    assert.equal(await panelWidth(rightPanel), 340);
    assert.equal(await panelWidth("#workView"), width);

    await click('[data-workspace-product="21"]');
    await wait("document.querySelector('[data-page=operations]').classList.contains('is-active')");
    await click('[data-workspace-product="11"]');
    await wait("document.querySelector('#platformWorkTable').scrollTop === " + scroll);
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

    for (const stage of ['scheduled','idea','work','command','release','operations','feedback']) {
      await click(`[data-page="${stage}"]`);
      await wait(`document.querySelector('.app-view.is-active')?.dataset.pageView === '${stage}'`);
      assert.ok(await run("!document.querySelector('#productConversation') && !document.querySelector('#chatInput').offsetWidth"));
      assert.deepEqual(await run("Array.from(document.querySelectorAll('[data-chat-file=stage]'),b=>b.dataset.path)"),[stage]);
    }
    const stageIds = () => run("Array.from(document.querySelectorAll('[data-chat-file=stage]'),b=>b.dataset.path)");
    const selectStage = async id => {
      await click(`[data-page="${id}"]`);
      await wait(`document.querySelector('[data-chat-file=stage][data-path="${id}"][aria-selected=true]')?.offsetWidth>0`);
    };
    for (const product of ['11','all']) {
      await click(`[data-workspace-product="${product}"]`);
      await wait(`document.querySelector('[data-workspace-product="${product}"][aria-current=true]')`);
      await selectStage('scheduled');
      await click('[data-chat-file=stage-retain][data-path=scheduled]');
      await selectStage('work');
      await selectStage('feedback');
      assert.deepEqual(await stageIds(),['scheduled','feedback']);
      assert.ok(await run(`Array.from(document.querySelectorAll('[data-chat-file=stage]')).every(title => {
        const pin = title.nextElementSibling;
        const close = pin.nextElementSibling;
        const center = el => {
          const rect = el.getBoundingClientRect();
          return rect.y + rect.height / 2;
        };
        return title.offsetWidth > 0 && Math.abs(center(pin.querySelector('svg')) - center(title) - 1) <= 0.5
          && parseFloat(getComputedStyle(title).paddingInlineEnd) <= 4
          && pin.offsetWidth <= 22 && close.offsetWidth <= 22;
      })`));
      assert.ok(await run(`(() => {
        const tab = document.querySelector('[data-chat-file=stage]').parentElement.cloneNode(true);
        const title = tab.querySelector('[role=tab]');
        document.querySelector('.chat-file-tabs').append(tab);
        const contained = () => {
          const [label, pin, close] = Array.from(tab.children, el => el.getBoundingClientRect());
          const bounds = tab.getBoundingClientRect();
          return label.left >= bounds.left && label.right <= pin.left && pin.right <= close.left
            && close.right <= bounds.right - 1 && close.width === 20;
        };
        try {
          for (const label of ['Git', '产品工作区对话详情与页签切换体验']) {
            title.textContent = label;
            const range = document.createRange();
            range.selectNodeContents(title);
            const css = getComputedStyle(title);
            const expected = range.getBoundingClientRect().width + parseFloat(css.paddingLeft) + parseFloat(css.paddingRight);
            if (!contained() || Math.abs(title.offsetWidth - expected) > 1 || title.scrollWidth > title.clientWidth) return false;
          }
          title.textContent = '超长标题'.repeat(20);
          return contained() && title.offsetWidth === 240 && title.scrollWidth > title.clientWidth && getComputedStyle(title).textOverflow === 'ellipsis';
        } finally { tab.remove(); }
      })()`));
      await selectStage('scheduled');
      assert.deepEqual(await stageIds(),['scheduled','feedback']);
      await selectStage('release');
      assert.deepEqual(await stageIds(),['scheduled','release']);
      const selectedTab = '.chat-file-tab:has([data-chat-file=stage][aria-selected=true])';
      const targets = await run(`Array.from(document.querySelector('${selectedTab}').children, el => el.getBoundingClientRect().toJSON())`);
      const strip = {x:Math.ceil(targets[0].left), y:Math.round(targets[0].bottom)-2, width:Math.floor(targets[2].right)-Math.ceil(targets[0].left), height:2};
      const underline = async () => (await window.webContents.capturePage(strip)).toBitmap();
      const baseline = await underline();
      const protocol = window.webContents.debugger;
      if (!protocol.isAttached()) protocol.attach('1.3');
      for (const [index, rect] of targets.entries()) {
        await protocol.sendCommand('Input.dispatchMouseEvent', {type:'mouseMoved', x:rect.x+rect.width/2, y:rect.y+rect.height/2});
        await wait(`Boolean(document.querySelector('${selectedTab} > button:nth-child(${index+1}):hover'))`);
        assert.ok((await underline()).equals(baseline), 'Hover must preserve the entire selected tab underline');
      }
      await click('[data-chat-file=stage-retain][data-path=scheduled][aria-pressed=true]');
      assert.deepEqual(await stageIds(),['scheduled']);
      await selectStage('operations');
      assert.deepEqual(await stageIds(),['operations']);
    }
    await click('[data-workspace-product="11"]');
    await wait(`document.querySelector('[data-workspace-product="11"][aria-current=true]')`);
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
