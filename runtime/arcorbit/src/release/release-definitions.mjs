import { lstat, mkdir, readdir, writeFile, link, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join, posix, win32 } from 'node:path';
import { digest, readWorkspaceFile, saveWorkspaceFile, validRelative } from './workspace-files.mjs';
import { serial } from './repository-service.mjs';

export const RELEASE_DIRECTORY = '.arcorbit/releases';
const ID = /^[a-z0-9][a-z0-9-]{0,79}$/;
const PARAMETER = /^[A-Z][A-Z0-9_]{0,63}$/;
const SKILL = /^[\w][\w./:@-]{0,239}$/;

function object(value, field) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error(`${field} 必须是对象。`);
  return value;
}

function text(value, field, { optional = false, limit = 200 } = {}) {
  if (optional && value === undefined) return '';
  if (typeof value !== 'string' || (!optional && !value.trim()) || value.length > limit || value.includes('\0')) {
    throw Error(`${field} 需要有效文本。`);
  }
  return value;
}

function relativePath(value, field) {
  const path = text(value, field, { limit: 1024 });
  if (path.includes('\\') || win32.isAbsolute(path) || /^[a-z]:/i.test(path) || posix.normalize(path) !== path) {
    throw Error(`${field} 需要标准项目相对路径。`);
  }
  return validRelative(path);
}

export function normalizeReleaseDefinition(definition, fileId) {
  const { version, id, name, purpose, target, archived, inputs = [], source = 'workspace', executor, completion } = object(definition, '发布方式');
  if (version !== 1) throw Error('不支持此发布配置版本。');
  if (typeof id !== 'string' || !ID.test(id) || (fileId !== undefined && fileId !== id)) throw Error('发布方式 ID 必须匹配 JSON 文件名。');
  if (!['workspace', 'clean-head'].includes(source)) throw Error('无效的代码来源规则。');
  if (archived !== undefined && typeof archived !== 'boolean') throw Error('归档状态必须是布尔值。');
  if (!Array.isArray(inputs) || inputs.length > 40) throw Error('输入列表无效。');
  const names = new Set();
  const params = inputs.map(input => {
    const { key, label = input?.key, required = false, default: value } = object(input, '输入');
    if (typeof key !== 'string' || !PARAMETER.test(key) || names.has(key) || typeof required !== 'boolean') throw Error('无效或重复的发布输入名。');
    names.add(key);
    return {key, label:text(label, '输入标签'), required, ...(value === undefined ? {} : {default:text(value,'输入默认值',{optional:true,limit:4096})})};
  });
  const run = object(executor, '执行器');
  let execution;
  if (run.kind === 'command') {
    execution = {kind:'command', command:text(run.command,'命令',{limit:10000}), cwd:relativePath(run.cwd ?? '.', '运行目录')};
  } else if (run.kind === 'agent') {
    if (run.skill !== undefined && (typeof run.skill !== 'string' || !SKILL.test(run.skill) || run.skill.includes('..'))) throw Error('Skill 引用无效。');
    execution = {kind:'agent', prompt:text(run.prompt,'Agent 指令',{limit:16000}), ...(run.skill ? {skill:run.skill} : {})};
  } else {
    throw Error('执行器需要是 command 或 agent。');
  }
  const check = object(completion, '完成条件');
  if (!['execution', 'artifact', 'git-ref', 'external'].includes(check.kind)) throw Error('无效的发布完成条件。');
  const condition = {kind:check.kind, description:text(check.description,'完成条件说明',{optional:true})};
  if (check.kind === 'git-ref') {
    if (typeof check.remote !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(check.remote) ||
      typeof check.ref !== 'string' || !/^refs\/(heads|tags)\/[a-zA-Z0-9][a-zA-Z0-9._/-]{0,199}$/.test(check.ref)) throw Error('需要 Git 远端名称和完整的目标分支或标签引用。');
    condition.remote = check.remote;
    condition.ref = check.ref;
  }
  if (check.kind === 'artifact') condition.path = relativePath(check.path,'产物路径');
  return {version,id,name:text(name,'名称'),purpose:text(purpose,'用途'),target:text(target,'目标',{optional:true}),
    ...(archived === undefined ? {} : {archived}),inputs:params,source,executor:execution,completion:condition};
}

async function directory(root, create) {
  let path = root;
  for (const segment of RELEASE_DIRECTORY.split('/')) {
    path = join(path, segment);
    if (create) await mkdir(path).catch(error => { if (error.code !== 'EEXIST') throw error; });
    const info = await lstat(path);
    if (!info.isDirectory() || info.isSymbolicLink()) throw Error('发布配置目录必须是项目内的真实目录。');
  }
  return path;
}

async function readableFile(path) {
  if (!(await lstat(path)).isFile()) throw Error('发布配置需要是真实文件。');
}

export async function readReleaseDefinition(root, id) {
  if (typeof id !== 'string' || !ID.test(id)) throw Error('无效的发布方式 ID。');
  const dir = await directory(root, false);
  const path = `${RELEASE_DIRECTORY}/${id}.json`;
  await readableFile(join(dir,`${id}.json`));
  const file = await readWorkspaceFile(root, path);
  const definition = normalizeReleaseDefinition(JSON.parse(file.text),id);
  return {path,revision:file.revision,definition};
}

export async function listReleaseDefinitions(root) {
  let dir;
  try {
    dir = await directory(root, false);
  } catch (error) {
    return error.code === 'ENOENT' ? [] : [{path:RELEASE_DIRECTORY,error:error.message}];
  }
  const entries = (await readdir(dir)).filter(name => name.endsWith('.json')).sort();
  return Promise.all(entries.map(async name => {
    try {
      return await readReleaseDefinition(root, name.slice(0,-5));
    } catch (error) {
      return {path:`${RELEASE_DIRECTORY}/${name}`,error:error.message};
    }
  }));
}

export async function saveReleaseDefinition(root, value, revision) {
  const definition = normalizeReleaseDefinition(value);
  if (revision !== null && (typeof revision !== 'string' || !/^[a-f0-9]{64}$/.test(revision))) {
    throw Error('新建请用 revision: null，更新需要提供已读取的版本。');
  }
  const path = `${RELEASE_DIRECTORY}/${definition.id}.json`;
  const contents = JSON.stringify(definition,null,2)+'\n';
  return serial(root, async () => {
    const dir = await directory(root, revision === null);
    const target = join(dir,`${definition.id}.json`);
    if (revision !== null) {
      await readableFile(target);
      await saveWorkspaceFile(root,{path,text:contents,revision});
    } else {
      const temporary = join(dir,`.arcorbit-${randomUUID()}.tmp`);
      try {
        await writeFile(temporary,contents,{flag:'wx',mode:0o644});
        await link(temporary,target);
      } catch (error) {
        if (error.code === 'EEXIST') throw Error('发布方式已存在，请重新读取后更新。');
        throw error;
      } finally {
        await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; });
      }
    }
    return {path,revision:digest(contents),definition};
  });
}

export function releaseInputValues(definition, submitted = {}) {
  object(submitted, '运行参数');
  const entries = new Map(definition.inputs.map(parameter => [parameter.key,parameter]));
  if (Object.keys(submitted).some(key => !entries.has(key))) throw Error('存在发布方式未声明的参数。');
  return Object.fromEntries(definition.inputs.map(parameter => {
    const value = text(submitted[parameter.key] ?? parameter.default ?? '', parameter.label, {optional:true,limit:4096});
    if (parameter.required && !value.trim()) throw Error(`请输入 ${parameter.label}。`);
    return [parameter.key,value];
  }));
}
