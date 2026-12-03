import {createSceneStore} from '../workbench/scene-store.mjs';
import {applyDecisionCommand, decisionIdentity, decisionInbox, emptyDecisionState} from './decision-record.mjs';

// One owner in the Desktop main process; all mutations use its serialized atomic store.
export function createDecisionStore({dataDir, now, storage = createSceneStore({dataDir, now})}) {
  return {
    async list(scope, projectId, taskId) {
      const db = await storage.read(scope);
      return structuredClone((db.decisions || emptyDecisionState()).records.filter(r =>
        r.binding.account_scope === scope && r.binding.project_id === String(projectId) && r.binding.task_id === String(taskId)));
    },
    async listPending(scope) {
      const db = await storage.read(scope);
      return (db.decisions || emptyDecisionState()).records.filter(record =>
        record.binding.account_scope === scope && record.review_status === 'pending');
    },
    async inbox(binding) {
      const identity = decisionIdentity(binding);
      const db = await storage.read(identity.account_scope);
      return decisionInbox(db.decisions || emptyDecisionState(), identity);
    },
    async command(binding, command, actor) {
      const identity = decisionIdentity(binding);
      return storage.mutate(identity.account_scope, db => {
        const outcome = applyDecisionCommand(db.decisions || emptyDecisionState(), identity, command, {actor, ...(now ? {now:now()} : {})});
        db.decisions = outcome.state;
        return outcome.result;
      });
    }
  };
}
