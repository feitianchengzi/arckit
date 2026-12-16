export function publicationCompletionLabel(definition) {
  const {completion,executor} = definition;
  switch (completion.kind) {
    case 'execution': return executor.kind === 'command' ? '按命令退出状态记录' : '按 Agent 执行状态记录';
    case 'artifact': return `执行后检查产物 ${completion.path}`;
    case 'git-ref': return `执行后核对 ${completion.remote} · ${completion.ref}`;
    case 'external': return '执行后等待外部交付核验';
    default: return '';
  }
}
