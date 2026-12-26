import {knownEnglishMessage} from './operation-messages.js';
import {botEnglish} from './bot-i18n.js';
export function createTelegramAwsActions({controlCall, panelSnapshots, IPV4_RE, addAudit, awsDescribeInstance, awsPollState, cbInfo, cbTag, delay, ec2Query, editTelegramMessage, escapeHtml, executeDirectAction, getCatalog, hasTime, isValidAwsInstanceId, markQuiet, parseVolumeId, resolveSize, showAwsList, withAwsRotateKb}){
async function executeAwsAction(userId, chatId, messageId, provider, action, id, param, env) {
  const en = botEnglish(env);
  if (!isValidAwsInstanceId(id)) return editTelegramMessage(chatId, messageId, (en ? "❌ Invalid AWS instance ID." : "❌ شناسه نمونه AWS نامعتبر است."), env, [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: "main_menu" }]]);
  const backKb = [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: await cbInfo(userId, provider.id, id, env) }]];
  const refreshKb = [[{ text: (en ? "🔄 Refresh" : "🔄 به‌روزرسانی"), callback_data: await cbInfo(userId, provider.id, id, env) }], [{ text: (en ? "📋 List" : "📋 لیست"), callback_data: "list_droplets" }]];
  const edit = (t, kb) => editTelegramMessage(chatId, messageId, t, env, withAwsRotateKb(t, kb, provider));
  const markQ = (ttl) => markQuiet(userId, provider, id, env, ttl);
  const noteBg = (en ? "\n\nℹ️ Refresh in a moment to check the latest state." : "\n\nℹ️ چند لحظه بعد «🔄 به‌روزرسانی» بزنید تا وضعیت جدید را ببینید.");

  if(['resize','snapshot','enable_backups','disable_backups'].includes(action)){
    if(action==='resize'&&/^\d+$/.test(String(param))){const cat=await getCatalog(provider,env);const size=resolveSize(cat,param);if(!size)return edit((en ? "Invalid plan." : 'پلن نامعتبر است.'),backKb);param=size.s;}
    const result=await executeDirectAction(userId,provider,action,id,param,env);
    return edit(result.ok?(en ? "Request accepted. Refresh to verify completion." : 'درخواست پذیرفته شد؛ برای بررسی نتیجه، وضعیت را به‌روز کنید.'):escapeHtml(result.message||(en ? "Operation failed." : 'عملیات ناموفق بود.')),refreshKb);
  }
  // ----- terminate (حذف دائمی؛ با همان جریان تایید نام انجام می‌شود) -----
  if (action === 'destroy') {
    await markQ();
    await edit((en ? "⏳ Requesting termination…" : "⏳ در حال Terminate نمونه..."), []);
    const res = await ec2Query(provider, env, 'TerminateInstances', { 'InstanceId.1': id });
    if (res.error) return edit(`${en ? "❌ Error\n" : "❌ خطا:\n"}${res.message}`, backKb);
    await addAudit(userId, env, { a: 'destroy', id, p: 'aws' });
    await edit((en ? "✅ Termination requested. Refreshing the list…" : "✅ نمونه Terminate شد. در حال بروزرسانی لیست..."), []);
    if (hasTime(env, 6000)) await delay(1500);
    return showAwsList(chatId, messageId, provider, env, userId);
  }

  // ----- power -----
  if (action === 'reboot' || action === 'shutdown' || action === 'poweron') {
    const labels = { reboot: (en ? "Restart" : 'ری‌استارت'), shutdown: (en ? "Stop" : 'خاموش کردن'), poweron: (en ? "Start" : 'روشن کردن') };
    const api = { reboot: 'RebootInstances', shutdown: 'StopInstances', poweron: 'StartInstances' };
    await markQ();
    await edit(`${en ? "⏳ Running <b>" : "⏳ در حال اجرای <b>"}${labels[action]}</b>...`, []);
    const res = await ec2Query(provider, env, api[action], { 'InstanceId.1': id });
    if (res.error) return edit(`${en ? "❌ Error\n" : "❌ خطا:\n"}${res.message}`, backKb);
    await addAudit(userId, env, { a: action, id, p: 'aws' });
    // EC2 remains running throughout a reboot. That state cannot confirm completion.
    if (action === 'reboot') return edit((en ? "AWS accepted the restart request. Verify service availability before assuming completion." : 'درخواست ری‌استارت توسط AWS پذیرفته شد. برای اطمینان از پایان آن، دسترسی سرویس را بررسی کنید.'), refreshKb);
    const poll = await awsPollState(provider, env, id, action === 'poweron' ? 'running' : 'stopped', 18000);
    if (action === 'poweron' && poll.success) {
      // IP عمومی داینامیک بعد از Start عوض می‌شود؛ دوباره بخوان و نشان بده
      const d = await awsDescribeInstance(provider, env, id);
      const newIp = !d.error && d.instance.publicIp ? d.instance.publicIp : null;
      if (newIp && IPV4_RE.test(newIp)) return edit(`${en ? "✅ <b>" : "✅ دستور <b>"}${labels[action]}${en ? "</b> completed.\n🌐 New public IP · <code>" : "</b> با موفقیت تکمیل شد.\n🌐 IP عمومی جدید: <code>"}${escapeHtml(newIp)}</code>`, refreshKb);
    }
    return edit(poll.success ? `${en ? "✅ <b>" : "✅ دستور <b>"}${labels[action]}${en ? "</b> completed." : "</b> با موفقیت تکمیل شد."}` : `${en ? "⏳ <b>" : "⏳ دستور <b>"}${labels[action]}${en ? "</b> submitted. Still in progress." : "</b> ارسال شد و در حال انجام است."}${noteBg}`, refreshKb);
  }

  // ----- موارد بدون معادل امن در EC2 -----
  if (action === 'rebuild') {
    return edit((en ? "ℹ️ EC2 has no in-place reinstall here. Nothing was changed. Create an AMI and launch a new instance." : "ℹ️ «نصب مجدد» درجا در EC2 وجود ندارد و چیزی اجرا نشد.\n\nراه امن: AMI بگیرید و نمونه‌ی جدید بسازید."), backKb);
  }
  if (action === 'password_reset') {
    return edit((en ? "ℹ️ AWS uses a key pair for sign-in. No root password reset was performed." : "ℹ️ در AWS ورود با Key Pair انجام می‌شود و «ریست رمز Root» وجود ندارد؛ چیزی اجرا نشد."), backKb);
  }
  if (action === 'enable_backups' || action === 'disable_backups') {
    return edit((en ? "ℹ️ No EC2 backup toggle is available here. Nothing was changed. Use an EBS snapshot or AMI." : "ℹ️ سرویس Backups متمرکز در EC2 وجود ندارد؛ چیزی اجرا نشد.\n\nبرای بکاپ از «📸 اسنپ‌شات» (EBS) یا AMI استفاده کنید."), backKb);
  }
  return edit((en ? "❌ Unknown operation." : "❌ عملیات نامشخص."), backKb);
}

