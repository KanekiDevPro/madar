export const operatorStatuses={
  unknown:'وضعیت دسترسی قابل‌تأیید نیست',
  legacy:'درخواست قدیمی است و باید دوباره ثبت شود',
  'access-changed':'دسترسی اپراتور لغو یا تغییر کرده',
  'account-removed':'حساب از فهرست حذف شده',
  'account-changed':'هویت حساب تغییر کرده',
  pending:'در انتظار بررسی'
};

export async function operatorReviewRows(items,providers,mapLimit,readScope,matchesScope){
  const scopes=new Map();
  return mapLimit(items,3,async item=>{
    let status=['legacy','access-changed'].includes(item.reviewState)?item.reviewState:'unknown';
    if(item.reviewState==='pending'&&providers){
      const provider=providers.find(row=>row.id===item.providerId);
      if(!provider)status='account-removed';
      else if(!provider.tokenError&&!provider.awsCredError&&!provider.awsInvalid){
        if(!scopes.has(provider.id))scopes.set(provider.id,readScope(provider).catch(()=>null));
        const scope=await scopes.get(provider.id);
        if(scope&&scope!=='aws-unverified')status=await matchesScope(scope,item.scope)?'pending':'account-changed';
      }
    }
    const {id,providerId,serverId,verb,requestedBy,createdAt}=item;
    return {id,providerId,serverId,verb,requestedBy,createdAt,status,statusLabel:operatorStatuses[status]};
  });
}
