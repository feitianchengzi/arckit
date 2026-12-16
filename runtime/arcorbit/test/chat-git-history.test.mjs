import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {createChatGit} from '../src/chat-git.mjs';
import {createChatGitDetails} from '../src/chat-git-details.mjs';
import {createRepositoryService} from '../src/release/repository-service.mjs';
test('commit file list and central diffs agree for root, merge, literal paths, rename, deletion and binary files',async t=>{
 const root=await mkdtemp(join(tmpdir(),'chat-history-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const git=(...a)=>execFileSync('git',a,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe']});git('init','-b','main');git('config','user.name','Test');git('config','user.email','test@example.invalid');git('config','commit.gpgsign','false');
 await writeFile(join(root,'file[1].txt'),'literal\n');await writeFile(join(root,'file1.txt'),'other\n');git('add','.');git('commit','-m','root');const first=git('rev-parse','HEAD').trim();
 const details=createChatGitDetails(),repo=createRepositoryService();const read=id=>details.read(root,'commit',{commit:id});const diff=(id,path)=>repo.diff(root,{ref:id,path});
 assert.deepEqual((await read(first)).files,['file1.txt','file[1].txt']);let result=await diff(first,'file[1].txt');assert.match(result.patch,/literal/);assert.doesNotMatch(result.patch,/other/);assert.equal(result.base,'');
 git('switch','-c','feature');await writeFile(join(root,'feature.txt'),'from feature\n');git('add','.');git('commit','-m','feature');git('switch','main');await writeFile(join(root,'main.txt'),'main\n');git('add','.');git('commit','-m','main');git('merge','--no-edit','feature');const merge=git('rev-parse','HEAD').trim();assert.deepEqual((await read(merge)).files,['feature.txt']);result=await diff(merge,'feature.txt');assert.match(result.patch,/\+from feature/);assert.equal(result.modified,'from feature\n');
 git('mv','file[1].txt','renamed.txt');git('rm','file1.txt');await writeFile(join(root,'image.bin'),Buffer.from([0,1,2]));git('add','.');git('commit','-m','rename deletion binary');const changed=git('rev-parse','HEAD').trim();assert.deepEqual((await read(changed)).files,['file1.txt','file[1].txt','image.bin','renamed.txt']);assert.match((await diff(changed,'file[1].txt')).patch,/-literal/);assert.match((await diff(changed,'renamed.txt')).patch,/\+literal/);assert.equal((await diff(changed,'image.bin')).binary,true);
 await writeFile(join(root,'.env.example'),'EXAMPLE=value\n');await writeFile(join(root,'-leading.txt'),'leading\n');git('add','--','.env.example','-leading.txt');git('commit','-m','all tracked paths');const allPaths=git('rev-parse','HEAD').trim();
 const chat=createChatGit({runManager:{readDesktopStore:async()=>({projects:[{id:'p',path:root}],sessions:{}})},getAccountScope:async()=>'test',authorizeSession:async()=>true});t.after(()=>chat.close());const [owner]=await chat.command('observe',{project_ids:['p']});
 for(const path of ['.env.example','-leading.txt']){const reply=await chat.command('workspace-diff',{project_id:'p',expected_workspace:owner.workspace,mode:'commit',commit:allPaths,path});assert.ok(reply.data.patch.includes(path));}
 await assert.rejects(repo.diff(root,{ref:allPaths,path:'.env.example'}),/源码浏览范围/);
 git('commit','--allow-empty','-m','empty');assert.deepEqual((await read(git('rev-parse','HEAD').trim())).files,[]);
});
