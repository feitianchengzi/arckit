import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createProductStore } from '../product-store.mjs';
import { readReleaseDefinition, releaseInputValues } from './release-definitions.mjs';
import { workspacePath } from './workspace-files.mjs';
import { inspectPublicationResult, publicationResults, releaseReceipt } from './publication-results.mjs';
import { publicationCompletionLabel } from './publication-completion.mjs';

const active = status => ['starting','running','stopping'].includes(status);
const now = () => new Date().toISOString();
const ownerOf = run => ({scope:run.scope,id:run.project_id,path:run.workspace});

async function localArtifact(owner, path) {
  try {
    const location = await workspacePath(owner.path,path);
    const info = await stat(location);
    return {kind:'artifact',path,size:info.size,modified:info.mtimeMs,changed:info.ctimeMs};
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }
}

function commandReceipts(log) {
  return String(log).split(/[\r\n]+/).filter(line => line.startsWith('ARCORBIT_RELEASE_RECEIPT=')).slice(-20).flatMap(line => {
    try { return [releaseReceipt(JSON.parse(line.slice('ARCORBIT_RELEASE_RECEIPT='.length)))]; }
    catch { return []; }
  });
}

function sameReceipt(left,right) {
  return left.kind===right.kind && left.id===right.id && left.path===right.path && left.url===right.url;
}

function mergeReceipts(existing,added) {
  const results = [...existing];
  for (const receipt of added) {
    if (results.length >= 100) break;
    if (!results.some(item=>sameReceipt(item,receipt))) results.push(receipt);
  }
  return results;
}

