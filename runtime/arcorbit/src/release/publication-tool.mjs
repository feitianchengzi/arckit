export const publicationTool = {
  name:'arcorbit_release',
  description:'Manage release methods and runs in the bound project. Use list, save and archive as needed for authorized project maintenance, and summarize the changes. When required, save and archive request approval in this conversation. A cancelled request does not save changes. Use the latest revision for edits and runs. Launch only when the user separately asks to release now. A run receipt records execution, with delivery evidence reported separately.',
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
