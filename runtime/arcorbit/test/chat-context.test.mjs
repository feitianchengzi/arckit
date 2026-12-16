import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeChatContext} from '../src/chat-context.mjs';
test('Git references preserve immutable deleted-file snapshots with bounded content',()=>{
 const value={kind:'git',id:'git:staged:deleted.js',path:'deleted.js',project_id:'p',mode:'staged',revision:'r1',content:'-old line\n',label:'deleted.js'};
 const context=normalizeChatContext({refs:[value]});value.content='changed';assert.equal(context.refs[0].content,'-old line\n');assert.equal(context.refs[0].revision,'r1');assert.equal(context.refs[0].path,'deleted.js');
 assert.equal(normalizeChatContext({refs:[{...value,content:'x'.repeat(100000)}]}).refs[0].content.length,64000);
 assert.deepEqual(normalizeChatContext({refs:[{kind:'unknown'}]}).refs,[]);
});
