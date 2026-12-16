import { tmpdir } from 'node:os';
import test from 'node:test';
import assert from 'node:assert/strict';
import { realpath, mkdtemp, writeFile, mkdir, readFile, symlink, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { simpleGit } from 'simple-git';
import { createRepositoryService } from '../src/release/repository-service.mjs';
import { readWorkspaceFile, saveWorkspaceFile, listWorkspaceFiles } from '../src/release/workspace-files.mjs';
import { createReleaseCoordinator } from '../src/release/release-coordinator.mjs';
async function fixture(t){const dir=await realpath(await mkdtemp(join(tmpdir(),'arcorbit-release-test-')));t.after(()=>rm(dir,{recursive:true,force:true}));const root=join(dir,'repo');await mkdir(root);const git=simpleGit(root);await git.init();await git.addConfig('user.name','Release Test');await git.addConfig('user.email','test@example.invalid');await writeFile(join(root,'a.txt'),'one\ntwo\nthree\n');await git.add('.');await git.commit('initial');return {dir,root,git};}
test('file writes preserve concurrent edits and reject symlink escape',async t=>{const f=await fixture(t);const a=await readWorkspaceFile(f.root,'a.txt');await writeFile(join(f.root,'a.txt'),'external');await assert.rejects(saveWorkspaceFile(f.root,{...a,text:'overwrite'}),/其他操作/);assert.equal(await readFile(join(f.root,'a.txt'),'utf8'),'external');await writeFile(join(f.dir,'secret'),'private');await symlink(join(f.dir,'secret'),join(f.root,'outside'));await assert.rejects(readWorkspaceFile(f.root,'outside'),/超出/);assert(!(await listWorkspaceFiles(f.root)).some(f=>f.name==='outside'));});
test('partial staging changes only selected patch and commits actual index',async t=>{const f=await fixture(t),service=createRepositoryService();await writeFile(join(f.root,'a.txt'),'ONE\ntwo\nTHREE\n');let s=await service.snapshot(f.root);const patch='diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1,3 +1,3 @@\n-one\n+ONE\n two\n three\n';const staged=await service.execute(f.root,'patch',{revision:s.revision,patch});assert.equal(staged.ok,true,staged.error);assert.equal(await f.git.show([':a.txt']),'ONE\ntwo\nthree\n');s=staged.snapshot;const result=await service.execute(f.root,'commit',{message:'partial',revision:s.revision});assert(result.ok,result.error);assert.equal(await f.git.show(['HEAD:a.txt']),'ONE\ntwo\nthree\n');assert.equal(await readFile(join(f.root,'a.txt'),'utf8'),'ONE\ntwo\nTHREE\n');});
test('destructive confirmation binds args and source revision',async t=>{const f=await fixture(t),service=createRepositoryService();await writeFile(join(f.root,'a.txt'),'changed');const input={paths:['a.txt']};const plan=await service.prepare(f.root,'discard',input);await writeFile(join(f.root,'a.txt'),'new edit');await assert.rejects(service.execute(f.root,'discard',{...input,token:plan.token}),/确认/);assert.equal(await readFile(join(f.root,'a.txt'),'utf8'),'new edit');const next=await service.prepare(f.root,'discard',input);assert((await service.execute(f.root,'discard',{...input,token:next.token})).ok);});
test('merge conflict remains visible and abort restores original branch',async t=>{const f=await fixture(t),service=createRepositoryService();const original=(await f.git.branchLocal()).current;await f.git.checkoutLocalBranch('other');await writeFile(join(f.root,'a.txt'),'other');await f.git.add('.');await f.git.commit('other');await f.git.checkout(original);await writeFile(join(f.root,'a.txt'),'main');await f.git.add('.');await f.git.commit('main');const merged=await service.execute(f.root,'merge',{ref:'other'});assert.equal(merged.ok,false);assert.deepEqual(merged.snapshot.conflicted,['a.txt']);assert(merged.snapshot.state.includes('MERGE_HEAD'));const diff=await service.diff(f.root,{path:'a.txt',conflict:true});assert.equal(diff.conflicts.ours,'main');assert.equal(diff.conflicts.theirs,'other');assert((await service.execute(f.root,'abort',{operation:'merge'})).ok);assert.equal(await readFile(join(f.root,'a.txt'),'utf8'),'main');});
test('monorepo directories resolve to one repository identity and stale revisions fail',async t=>{const f=await fixture(t),service=createRepositoryService();await mkdir(join(f.root,'sub'));assert.deepEqual(await service.identity(f.root),await service.identity(join(f.root,'sub')));await writeFile(join(f.root,'new.txt'),'first');const before=await service.snapshot(f.root);await writeFile(join(f.root,'new.txt'),'second');await assert.rejects(service.execute(f.root,'stage',{paths:['new.txt'],revision:before.revision}),/状态已变化/);});
test('Git diff never follows a repository symlink into external file',async t=>{const f=await fixture(t),service=createRepositoryService();await writeFile(join(f.dir,'secret'),'do not expose');await symlink(join(f.dir,'secret'),join(f.root,'link'));const diff=await service.diff(f.root,{path:'link'});assert(!diff.modified.includes('do not expose'));assert.equal(diff.modified,join(f.dir,'secret'));});
test('Release binds Agent tools and executions to original workspace and rejects rebind',async t=>{const f=await fixture(t);let bound=f.root;let options;const c=createReleaseCoordinator({dataDir:join(f.dir,'state'),getPlatform:async()=>({projects:[{id:'11',name:'A',local_project_path:bound}]}),getAccountScope:async()=> 'user',getSettings:async()=>({codex:{yolo_mode:true}}),getCodexExecutable:()=> 'codex',createAdapter:()=>({async *runTurn(call){options=call.options;await options.onThreadBound({threadId:'release-thread'});yield {type:'codex.turn.started',turn_id:'turn'};yield {type:'codex.item.completed',params:{item:{type:'agentMessage',id:'reply',text:'Ready'}}};yield {type:'codex.turn.completed',turn:{status:'completed'}};},close(){},async interrupt(){}})});t.after(()=>c.close());await c.chatAction({project_id:'11',action:'send',text:'read project',client_request_id:'request'});for(let n=0;n<100&&!options;n++)await new Promise(r=>setTimeout(r,20));assert.equal(options.yoloMode,true);assert(options.dynamicTools.some(t=>t.name==='release_git'));const state=await options.dynamicToolProvider({tool:'release_context',arguments:{}});assert.equal(state.project.path,f.root);bound=f.dir;await assert.rejects(options.dynamicToolProvider({tool:'release_context',arguments:{}}),/已变化/);});

test('release definitions travel by Git and old runs retain the executed definition',async t=>{
 const f=await fixture(t);
 const remote=join(f.dir,'clone');
 const command="printf '%s\n' 'ARCORBIT_RELEASE_RECEIPT={\"kind\":\"ci\",\"id\":\"fixture-run-99\"}'";
 const original={version:1,id:'pipeline-b',name:'渠道 B',purpose:'触发验证',source:'clean-head',
  executor:{kind:'command',command},completion:{kind:'external'}};
 let root=f.root;
 const open=()=>createReleaseCoordinator({dataDir:join(f.dir,'releases'),getPlatform:async()=>({projects:[{id:'11',name:'A',local_project_path:root}]}),
  getAccountScope:async()=> 'user',getSettings:async()=>({}),confirm:async()=>true});
 let c=open();
 t.after(()=>c.close());
 const invoke=(action,input)=>c.command(action,{...input,project_id:'11'});
 const saved=await invoke('publication.save',{definition:original,revision:null});
 await f.git.add(saved.path);
 await f.git.commit('Add project release method');
 await simpleGit(f.dir).clone(f.root,remote);
 root=remote;
 assert.equal((await invoke('publication.list')).find(item=>item.definition.id==='pipeline-b').revision,saved.revision);
 await writeFile(join(remote,'.arcorbit/releases/other.json'),'not json');
 assert((await invoke('publication.list')).find(x=>x.path.endsWith('other.json')).error);
 await rm(join(remote,'.arcorbit/releases/other.json'));
 const started=await invoke('publication.start',{id:original.id,revision:saved.revision});
 let run;
 for(let n=0;n<100;n++){
  run=await invoke('publication.read',{id:started.id});
  if(run.status==='awaiting_evidence')break;
  await new Promise(resolve=>setTimeout(resolve,30));
 }
 assert.equal(run.status,'awaiting_evidence');
 assert.equal(run.evidence.find(item=>item.kind==='ci')?.verification,'reported');
 assert.equal(run.evidence.find(item=>item.kind==='process')?.exit_code,0);
 const updated=await invoke('publication.save',{definition:{...original,name:'验证 B'},revision:saved.revision});
 await assert.rejects(invoke('publication.save',{definition:original,revision:saved.revision}),/其他操作/);
 assert.notEqual(updated.revision,saved.revision);
 await c.close(); c=open();
 assert.equal((await invoke('publication.read',{id:started.id})).definition.name,'渠道 B');
 assert.equal((await c.detail('11')).definitions[0].definition.name,'验证 B');
 const archived=await invoke('publication.archive',{id:original.id,revision:updated.revision});
 assert.equal(archived.definition.archived,true);
 assert.equal((await invoke('publication.read',{id:started.id})).definition.name,'渠道 B');
 await assert.rejects(invoke('publication.start',{id:original.id,revision:archived.revision}),/已归档/);
});

test('a Git release verifies a real isolated remote ref and records that precise completion',async t=>{
 const f=await fixture(t);
 const remote=join(f.dir,'remote.git');
 await mkdir(remote);
 await simpleGit(remote).init(true);
 await f.git.addRemote('origin',remote);
 const c=createReleaseCoordinator({dataDir:join(f.dir,'state'),getPlatform:async()=>({projects:[{id:'11',name:'A',local_project_path:f.root}]}),
  getAccountScope:async()=> 'user',getSettings:async()=>({}),confirm:async()=>true});
 t.after(()=>c.close());
 const command=(action,input)=>c.command(action,{...input,project_id:'11'});
 const saved=await command('publication.save',{revision:null,definition:{version:1,id:'git-publish',name:'Git 验收',purpose:'核验隔离远端',
  executor:{kind:'command',command:'git push origin HEAD:refs/heads/deploy'},source:'clean-head',
  completion:{kind:'git-ref',remote:'origin',ref:'refs/heads/deploy'}}});
 await f.git.add(saved.path);await f.git.commit('Add isolated release definition');
 const started=await command('publication.start',{id:'git-publish',revision:saved.revision});
 let run;
 for(let n=0;n<120;n++){
  run=await command('publication.read',{id:started.id});
  if(run.status==='completed')break;
  await new Promise(resolve=>setTimeout(resolve,25));
 }
 assert.equal(run.status,'completed',run.message);
 const evidence=run.evidence.find(item=>item.kind==='git_ref');
 assert.equal(evidence.id,(await f.git.revparse(['HEAD'])).trim());
 assert.equal(evidence.verification,'observed');
});

test('failed and interrupted publications retain accurate status and log',async t=>{
 const f=await fixture(t);
 const dataDir=join(f.dir,'release-state');
 const owner={scope:'user',id:'11',path:f.root};
 const definition={version:1,id:'fixture-failure',name:'执行失败',purpose:'验证过程状态',
  executor:{kind:'command',command:'echo failure-log; exit 23'},completion:{kind:'execution'}};
 await mkdir(dataDir);
 await writeFile(join(dataDir,'publications.json'),JSON.stringify({version:1,runs:[{
  id:'previous-run',scope:owner.scope,project_id:owner.id,workspace:owner.path,definition,status:'running',
  created_at:new Date().toISOString(),process_id:'previous-run',evidence:[]
 }]}));
 await writeFile(join(dataDir,'executions.json'),JSON.stringify({version:1,records:[{
  id:'previous-run',scope:owner.scope,project_id:owner.id,workspace:owner.path,status:'running',log:'last known output'
 }]}));

 const coordinator=createReleaseCoordinator({dataDir,getPlatform:async()=>({projects:[
  {id:owner.id,name:'A',local_project_path:owner.path}
 ]}),getAccountScope:async()=>owner.scope,getSettings:async()=>({}),confirm:async()=>true});
 t.after(()=>coordinator.close());
 const command=(action,input)=>coordinator.command(action,{...input,project_id:owner.id});

 const previous=await command('publication.read',{id:'previous-run'});
 assert.equal(previous.status,'interrupted');
 assert.equal(previous.log,'last known output');

 const saved=await command('publication.save',{revision:null,definition});
 const started=await command('publication.start',{id:definition.id,revision:saved.revision});
 let run;
 for(let index=0;index<100;index++){
  run=await command('publication.read',{id:started.id});
  if(run.status==='failed')break;
  await new Promise(resolve=>setTimeout(resolve,20));
 }
 assert.equal(run.status,'failed');
 assert.match(run.log,/failure-log/);
 assert.equal(run.evidence.find(item=>item.kind==='process')?.exit_code,23);
});

test('stopping a published Agent run ends its own session and retains its reported result',async t=>{
 const f=await fixture(t);
 let finish;
 const cancelled=new Promise(resolve=>{finish=resolve;});
 const coordinator=createReleaseCoordinator({dataDir:join(f.dir,'state'),getPlatform:async()=>({projects:[
  {id:'11',name:'A',local_project_path:f.root}
 ]}),getAccountScope:async()=> 'user',getSettings:async()=>({}),getCodexExecutable:()=> 'codex',confirm:async()=>true,
 createAdapter:()=>({async *runTurn({options}){
  await options.onThreadBound({threadId:'stop-test'});
  yield {type:'codex.turn.started',turn_id:'turn'};
  await options.dynamicToolProvider({tool:'release_report_receipt',arguments:{kind:'channel',id:'draft-1',url:'https://example.invalid/1'}});
  await cancelled;
  yield {type:'codex.turn.completed',turn:{status:'interrupted'}};
 },async interrupt(){finish();},close(){finish();}})});
 t.after(()=>coordinator.close());
 const command=(action,input)=>coordinator.command(action,{...input,project_id:'11'});
 const saved=await command('publication.save',{revision:null,definition:{version:1,id:'agent-stop',name:'停止执行',purpose:'隔离测试',
  executor:{kind:'agent',prompt:'Read the isolated test fixture.'},completion:{kind:'external'}}});
 const started=await command('publication.start',{id:'agent-stop',revision:saved.revision});
 let run;
 for(let index=0;index<100;index++){
  run=await command('publication.read',{id:started.id});
  if(run.results.length)break;
  await new Promise(resolve=>setTimeout(resolve,20));
 }
 assert.equal(run.results[0]?.id,'draft-1');
 await command('publication.stop',{id:started.id});
 for(let index=0;index<100;index++){
  run=await command('publication.read',{id:started.id});
  if(run.status==='stopped')break;
  await new Promise(resolve=>setTimeout(resolve,20));
 }
 assert.equal(run.status,'stopped');
 assert.equal(run.results[0]?.verification,'reported');
});

test('confirmed page launch persists before preparation and allows a command with zero results',async t=>{
 const f=await fixture(t);
 let unblock;
 const environment=new Promise(resolve=>{unblock=resolve;});
 const c=createReleaseCoordinator({dataDir:join(f.dir,'state'),getPlatform:async()=>({projects:[
  {id:'11',name:'A',local_project_path:f.root}
 ]}),getAccountScope:async()=> 'user',getSettings:()=>environment,confirm:async()=>true});
 t.after(()=>{unblock({});return c.close();});
 const command=(action,input)=>c.command(action,{...input,project_id:'11'});
 const definition={version:1,id:'script-only',name:'现有脚本',purpose:'运行项目已有命令',
  executor:{kind:'command',command:'echo SCRIPT_ONLY'},completion:{kind:'execution'}};
 const saved=await command('publication.save',{revision:null,definition});
 const started=await command('publication.start',{id:definition.id,revision:saved.revision,background:true,request_id:'fixture-request'});
 assert.equal(started.status,'starting');
 const [pending]=await command('publication.history');
 assert.equal(pending.id,started.id);
 assert.equal(pending.request_id,'fixture-request');
 assert.equal(pending.process_id,undefined);
 unblock({});
 let run;
 for(let index=0;index<100;index++){
  run=await command('publication.read',{id:started.id});
  if(run.status==='completed')break;
  await new Promise(resolve=>setTimeout(resolve,15));
 }
 assert.equal(run.status,'completed');
 assert.deepEqual(run.results,[]);
 assert.match(run.log,/SCRIPT_ONLY/);
});

test('changing the confirmed source during preparation records a failed run without launching the command',async t=>{
 const f=await fixture(t);
 let unblock;
 const environment=new Promise(resolve=>{unblock=resolve;});
 const c=createReleaseCoordinator({dataDir:join(f.dir,'state'),getPlatform:async()=>({projects:[
  {id:'11',name:'A',local_project_path:f.root}
 ]}),getAccountScope:async()=> 'user',getSettings:()=>environment,confirm:async()=>true});
 t.after(()=>{unblock({});return c.close();});
 const command=(action,input)=>c.command(action,{...input,project_id:'11'});
 const definition={version:1,id:'stale-source',name:'工作区复核',purpose:'验证过期授权',
  executor:{kind:'command',command:'echo should-not-launch'},completion:{kind:'execution'}};
 const saved=await command('publication.save',{revision:null,definition});
 const started=await command('publication.start',{id:definition.id,revision:saved.revision,background:true});
 assert.equal(started.status,'starting');
 await writeFile(join(f.root,'a.txt'),'changed after review');
 unblock({});
 let run;
 for(let index=0;index<100;index++){
  run=await command('publication.read',{id:started.id});
  if(run.status==='failed')break;
  await new Promise(resolve=>setTimeout(resolve,15));
 }
 assert.equal(run.status,'failed');
 assert.match(run.message,/代码来源已变化/);
 assert.equal(run.process_id,undefined);
});
