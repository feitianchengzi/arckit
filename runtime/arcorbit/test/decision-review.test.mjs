import test from 'node:test';
import assert from 'node:assert/strict';
import {decisionReviewHTML} from '../desktop/renderer/decision-review.mjs';
test('review shows actual vs recommended choices, handling separately, and escapes user content',()=>{
 const html=decisionReviewHTML([{id:'d',reason:'<img src=x onerror=alert(1)>',execution_status:'adopted',review_status:'changes_requested',options:[{id:'a',label:'Original',description:'First'},{id:'b',label:'Alternative',description:'Second'}],recommended_option:'b',selected_option:'a',rationale:'Limited impact',authorization_basis:'User task',assumptions:[],missing_information:[],impact:'Local',correction:'Replace',evidence:['test:one'],feedback:[{kind:'change',option_id:'b',status:'pending'}]}]);
 assert.match(html,/推荐：Alternative · 实际选择：Original/);assert.match(html,/已保存，待处理/);assert.match(html,/收到反馈不代表已修正/);assert.doesNotMatch(html,/<img/);assert.match(html,/&lt;img/);assert.match(html,/value="constraint"/);
});
