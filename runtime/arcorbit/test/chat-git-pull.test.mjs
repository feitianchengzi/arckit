import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createChatGit} from '../src/chat-git.mjs';
import {createRepositoryService} from '../src/release/repository-service.mjs';
const git=(cwd,...args)=>execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','pipe']});
async function fixture(t){
 const dir=await mkdtemp(join(tmpdir(),'chat-pull-'));t.after(()=>rm(dir,{recursive:true,force:true}));
 git(dir,'init','--bare','remote');git(dir,'clone',join(dir,'remote'),'local');const local=join(dir,'local');
 const config=root=>{git(root,'config','user.name','Test');git(root,'config','user.email','test@example.invalid');git(root,'config','commit.gpgsign','false');};config(local);
 const commit=async(root,path,text)=>{await writeFile(join(root,path),text);git(root,'add','--',path);git(root,'commit','-m',text);};
 await commit(local,'base.txt','base\n');git(local,'push','-u','origin','HEAD');git(dir,'clone',join(dir,'remote'),'peer');const peer=join(dir,'peer');config(peer);
 const service=createChatGit({runManager:{readDesktopStore:async()=>({projects:[{id:'p',path:local}],sessions:{}})},getAccountScope:async()=> 'account',authorizeSession:async()=>true});t.after(()=>service.close());
 const [state]=await service.command('observe',{project_ids:['p']});const call=async(action,extra={})=>(await service.command(action,{project_id:'p',expected_workspace:state.workspace,...extra})).data;
 const pull=async()=>call('change',{operation:'pull',args:{revision:(await call('workspace')).revision}});
 return {local,peer,commit,call,pull};
}
test('Chat pull fast forwards and automatically merges divergence despite local pull configuration; Release stays ff-only',async t=>{
 const {local,peer,commit,pull}=await fixture(t);
 await commit(peer,'remote.txt','first remote\n');git(peer,'push');let result=await pull();assert.equal(result.ok,true,result.error);assert.equal(git(local,'rev-parse','HEAD'),git(peer,'rev-parse','HEAD'));
 await commit(local,'local.txt','local\n');const localHead=git(local,'rev-parse','HEAD').trim();await commit(peer,'remote.txt','second remote\n');git(peer,'push');git(local,'fetch');
 const release=createRepositoryService();const blocked=await release.execute(local,'pull',{revision:(await release.snapshot(local)).revision});assert.equal(blocked.ok,false);assert.match(blocked.error,/fast-forward/);
 git(local,'config','pull.rebase','true');git(local,'config','pull.ff','only');git(local,'config','merge.autoStash','true');
 result=await pull();assert.equal(result.ok,true,result.error);assert.equal(result.snapshot.behind,0);const parents=git(local,'rev-list','--parents','-1','HEAD').trim().split(' ');assert.equal(parents.length,3);assert.equal(parents[1],localHead);assert.equal(parents[2],git(peer,'rev-parse','HEAD').trim());assert.equal(await readFile(join(local,'local.txt'),'utf8'),'local\n');
});
test('Chat pull keeps real conflicts visible and abort restores local commit',async t=>{
 const {local,peer,commit,call,pull}=await fixture(t);await commit(local,'base.txt','ours\n');const head=git(local,'rev-parse','HEAD');await commit(peer,'base.txt','theirs\n');git(peer,'push');
 let result=await pull();assert.equal(result.ok,false);assert.ok(result.snapshot.state.includes('MERGE_HEAD'));assert.deepEqual(result.snapshot.conflicted,['base.txt']);assert.match(await readFile(join(local,'base.txt'),'utf8'),/<<<<<<< HEAD/);
 result=await call('change',{operation:'abort',args:{revision:result.snapshot.revision,operation:'merge'}});assert.equal(result.ok,true,result.error);assert.equal(git(local,'rev-parse','HEAD'),head);assert.equal(await readFile(join(local,'base.txt'),'utf8'),'ours\n');
});
test('Chat pull preserves dirty worktree without automatic stash',async t=>{
 const {local,peer,commit,pull}=await fixture(t);await commit(peer,'base.txt','remote\n');git(peer,'push');await writeFile(join(local,'base.txt'),'unsaved local\n');git(local,'config','merge.autoStash','true');const head=git(local,'rev-parse','HEAD');
 const result=await pull();assert.equal(result.ok,false);assert.match(result.error,/本地修改/);assert.equal(git(local,'rev-parse','HEAD'),head);assert.equal(await readFile(join(local,'base.txt'),'utf8'),'unsaved local\n');assert.equal(git(local,'stash','list'),'');
});
