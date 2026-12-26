// Known constraints shared by the UI and adapters. Provider preflight remains mandatory.
const basic=Object.freeze(['shutdown','poweron','reboot','resize','rename','snapshot','snaps','destroy']);
const extended=Object.freeze([...basic,'rebuild','password_reset','enable_backups','disable_backups']);
const rules=Object.freeze({
  do:Object.freeze({
    traffic:'egress-estimate',restore:'image',rate:'inventory',
    actions:extended,webCreate:true,requiresStoppedResize:true,requiresStoppedSnapshot:true,requiresStoppedPasswordReset:false,acceptsRootPassword:false}),
  linode:Object.freeze({
    traffic:'transfer',restore:'backup',rate:'regional',
    actions:Object.freeze([...extended,'restore']),webCreate:true,requiresStoppedResize:false,requiresStoppedSnapshot:false,requiresStoppedPasswordReset:true,acceptsRootPassword:true}),
  aws:Object.freeze({
    traffic:null,restore:'volume',rate:'estimate',
    actions:basic,webCreate:false,requiresStoppedResize:true,requiresStoppedSnapshot:false,requiresStoppedPasswordReset:false,acceptsRootPassword:false})
});
export function capabilities(type){
  return typeof type==='string'&&Object.hasOwn(rules,type)?rules[type]:null;
}
export function supportsAction(type,action){
  return capabilities(type)?.actions.includes(action)===true;
}
export function requireStopped(type,action){
  const rules=capabilities(type);
  if(!rules)return false;
  return (action==='restore'&&type==='linode')||(action==='resize'&&rules.requiresStoppedResize)||(action==='snapshot'&&rules.requiresStoppedSnapshot)||
    (action==='password_reset'&&rules.requiresStoppedPasswordReset);
}
