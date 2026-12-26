export function createTelegramAwsMenu({ AWS_REGIONS, chunk2, awsFamilyFromType, AWS_FAMILIES, escapeHtml, stCount, awsPriceCaption, awsPriceText, expandBatchNames }){
function awsRegionButtons(en=false) {
  const flat = AWS_REGIONS.map(r => ({ text: en && /[\u0600-\u06ff]/.test(r.n) ? r.s : r.n, callback_data: `aws_newdc|${r.s}` }));
  const kb = chunk2(flat);
  kb.push([{ text: en?"❌ Cancel":"❌ انصراف", callback_data: "manage_dcs" }]);
  return kb;
}

function buildAwsConfirmText(cat, st, net, netErr, en=false) {
  const size = cat.sizes[st.s];
  const img = cat.images[st.i];
  const fam = awsFamilyFromType(size.s);
  const info = AWS_FAMILIES[fam] || { icon: '💾', n: fam };
  if(en){
    const count=stCount(st), region=cat.regions[st.r];
    const lines=['✅ <b>Confirm AWS EC2 creation</b>','Name tag: <code>'+escapeHtml(st.name)+'</code>'];
    if(count>1)lines.push('Count: '+count+' · '+expandBatchNames('aws',st.name,count).map(escapeHtml).join(', '));
    lines.push('Region: '+escapeHtml(region.n)+' · '+escapeHtml(region.s),
      'Instance type: '+escapeHtml(size.s)+' · '+escapeHtml(size.n),'AMI: '+escapeHtml(img.n)+' · '+escapeHtml(img.s),
      'Key pair: '+(net?.keyName?escapeHtml(net.keyName):'automatic selection at creation'));
    if(net?.subnetId)lines.push('Subnet: '+escapeHtml(net.subnetId),'Security groups: '+net.sgIds.map(escapeHtml).join(', '));
    if(net?.keyCount===0)lines.push('⚠️ No key pair in this region. SSH needs a key. Create an EC2 key pair or set AWS_KEY_NAME first.');
    if(netErr)lines.push('⚠️ Network details could not be verified. Check them before proceeding.');
    if(size.p!=null)lines.push((size.approx===false?'Monthly cost: ':'Estimated monthly cost: ')+awsPriceText(size.p,size.approx)+
      (count>1?' × '+count+' = '+awsPriceText(Number((size.p*count).toFixed(2)),size.approx):''));
    return lines.join('\n');
  }
  let netLines;
  if (net && net.subnetId) {
    const keyLine = net.keyName ? `🔑 Key Pair: <code>${escapeHtml(net.keyName)}</code>` : `🔑 Key Pair: خودکار هنگام ساخت`;
    netLines = `${keyLine}
🌐 Subnet: <code>${escapeHtml(net.subnetId)}</code>
🛡 SG: ${net.sgIds.map(g => `<code>${escapeHtml(g)}</code>`).join(' ')}`;
    if (net.keyCount === 0) netLines += `
⚠️ هیچ Key Pair در این ریجن پیدا نشد! بدون کلید، SSH ناممکن است.
اول در کنسول EC2 یک Key Pair بسازید (یا AWS_KEY_NAME ست کنید) بعد دوباره تلاش کنید.`;
  } else {
    netLines = `🔑 ورود: Key Pair (بدون رمز — خودکار هنگام ساخت)`;
  }
  const cnt = stCount(st);
  const priceLine = size.p != null ? `\n💰 ${awsPriceCaption(size.approx)}: ${awsPriceText(size.p, size.approx)}${cnt > 1 ? ` × ${cnt} = ${awsPriceText(Number((size.p * cnt).toFixed(2)), size.approx)}` : ''}` : '';
  const countLine = cnt > 1 ? `\n🔢 تعداد: <b>${cnt}</b> (نام‌ها: ${expandBatchNames('aws', st.name, cnt).map(n => `<code>${escapeHtml(n)}</code>`).join('، ')})` : '';
  return `✅ <b>تایید نهایی (AWS EC2)</b>\n\n📝 نام (تگ Name): <code>${escapeHtml(st.name)}</code>${countLine}\n📍 ریجن: ${escapeHtml(cat.regions[st.r].n)} (<code>${escapeHtml(cat.regions[st.r].s)}</code>)\n🧩 نوع: ${info.icon} <b>${escapeHtml(info.n)}</b>\n💾 تایپ: <code>${escapeHtml(size.s)}</code> — ${escapeHtml(size.n)}\n💿 AMI: ${escapeHtml(img.n)}\n🔖 AMI ID: <code>${escapeHtml(img.s)}</code>\n${netLines}${priceLine}\n\n`;
}

return { buildAwsConfirmText, awsRegionButtons };
}
