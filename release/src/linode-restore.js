export function createLinodeRestore({ apiRequest, markQuiet, QUIET_LONG_TTL, addAudit }){
async function restoreLinodeBackup(userId,provider,id,backupId,env,expectedName=null){
  const reject=message=>({error:true,message});
  const valid=v=>/^[1-9]\d*$/.test(String(v))&&Number.isSafeInteger(Number(v));
  if(provider.type!=='linode'||!valid(id)||!valid(backupId))return reject('هدف بازیابی معتبر نیست.');
  const path='/linode/instances/'+id;
  const backups=await apiRequest(provider,path+'/backups','GET',null,env);
  if(backups.error)return backups;
  const items=[...(Array.isArray(backups.automatic)?backups.automatic:[]),backups.snapshot?.current];
  const found=items.find(item=>item&&String(item.id)===String(backupId));
  if(!found||!['successful','completed','finished'].includes(found.status))return reject('این نسخه موجود یا آمادهٔ بازیابی نیست.');
  const current=await apiRequest(provider,path,'GET',null,env);
  if(current.error)return current;
  if(String(current.id)!==String(id)||current.status!=='offline'||(expectedName!=null&&current.label!==expectedName))
    return reject('شناسه، نام و خاموش بودن سرور را دوباره بررسی کنید.');
  await markQuiet(userId,provider,id,env,QUIET_LONG_TTL);
  const result=await apiRequest(provider,path+'/backups/'+backupId+'/restore','POST',{linode_id:Number(id),overwrite:true},env);
  if(result.error)return result;
  await addAudit(userId,env,{a:'restore',id,p:'linode',to:String(backupId)});
  return {ok:true,message:'درخواست بازیابی پذیرفته شد. پیش از روشن کردن، پایان بازیابی را در حساب بررسی کنید.'};
}

return { restoreLinodeBackup };
}
