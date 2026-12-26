export function createTimedActions({ getAdminIds, getServerMetadata, getProviders, hasTime, actionTargetAllowed, providerScope, controlCall, dispatchPanelAction, noteError }){
async function runTimedActions(env){
  if(env.TIMED_POWER_ACTIONS!=='1')return;
  for(const userId of new Set(getAdminIds(env))){
    const due=(await getServerMetadata(userId,env)).filter(x=>x.plan?.execute&&x.plan.at<=Date.now()).slice(0,4);
    if(!due.length)continue;
    const accounts=await getProviders(userId,env);
    for(const item of due){
      if(!hasTime(env,15000))return;
      const {account,serverId,revision}=item;
      const p=accounts.find(x=>x.id===account&&!x.tokenError&&['do','linode'].includes(x.type));
      const scope=p&&actionTargetAllowed(p.type,item.plan.verb,serverId)?await providerScope(p,env):null;
      const command=data=>controlCall(env,userId,'auth',{op:'server-meta',account,serverId,...data});
      const lease=await command({action:'take-timer',scope,revision});
      if(!lease.ok)continue;
      let state='unknown';
      try{
        const response=await dispatchPanelAction(userId,{providerId:account,serverId,action:lease.verb},lease.id,{...env},scope);
        const result=await response.json();
        state=result.operationState==='accepted'?'accepted':result.unknown||result.operationState==='unknown'?'unknown':
          result.operationState==='failed'?'failed':'blocked';
      }catch(error){await noteError(userId,'schedule:dispatch',error,env);}
      const saved=await command({action:'finish-timer',id:lease.id,state});
      if(!saved.ok)throw Error('Scheduled status unavailable');
    }
  }
}

return { runTimedActions };
}
