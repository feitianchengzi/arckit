export const publicationTool = {
  name:'arcorbit_release',
  description:'Manage project-defined release methods and runs in the current workspace. List reads .arcorbit/releases/. Save only if the user asks to save or update a method. Use the latest revision for edits and runs. Launch only when asked to release now. A run receipt is not proof of delivery.',
  inputSchema:{
    type:'object',additionalProperties:false,required:['action'],
    properties:{
      action:{type:'string',enum:['list','save','start','history','read']},
      id:{type:'string'},
      revision:{type:['string','null']},
      definition:{type:'object',description:'Version 1: {version:1,id,name,purpose,target?,inputs?:[{key,label?,required?,default?}],source?:workspace|clean-head,executor:{kind:command,command,cwd?}|{kind:agent,prompt,skill?},completion:{kind:execution|artifact|git-ref|external,description?,path?,remote?,ref?}}. Shell reads inputs from ARCORBIT_RELEASE_INPUT_<KEY> environment variables.'},
      inputs:{type:'object',additionalProperties:{type:'string'}},
      retry_of:{type:'string'},
      external_checked:{type:'boolean',description:'Confirm the user has checked the preceding external result before an explicit retry.'},
      definition_id:{type:'string'},
      status:{type:'string'}
    }
  }
};
