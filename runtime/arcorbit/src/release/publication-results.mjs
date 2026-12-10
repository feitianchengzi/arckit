import { connect } from 'node:net';
import { stat } from 'node:fs/promises';
import { relative } from 'node:path';
import { validRelative, workspacePath } from './workspace-files.mjs';

const receiptKinds = ['git','ci','channel','deployment','preview','artifact'];

function usableUrl(value) {
  const url = new URL(value);
  if (!['https:','http:'].includes(url.protocol) || url.username || url.password || url.href.length > 2048) {
    throw Error('发布结果链接无效。');
  }
  return url;
}

export function releaseReceipt(value) {
  if (!value || !receiptKinds.includes(value.kind)) throw Error('发布凭证类型无效。');
  const {kind, id, path} = value;
  if (kind === 'artifact') {
    if (typeof path !== 'string' || !path.trim() || path.length > 1024) throw Error('需要有效的项目产物路径。');
    return {kind,path:validRelative(path),verification:'reported'};
  }
  if (typeof id !== 'string' || !id.trim() || id.length > 512) throw Error('请提供有效的编号或引用。');
  const url = value.url ? usableUrl(value.url).href : '';
  if (kind === 'preview' && !url) throw Error('预览结果需要地址。');
  return {kind,id,url,verification:'reported'};
}

export function publicationResults(evidence = []) {
  const results = new Map();
  for (const item of evidence) {
    if (item.kind === 'artifact' && item.path) {
      const key = `artifact:${item.path}`;
      const verification = item.verification || 'observed';
      if (results.get(key)?.verification !== 'observed') results.set(key,{key,kind:item.kind,path:item.path,verification,availability:'unknown'});
    } else if (receiptKinds.includes(item.kind) && item.url) {
      try {
        const url = usableUrl(item.url).href;
        const key = `${item.kind}:${url}`;
        results.set(key,{key,kind:item.kind,url,id:item.id,verification:item.verification,availability:'unknown'});
      } catch { /* Historical records may contain an unusable link. The evidence remains readable. */ }
    }
  }
  return [...results.values()];
}

function localEndpoint(raw) {
  const url = usableUrl(raw);
  const endpoints = new Map([['localhost',['127.0.0.1','::1']],['127.0.0.1',['127.0.0.1']],['[::1]',['::1']]]);
  return {hosts:endpoints.get(url.hostname) || [],port:Number(url.port || (url.protocol === 'https:' ? 443 : 80))};
}

function portResponds(host,port) {
  return new Promise(resolve => {
    const socket = connect({host,port});
    const finish = result => { socket.destroy(); resolve(result); };
    socket.once('connect',() => finish(true));
    socket.once('error',() => finish(false));
    socket.setTimeout(280,() => finish(false));
  });
}

export async function inspectPublicationResult(owner,run,result) {
  if (result.kind === 'artifact') {
    if (owner.path !== run.workspace) return {...result,availability:'old_workspace'};
    try {
      const location = await workspacePath(run.workspace,result.path);
      validRelative(relative(run.workspace,location));
      await stat(location);
      return {...result,location,availability:'present'};
    } catch (error) {
      return {...result,availability:error.code === 'ENOENT' ? 'missing' : 'unavailable'};
    }
  }
  if (result.kind === 'preview') {
    const {hosts,port} = localEndpoint(result.url);
    if (hosts.length) {
      const reachable = (await Promise.all(hosts.map(host=>portResponds(host,port)))).some(Boolean);
      return {...result,availability:reachable ? 'reachable' : 'stopped'};
    }
  }
  return result;
}
