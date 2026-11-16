const esc = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
// Keep raw hunk boundaries for exact index operations; the viewer never rewrites patches.
export function parseGitPatch(patch) {
  const lines=patch.split('\n'), header=[], hunks=[];let hunk=null;
  for(const line of lines){if(/^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/.test(line)){hunk={header:line,lines:[]};hunks.push(hunk);}else if(hunk)hunk.lines.push(line);else header.push(line);}
  return {header:header.join('\n'),hunks};
}
export function gitHunkPatch(patch,index){const parsed=parseGitPatch(patch),h=parsed.hunks[index];if(!h)throw Error('变更块已失效，请重新读取。');return parsed.header+'\n'+h.header+'\n'+h.lines.join('\n').replace(/\n*$/,'')+'\n';}
function splitLines(lines, old, next) {
  const rows=[];let removed=[],added=[];
  const cell=(line,number,kind)=>`<div class="git-split-cell ${kind}"><span>${number??''}</span><code>${esc(line??'')}</code></div>`;
  const flush=()=>{for(let i=0;i<Math.max(removed.length,added.length);i++)rows.push(cell(removed[i],i<removed.length?old++:null,'deletion')+cell(added[i],i<added.length?next++:null,'addition'));removed=[];added=[];};
  for(const line of lines){if(line.startsWith('-'))removed.push(line.slice(1));else if(line.startsWith('+'))added.push(line.slice(1));else {flush();if(line.startsWith(' '))rows.push(cell(line.slice(1),old++,'')+cell(line.slice(1),next++,''));else if(line)rows.push(cell(line,null,'')+cell(line,null,''));}}
  flush();return rows.map(row=>`<div class="git-split-row">${row}</div>`).join('');
}
export function renderGitPatch(data,{split=false,canStage=false,staged=false}={}){
  if(data.binary)return '<p class="empty-state">二进制文件无法显示文本差异。</p>';
  const {hunks}=parseGitPatch(data.patch||'');
  if(!hunks.length)return `<pre class="git-plain-content">${esc(data.patch||data.modified||'当前没有可显示的差异。')}</pre>`;
  return hunks.map((h,index)=>{const match=h.header.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)/);let old=+match[1],next=+match[2];return `<section class="git-diff-hunk"><header><code>${esc(h.header)}</code>${canStage?`<button data-git-doc="hunk" data-index="${index}">${staged?'取消暂存此块':'暂存此块'}</button>`:''}</header><div class="git-code ${split?'is-split':''}">${split?splitLines(h.lines,old,next):h.lines.filter((line,i)=>line||i<h.lines.length-1).map(line=>{const kind=line[0],left=kind==='+'||kind==='\\'?'':old++,right=kind==='-'||kind==='\\'?'':next++;return `<div class="git-code-line ${kind==='+'?'addition':kind==='-'?'deletion':'context'}"><span>${left}</span><span>${right}</span><b>${esc(kind)}</b><code>${esc(line.slice(1))}</code></div>`;}).join('')}</div></section>`;}).join('');
}
