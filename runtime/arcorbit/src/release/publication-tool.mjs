export const publicationTool = {
  name:'arcorbit_release',
  description:'Manage release methods and runs in the bound project. When organizing a method, inspect and reuse existing project scripts or documented commands. Use the command executor for a known command and the agent executor when the workflow needs instructions or judgment. Set completion.kind to execution when only execution is needed or stable delivery evidence is unknown. Zero results and zero receipts are valid. Do not change an existing script just to emit a receipt. Configure artifact or Git verification when the project provides a known path or ref and the user needs that check. Use external when completion depends on checking delivery outside ArcOrbit. External references and preview links can be reported when available. Summarize the saved executor, completion condition, and any expected result that can be opened. Use the latest revision for edits and runs. When required, save and archive request approval in this conversation. A cancelled request does not save changes. Launch only when the user separately asks to release now.',
  inputSchema:{
    type:'object',additionalProperties:false,required:['action'],
    properties:{
      action:{type:'string',enum:['list','save','archive','start','history','read']},
      id:{type:'string'},
      revision:{type:['string','null']},
      definition:{type:'object',description:'Version 1: {version:1,id,name,purpose,target?,archived?,inputs?:[{key,label?,required?,default?}],source?:workspace|clean-head,executor:{kind:command,command,cwd?}|{kind:agent,prompt,skill?},completion:{kind:execution|artifact|git-ref|external,description?,path?,remote?,ref?}}. Shell reads inputs from ARCORBIT_RELEASE_INPUT_<KEY> environment variables. Archive takes id and revision, while a save with archived:false restores an archived definition.'},
      inputs:{type:'object',additionalProperties:{type:'string'}},
      retry_of:{type:'string'},
      external_checked:{type:'boolean',description:'Confirm the user has checked the preceding external result before an explicit retry.'},
      definition_id:{type:'string'},
      status:{type:'string'}
    }
  }
};
