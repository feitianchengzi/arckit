import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import test from "node:test";
import electron from "electron";

test("Product hosts the existing stage views and restores detail context at desktop and compact widths", {
  skip: process.env.ARCORBIT_PRODUCT_WORKSPACE_ELECTRON_TEST !== "1" && "set ARCORBIT_PRODUCT_WORKSPACE_ELECTRON_TEST=1"
}, async () => {
  const fixture = fileURLToPath(new URL("./fixtures/product-workspace-electron.mjs", import.meta.url));
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  await promisify(execFile)(electron, [fixture], { env, timeout: 30000 });
});
