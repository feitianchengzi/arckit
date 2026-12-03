import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createChatGit} from '../src/chat-git.mjs';
import {gitHunkPatch,parseGitPatch,renderGitPatch} from '../desktop/renderer/git-diff-view.mjs';
test('real workspace stages one hunk, rejects stale changes, unstages, commits only the index and guards account',async t=>{
 const root=await mkdtemp(join(tmpdir(),'git-workspace-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'});
 git('init','-b','main');git('config','user.name','Test');git('config','user.email','test@example.invalid');git('config','commit.gpgsign','false');
 const original=Array.from({length:30},(_,i)=>`line ${i}`).join('\n')+'\n';await writeFile(join(root,'a.txt'),original);git('add','.');git('commit','-m','base');
 let account='a';const service=createChatGit({runManager:{readDesktopStore:async()=>({projects:[{id:'p',path:root}],sessions:{}})},getAccountScope:async()=>account,authorizeSession:async()=>true});t.after(()=>service.close());
 const [observation]=await service.command('observe',{project_ids:['p']});const input={project_id:'p',expected_workspace:observation.workspace};const call=async(action,extra={})=>(await service.command(action,{...input,...extra})).data;
 await writeFile(join(root,'a.txt'),original.replace('line 1\n','changed 1\n').replace('line 27\n','changed 27\n'));
 const diff=await call('workspace-diff',{path:'a.txt',mode:'worktree'});assert.equal(parseGitPatch(diff.patch).hunks.length,2);
 const patch=gitHunkPatch(diff.patch,0);let result=await call('change',{operation:'patch',args:{revision:diff.revision,patch}});assert.equal(result.ok,true,result.error);assert.match(git('diff','--cached'),/changed 1/);assert.doesNotMatch(git('diff','--cached'),/changed 27/);
 await assert.rejects(call('change',{operation:'stage',args:{revision:diff.revision,paths:['a.txt']}}),/状态已变化/);
 result=await call('change',{operation:'unstage',args:{revision:result.snapshot.revision,paths:['a.txt']}});assert.equal(result.ok,true);assert.equal(git('diff','--cached'),'');
 result=await call('change',{operation:'patch',args:{revision:result.snapshot.revision,patch}});assert.equal(result.ok,true);
 result=await call('change',{operation:'commit',args:{revision:result.snapshot.revision,message:'partial'}});assert.equal(result.ok,true,result.error);assert.match(git('show','HEAD:a.txt'),/changed 1/);assert.doesNotMatch(git('show','HEAD:a.txt'),/changed 27/);assert.match(git('diff'),/changed 27/);
 assert.match(renderGitPatch(diff,{split:true}),/git-split-row/);assert.doesNotMatch(renderGitPatch({modified:'<script>'}),/<script>/);

 result=await call('change',{operation:'branch',args:{revision:result.snapshot.revision,ref:'feature/git-ui'}});assert.equal(result.ok,true,result.error);assert.equal(result.snapshot.branch,'feature/git-ui');
 const remote=await mkdtemp(join(tmpdir(),'git-ui-remote-'));t.after(()=>rm(remote,{recursive:true,force:true}));execFileSync('git',['init','--bare',remote]);git('remote','add','origin',remote);
 let state=await call('workspace');const push={revision:state.revision,remote:'origin',ref:'feature/git-ui',setUpstream:true};
 const prep=await call('prepare-change',{operation:'push',args:push});result=await call('change',{operation:'push',args:{...push,token:prep.token}});assert.equal(result.ok,true,result.error);assert.equal(result.snapshot.tracking,'origin/feature/git-ui');
 result=await call('change',{operation:'pull',args:{revision:result.snapshot.revision}});assert.equal(result.ok,false);assert.match(result.error,/本地修改/);
 account='b';await assert.rejects(call('change',{operation:'stage',args:{revision:result.snapshot.revision,paths:['a.txt']}}),/变化/);
});

test('Chat merges branches, protects dirty work and supports conflict abort',async t=>{
 const root=await mkdtemp(join(tmpdir(),'chat-merge-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'});
 git('init','-b','main');git('config','user.name','Test');git('config','user.email','test@example.invalid');git('config','commit.gpgsign','false');
 await writeFile(join(root,'a.txt'),'base\n');git('add','.');git('commit','-m','base');
 git('switch','-c','feature');await writeFile(join(root,'a.txt'),'feature\n');git('commit','-am','feature');git('switch','main');
 const service=createChatGit({runManager:{readDesktopStore:async()=>({projects:[{id:'p',path:root}],sessions:{}})},getAccountScope:async()=>'a',authorizeSession:async()=>true});t.after(()=>service.close());
 const [observed]=await service.command('observe',{project_ids:['p']});
 const call=async(action,extra={})=>(await service.command(action,{project_id:'p',expected_workspace:observed.workspace,...extra})).data;
 const merge=async ref=>call('change',{operation:'merge',args:{revision:(await call('workspace')).revision,ref}});
 await writeFile(join(root,'a.txt'),'dirty\n');let result=await merge('feature');assert.equal(result.ok,false);assert.match(result.error,/本地修改/);assert.equal(git('show','HEAD:a.txt'),'base\n');
 git('restore','a.txt');result=await merge('refs/heads/feature');assert.equal(result.ok,true,result.error);assert.equal(result.snapshot.branch,'main');assert.equal(git('show','HEAD:a.txt'),'feature\n');
 git('switch','-c','conflict');await writeFile(join(root,'a.txt'),'other\n');git('commit','-am','other');git('switch','main');await writeFile(join(root,'a.txt'),'main\n');git('commit','-am','main');const head=git('rev-parse','HEAD');
 result=await merge('conflict');assert.equal(result.ok,false);assert.ok(result.snapshot.state.includes('MERGE_HEAD'));assert.deepEqual(result.snapshot.conflicted,['a.txt']);
 result=await call('change',{operation:'abort',args:{revision:result.snapshot.revision,operation:'merge'}});assert.equal(result.ok,true,result.error);assert.equal(git('rev-parse','HEAD'),head);assert.equal(result.snapshot.dirty,false);
});
