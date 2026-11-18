import path from 'node:path';
import { readFile, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { loadRuntimeCapabilities, resolveCapabilityEntrypoint, agentSkillInvocationForPhase } from '../capability-registry.mjs';
const configURL = new URL('../../config/auto-capabilities.json', import.meta.url);
export async function autoCapabilityCatalog() {
  const config = JSON.parse(await readFile(configURL, 'utf8'));
  if (config.schema_version !== 'arcorbit-auto-capabilities/v1' || !Array.isArray(config.capabilities)
    || new Set(config.capabilities.map(x => x.id)).size !== config.capabilities.length
    || !config.capabilities.some(x => x.id === config.default)) throw Error('Invalid Auto capability catalog.');
  return config;
}
export async function resolveAutoCapability({ projectRoot, id, binding, expectedFingerprint } = {}) {
  const catalog = await autoCapabilityCatalog();
  const config = catalog.capabilities.find(x => x.id === (id || catalog.default));
  if (!config) throw Error('Configured Auto capability is unavailable.');
  if (!Array.isArray(config.required_skills) || ['start','continue','recover'].some(key => typeof config.prompts?.[key] !== 'string' || !config.prompts[key].trim())) throw Error('Auto capability instructions or dependencies are invalid.');
  if (binding && config.required_skills.some(name => !binding.skills.some(x => x.name === name))) throw Error('Auto capability required skills are unavailable.');
  const capabilities = await loadRuntimeCapabilities({ projectRoot, capabilityPolicy: {
    controller_capability_ids: [config.agent_capability], runtime_capability_ids: [config.state_capability]
  } });
  const agent = capabilities.find(x => x.id === config.agent_capability);
  const state = capabilities.find(x => x.id === config.state_capability);
  if (config.decision_collaboration && config.decision_collaboration.protocol !== 'arcorbit-decision/v1') throw Error('Unsupported decision collaboration protocol.');
  const script = await realpath(resolveCapabilityEntrypoint(state, config.state_entrypoint));
  if (!script.startsWith(await realpath(state.capability_root) + path.sep)) throw Error('Auto script escapes capability.');
  const commandScript = config.command_entrypoint ? await realpath(resolveCapabilityEntrypoint(state, config.command_entrypoint)) : '';
  if (commandScript && !commandScript.startsWith(await realpath(state.capability_root) + path.sep)) throw Error('Auto command script escapes capability.');
  const fingerprint = createHash('sha256').update(JSON.stringify([config, agent, state, await readFile(script, 'utf8'), binding?.fingerprint || '',
    ...(commandScript ? [await readFile(commandScript, 'utf8')] : [])])).digest('hex');
  if (expectedFingerprint && expectedFingerprint !== fingerprint) throw Error('Auto capability changed; explicit recovery is required.');
  const instructions = await realpath(path.resolve(agent.capability_root, agent.auto_host_reference || 'SKILL.md'));
  if (!instructions.startsWith(await realpath(agent.capability_root) + path.sep)) throw Error('Auto instructions escape capability.');
  const provider = await import(pathToFileURL(script).href);
  if (['prepareAuto', 'readAuto'].some(key => typeof provider[key] !== 'function')) throw Error('Auto provider does not implement its contract.');
  return { ...config, script, commandScript, instructions, fingerprint, provider, trigger: agentSkillInvocationForPhase([agent], 'agent_loop').skill_trigger };
}

// A new user resume authorizes loading the current installed capability for this
// execution only. Automatic continuations retain strict fingerprint matching.
export async function resolveAutoForExecution({ projectRoot, options }) {
  const context = options.runtimeContext || {}, previous = context.auto_binding;
  const recovery = context.auto_recovery;
  if (recovery && (!context.execution_id || recovery.execution_id !== context.execution_id
    || (previous?.execution_id && previous.execution_id !== context.execution_id)
    || recovery.from_fingerprint !== (previous?.fingerprint || '') || !recovery.requested_at)) {
    throw Error('Auto recovery authorization does not match this execution.');
  }
  const capability = await resolveAutoCapability({ projectRoot,
    id: previous?.id || context.auto_capability || options.sceneSkillBinding?.autoCapability,
    binding: options.sceneSkillBinding, expectedFingerprint: recovery && !context.decision_feedback_resume ? undefined : previous?.fingerprint });
  if (recovery && previous?.fingerprint !== capability.fingerprint) {
    const events = [{ type: 'runtime.auto.rebound', execution_id: context.execution_id,
      capability_id: capability.id, previous_fingerprint: previous?.fingerprint || '',
      fingerprint: capability.fingerprint, requested_at: recovery.requested_at }];
    if (previous) events.push({ type: 'runtime.auto.binding', binding: { ...previous, fingerprint: capability.fingerprint } });
    for (const event of events) {
      options.onEvent?.(event);
      if (options.streamEvents) console.error(JSON.stringify({ event }));
    }
  }
  return capability;
}