export function createPublicationService({dataDir,processes,git,verifyOwner,confirm,runtimeEnv,onChange,agents}) {
  const store = createProductStore(join(dataDir,'publications.json'),{version:1,runs:[]});
  const launching = new Set();
  const settling = new Map();

  async function lookup(owner,id) {
    const record = (await store.read()).runs.find(run => run.id === id && run.scope === owner.scope && run.project_id === owner.id);
    if (!record) throw Error('发布记录不属于当前项目。');
    return record;
  }

  async function update(owner,id,mutate) {
    let record;
    await store.update(state => {
      record = state.runs.find(run => run.id === id && run.scope === owner.scope && run.project_id === owner.id);
      if (!record) throw Error('发布记录不属于当前项目。');
      mutate(record);
    });
    onChange(owner);
    return record;
  }

  async function assessCompletion(owner,run,status,evidence,message='') {
    const condition = run.definition.completion;
    if (status !== 'completed' || condition.kind === 'execution') return {status,evidence,message};
    if (condition.kind === 'external') return {status:'awaiting_evidence',evidence,message};
    try {
      if (condition.kind === 'artifact') {
        const artifact = await localArtifact(owner,condition.path);
        if (artifact && JSON.stringify(artifact) !== JSON.stringify(run.artifact_before)) {
          return {status:'completed',evidence:[...evidence,artifact],message};
        }
        return {status:'awaiting_evidence',evidence,message:'尚未观察到本次运行产生的产物。'};
      }
      const reportedCommit = evidence.findLast(item=>item.kind === 'git' && /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/.test(item.id))?.id;
      const expected = reportedCommit || run.source?.commit || '';
      await verifyOwner(owner);
      const actual = await git.remoteRef(owner.path,condition.remote,condition.ref);
      const matched = Boolean(expected && expected === actual);
      const refs = [{kind:'git_ref',id:actual,ref:condition.ref,remote:condition.remote,expected,verification:'observed'}];
      return {status:matched ? 'completed' : 'awaiting_evidence',evidence:[...evidence,...refs],
        message:matched ? '' : 'Git 远端引用尚未核对到本次提交。'};
    } catch {
      return {status:'awaiting_evidence',evidence,message:'当前无法核验配置声明的完成条件。'};
    }
  }

  async function settleCommand(run,process) {
    const owner = ownerOf(run);
    const result = await processes.read(owner,process.id);
    const receipts = mergeReceipts(run.evidence,commandReceipts(result.log));
    if (active(result.status)) {
      const stopping = result.status === 'stopping' && run.status !== 'stopping';
      if (!stopping && receipts.length === run.evidence.length) return run;
      return update(owner,run.id,record => {
        if (!active(record.status)) return;
        if (stopping) record.status = 'stopping';
        record.evidence = mergeReceipts(record.evidence,receipts);
      });
    }
    const evidence = [{kind:'process',id:process.id,exit_code:result.exit_code ?? null},...receipts];
    const completion = await assessCompletion(owner,run,result.status,evidence);
    return update(owner,run.id,record => {
      if (!active(record.status)) return;
      Object.assign(record,{...completion,process_id:process.id,ended_at:result.ended_at || now(),
        log:result.log,log_truncated:!!result.log_truncated});
    });
  }

  function reconcile(run) {
    if (!active(run.status) || launching.has(run.id)) return Promise.resolve(run);
    if (settling.has(run.id)) return settling.get(run.id);
    const work = (async () => {
      const owner = ownerOf(run);
      if (run.definition.executor.kind === 'command') {
        const process = (await processes.list(run.scope)).find(item => item.id === run.id && item.project_id === run.project_id && item.workspace === run.workspace);
        if (process) return settleCommand(run,process);
      }
      if (agents?.isLive(run.id)) return run;
      return update(owner,run.id,record => {
        if (active(record.status)) Object.assign(record,{status:'interrupted',ended_at:now(),message:'未找到活动执行，请先核对已有外部结果。'});
      });
    })().finally(() => settling.delete(run.id));
    settling.set(run.id,work);
    return work;
  }

  async function list(owner,{definition_id,status}={}) {
    const {runs} = await store.read();
    const project = runs.filter(run => run.scope === owner.scope && run.project_id === owner.id);
    const refreshed = await Promise.all(project.map(reconcile));
    return refreshed.filter(run => (!definition_id || run.definition.id === definition_id) && (!status || run.status === status))
      .reverse().map(({log,scope,artifact_before,...run}) => ({...run,results:publicationResults(run.evidence)}));
  }

  async function sourceFor(owner,definition) {
    const state = await git.publicationSource(owner.path).catch(error => {
      if (/not a git repository/i.test(error.stderr || error.message)) return null;
      throw error;
    });
    if (definition.source === 'clean-head' && (!state?.head || state.dirty || state.state.length)) throw Error('此方式要求已检出的干净 Git 提交。');
    return state && {commit:state.head,branch:state.branch,dirty:state.dirty,revision:state.revision};
  }

  async function start(owner,input,origin,{verifyTurn=async()=>{},background=false}={}) {
    const previous = input.retry_of ? await reconcile(await lookup(owner,input.retry_of)) : null;
    if (previous && (previous.workspace !== owner.path || active(previous.status))) throw Error('运行仍在继续或工作区已更换。');
    const files = await readReleaseDefinition(owner.path,previous?.definition.id ?? input.id);
    if (files.revision !== input.revision) throw Error('发布方式已更新，请重新读取后准备运行。');
    const {definition} = files;
    if (definition.archived) throw Error('此发布方式已归档。');
    const params = releaseInputValues(definition,input.inputs);
    const {executor,completion} = definition;
    if (executor.kind === 'agent' && !agents) throw Error('当前环境未配置发布 Agent。');
    const source = await sourceFor(owner,definition);
    if (previous?.status === 'awaiting_evidence' && ['external','git-ref'].includes(previous.definition.completion.kind) &&
      input.external_checked !== true) throw Error('请先核对上次外部发布结果，再明确确认重试。');
    const summary = [owner.name,owner.path,definition.name,definition.target || '项目工作区',
      [source?.branch,source?.commit,source?.dirty ? '含未提交改动' : ''].filter(Boolean).join(' · '),
      executor.kind === 'command' ? '命令行' : 'Agent',executor.command || executor.prompt,
      completion.kind === 'git-ref' && `${completion.remote} ${completion.ref}`,executor.skill && `Skill: ${executor.skill}`,
      ...Object.entries(params).map(([key,value]) => `${key} = ${value}`)].filter(Boolean).join('\n');
    const detail = [publicationCompletionLabel(definition),completion.description].filter(Boolean).join('\n');
    if (!await confirm({title:'运行项目发布方式',message:summary,detail})) return {cancelled:true};
    await verifyTurn();
    await verifyOwner(owner);
    const record = {id:randomUUID(),scope:owner.scope,project_id:owner.id,workspace:owner.path,
      definition,definition_path:files.path,definition_revision:files.revision,source,params,origin,
      request_id:typeof input.request_id === 'string' ? input.request_id.slice(0,128) : undefined,
      retry_of:previous?.id || null,status:'starting',created_at:now(),evidence:[]};
    launching.add(record.id);
    try {
      await store.update(state => {
        if (state.runs.some(r => r.scope === record.scope && r.project_id === record.project_id &&
          r.workspace === record.workspace && r.definition.id === definition.id && active(r.status))) throw Error('此发布方式已有正在执行的记录。');
        state.runs.push(record);
      });
    } catch (error) {
      launching.delete(record.id);
      throw error;
    }
    onChange(owner);
    const execution = launch(owner,record,verifyTurn);
    if (!background) return execution;
    // The confirmed run is already durable. Launch publishes its own state changes.
    void execution.catch(()=>{});
    return record;
  }

  async function launch(owner,record,verifyTurn) {
    const launchRecord = {...record};
    const {definition,source,params} = record;
    const {executor,completion} = definition;
    try {
      const cwd = executor.kind === 'command' ? await workspacePath(owner.path,executor.cwd) : owner.path;
      const env = executor.kind === 'command' ? await runtimeEnv() : {};
      if (!(await stat(cwd)).isDirectory()) throw Error('运行目录不可用。');
      if (completion.kind === 'artifact') {
        launchRecord.artifact_before = await localArtifact(owner,completion.path);
        await update(owner,record.id,run=>{run.artifact_before=launchRecord.artifact_before;});
      }
      const [after,currentSource] = await Promise.all([
        readReleaseDefinition(owner.path,definition.id), sourceFor(owner,definition)
      ]);
      if (after.revision !== record.definition_revision || currentSource?.revision !== source?.revision) {
        throw Error('确认期间发布定义或代码来源已变化，请重新准备。');
      }
      await verifyTurn();
      await verifyOwner(owner);
      if (executor.kind === 'agent') {
        const session = await agents.start(owner,launchRecord,{
          running:sessionId=>update(owner,record.id,run=>{
            run.session_id ||= sessionId;
            if (run.status==='starting') run.status='running';
          }),
          receipt:async value => {
            const receipt = releaseReceipt(value);
            await update(owner,record.id,run => {
              if (!active(run.status)) throw Error('此发布执行已结束。');
              if (run.evidence.length >= 100) throw Error('该运行的外部凭证已达到上限。');
              if (!run.evidence.some(item=>sameReceipt(item,receipt))) run.evidence.push(receipt);
            });
            return receipt;
          },
          settled:async ({session,cancelled}) => {
            const settled = await lookup(owner,record.id);
            const status = cancelled || session?.status === 'interrupted' ? (settled.status === 'stopping' ? 'stopped' : 'interrupted')
              : session?.status === 'completed' ? 'completed' : 'failed';
            const evidence = [{kind:'agent_turn',id:session?.id || '',status:session?.status || 'failed'},...settled.evidence];
            const result = await assessCompletion(owner,launchRecord,status,evidence,session?.error || '');
            await update(owner,record.id,run => Object.assign(run,{...result,ended_at:now(),session_id:session?.id || run.session_id}));
          }
        });
        return update(owner,record.id,run => {
          run.session_id = session.id;
        });
      }
      const variables = Object.fromEntries(Object.entries(params).map(([key,value]) => [`ARCORBIT_RELEASE_INPUT_${key}`,value]));
      const process = await processes.start(owner,{id:record.id,kind:'task',title:definition.name,command:executor.command,cwd,source,
        env:{...env,...variables}});
      if (!active(process.status)) return await settleCommand(launchRecord,process);
      return await update(owner,record.id,run => {run.status=process.status;run.process_id=process.id;});
    } catch (error) {
      return await update(owner,record.id,run => Object.assign(run,{status:'failed',message:error.message,ended_at:now()}));
    } finally {
      launching.delete(record.id);
    }
  }

  processes.onEvent(event => {
    if (event.type !== 'execution' || active(event.record.status)) return;
    const owner = {scope:event.scope,id:event.project_id};
    void lookup(owner,event.id).then(reconcile).catch(() => {});
  });

  async function read(owner,id) {
    const run = await reconcile(await lookup(owner,id));
    const results = await Promise.all(publicationResults(run.evidence).map(async result => {
      const {location,...state} = await inspectPublicationResult(owner,run,result);
      return state;
    }));
    if (!active(run.status) || !run.process_id) return {...run,results};
    const process = await processes.read(ownerOf(run),run.process_id);
    return {...run,results,log:process.log,log_truncated:process.log_truncated};
  }

  async function result(owner,id,key) {
    const run = await reconcile(await lookup(owner,id));
    const published = publicationResults(run.evidence).find(item=>item.key===key);
    if (!published) throw Error('此结果不属于所选发布运行。');
    return inspectPublicationResult(owner,run,published);
  }

  async function stop(owner,id) {
    const run = await reconcile(await lookup(owner,id));
    if (!active(run.status) || run.status === 'stopping') return run;
    if (run.definition.executor.kind === 'command' && run.process_id) {
      const process = await processes.control(ownerOf(run),run.process_id,'stop');
      return settleCommand(run,process);
    }
    if (!run.session_id) throw Error('发布正在准备，请稍后停止。');
    await verifyOwner(ownerOf(run));
    await update(ownerOf(run),id,record => { if (active(record.status)) record.status = 'stopping'; });
    try {
      await agents.action(ownerOf(run),run,{action:'stop'});
    } catch (error) {
      await update(ownerOf(run),id,record => { if (record.status === 'stopping') record.status = run.status; });
      throw error;
    }
    return lookup(owner,id);
  }
  return {list,start,read,result,stop};
}
