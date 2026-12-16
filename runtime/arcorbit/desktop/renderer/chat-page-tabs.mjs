// UI pages are independent from conversations; evicting a preview never deletes a chat.
export function createChatPageTabs({coordinator,getTitle,changed}) {
  const pages=[];let active='',project='',switching=false,lastSession='';
  const capture=()=>{const p=pages.find(p=>p.id===active),state=coordinator.getState();if(p&&p.project===state.owner?.project_id){p.draft=state.draft;p.context=structuredClone(state.native_context);p.configuration={...state.configuration};}};
  function sync(){if(switching)return;const state=coordinator.getState(),owner=state.owner||{};if(!owner.project_id)return;
    if(project!==owner.project_id){project=owner.project_id;active='';lastSession='';}
    let p=pages.find(p=>p.project===project&&p.session===owner.session_id&&owner.session_id);
    if(!p&&active&&owner.session_id&&!lastSession){p=pages.find(p=>p.id===active);if(p){p.session=owner.session_id;p.title=getTitle()||p.title;}}
    if(!p&&active&&!owner.session_id&&!lastSession)p=pages.find(p=>p.id===active);
    if(!p){pages.filter(p=>p.project===project&&!p.retained).forEach(p=>p.open=false);p={id:crypto.randomUUID(),project,session:owner.session_id,title:getTitle()||'新对话',open:true};pages.push(p);}
    if(active!==p.id){pages.filter(q=>q.project===project&&q!==p&&!q.retained).forEach(q=>q.open=false);p.open=true;active=p.id;}
    p.title=getTitle()||'新对话';lastSession=owner.session_id;capture();
  }
  async function select(id){const p=pages.find(p=>p.id===id);if(!p)return;capture();switching=true;try{if(p.session)await coordinator.selectSession(p.session);else{await coordinator.newDraft(p.project,p.configuration);coordinator.setDraft(p.draft||'');coordinator.setNativeContext(p.context||{capability:null,refs:[]});await coordinator.flushDraft();}pages.filter(q=>q.project===p.project&&q!==p&&!q.retained).forEach(q=>q.open=false);p.open=true;active=p.id;project=p.project;lastSession=p.session||'';}finally{switching=false;changed();}}
  async function newPage(projectId, configuration) {
    capture(); switching=true;
    try {await coordinator.flushDraft();await coordinator.newDraft(projectId,configuration);active='';lastSession='';}
    finally {switching=false;sync();changed();}
  }
  async function close(id) {
    const p=pages.find(p=>p.id===id);if(!p)return;
    capture();
    if(active===id){const next=pages.filter(q=>q.project===project&&q.open&&q!==p).at(-1);if(next)await select(next.id);else await newPage(project,coordinator.getState().configuration);}
    p.open=false;changed();
  }
  function beforeNew(){capture();active='';lastSession='';}
  return {sync,capture,beforeNew,select,newPage,close,current:()=>active,list:()=>pages.filter(p=>p.project===project&&p.open),async retain(id){const p=pages.find(p=>p.id===id);if(!p)return;p.retained=!p.retained;if(!p.retained){await select(id);}else changed();},reset(){pages.length=0;active='';project='';lastSession='';}};
}