async function executeAwsVolumeFromSnap(userId, chatId, messageId, provider, serverId, snap, env) {
  const en = botEnglish(env);
  const backKb = [[{ text: (en ? "🔙 Back" : "🔙 بازگشت"), callback_data: await cbTag(userId, 'snaps', provider.id, serverId, null, env) }]];
  const edit = (t, kb) => editTelegramMessage(chatId, messageId, t, env, kb);
  if (!/^snap-[0-9a-f]{8,17}$/.test(String(snap.id))) return edit((en ? "❌ Invalid snapshot ID." : "❌ شناسه اسنپ‌شات نامعتبر است."), backKb);
  const current = await panelSnapshots(provider,serverId,env);
  if (!current.ok || current.partial || !current.snapshots?.some(item=>item.id===snap.id && item.status==='available')) {
    return edit((en ? "No ready recovery point confirmed for this server." : "نسخهٔ آماده برای این سرور تأیید نشد. فهرست را تازه کنید. دیسکی ساخته نشد."),backKb);
  }
  const det = await awsDescribeInstance(provider, env, serverId);
  if (det.error || !det.instance || !det.instance.az) return edit(`${en ? "❌ Could not read the availability zone.\n" : "❌ خطا در دریافت AZ سرور:\n"}${(en && knownEnglishMessage(det?.message)) || (det && det.message) || (en ? "Server not found." : 'سرور یافت نشد.')}`, backKb);
  const az = det.instance.az;
  await edit((en ? "⏳ Creating volume…" : "⏳ در حال ساخت والیوم..."), []);
  const r = await ec2Query(provider, env, 'CreateVolume', {
    AvailabilityZone: az, SnapshotId: snap.id, VolumeType: 'gp3',
    'TagSpecification.1.ResourceType': 'volume',
    'TagSpecification.1.Tag.1.Key': 'Name',
    'TagSpecification.1.Tag.1.Value': ('restore-' + String(serverId)).slice(0, 64)
  });
  if (r.error) return edit(`${en ? "❌ Could not create the volume.\n" : "❌ خطا در ساخت والیوم:\n"}${(en && knownEnglishMessage(r.message)) || r.message}`, backKb);
  const volId = parseVolumeId(r.xml || '');
  if (!/^vol-[a-f0-9]{8,17}$/.test(volId || '')) {
    await controlCall(env,userId,provider.id,{op:'uncertain'});
    return edit((en ? "Volume creation unverified. Check your AWS volumes before retrying." : "نتیجهٔ ساخت دیسک مشخص نیست. پیش از تکرار، دیسک‌ها را در AWS بررسی کنید."),backKb);
  }
  await addAudit(userId, env, { a: 'snapshot', id: serverId, p: 'aws', to: 'vol ' + volId });
  await edit(`${en ? "✅ Recovery volume request accepted. Verify it is ready before attaching it.\n\n💽 Volume · <code>" : "✅ درخواست ساخت دیسک بازیابی پذیرفته شد. پیش از اتصال، آماده بودن آن را بررسی کنید.\n\n💽 والیوم: <code>"}${escapeHtml(volId)}</code>
📍 AZ: <code>${escapeHtml(az)}${en ? "</code>\n📸 Source snapshot · <b>" : "</code>\n📸 از اسنپ‌شات: <b>"}${escapeHtml(snap.name)}${en ? "</b>\n\nℹ️ Attach it in the AWS console in the same availability zone." : "</b>\n\nℹ️ اتصال به سرور را از کنسول AWS انجام دهید (والیوم و سرور هم‌AZ هستند)."}`, [[{ text: (en ? "🗂 Back to snapshots" : "🗂 بازگشت به اسنپ‌شات‌ها"), callback_data: await cbTag(userId, 'snaps', provider.id, serverId, null, env) }]]);
}

return {executeAwsAction,executeAwsVolumeFromSnap};
}
