import { app, BrowserWindow } from 'electron';
import { readFile, writeFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
const output=await mkdtemp(join(tmpdir(),'arcorbit-toolbar-'));
app.setPath('userData',join(output,'profile'));app.disableHardwareAcceleration();app.on('window-all-closed',()=>{});
app.whenReady().then(async()=>{
const root=fileURLToPath(new URL('../../desktop/renderer/',import.meta.url));
let html=await readFile(join(root,'index.html'),'utf8');
html=html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g,'').replace('<head>',`<head><base href="${pathToFileURL(root).href}">`);
await writeFile(join(output,'index.html'),html);
const win=new BrowserWindow({show:false,width:1440,height:900});
try {
 await win.loadFile(join(output,'index.html'));
 const measure=async fullscreen=>win.webContents.executeJavaScript(`(async()=>{
 document.documentElement.dataset.windowControlMode='native-macos';document.documentElement.dataset.windowFullscreen='${fullscreen}';
 document.body.className='chat-active';document.querySelectorAll('.app-view').forEach(v=>v.classList.remove('is-active')); document.getElementById('authBootScreen').style.display='none';document.getElementById('setupReadiness').style.display='none';document.getElementById('chatView').classList.add('is-active');
 await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
 await Promise.all(document.getAnimations().map(animation=>animation.finished));
 const rect=s=>{const r=document.querySelector(s).getBoundingClientRect();return {top:r.top,left:r.left,height:r.height,bottom:r.bottom};};
 return {app:rect('.desktop-app'),stage:rect('.app-stage'),scroll:scrollY,logo:rect('.sidebar-brand'),toolbar:!!document.querySelector('.commandbar'),chat:rect('.chat-workspace'),divider:getComputedStyle(document.querySelector('.sidebar'),'::after').top};})()`);
 const normal=await measure(false);await writeFile(join(output,'window.png'),(await win.webContents.capturePage()).toPNG());
 const full=await measure(true);await writeFile(join(output,'fullscreen.png'),(await win.webContents.capturePage()).toPNG());
 assert.equal(normal.toolbar,false);assert.equal(normal.chat.top,0);assert.ok(normal.logo.top>=40);assert.equal(normal.stage.left,84);
 assert.ok(full.logo.top<10);assert.equal(full.chat.top,normal.chat.top);assert.equal(full.stage.left,84);
 console.log(JSON.stringify({output,normal,full}));
} finally {win.destroy();}
app.quit();

}).catch(error=>{console.error(error);app.exit(1);});
