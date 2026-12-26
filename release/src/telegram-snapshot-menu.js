import {botEnglish} from './bot-i18n.js';
// The cache can be refreshed between selection and confirmation.
export function snapshotRef(snapshot) {
  const id=String(snapshot?.id??'');
  return /^(?:[1-9]\d{0,19}|snap-[a-f0-9]{8,17})$/.test(id) ? 'ref:'+id : null;
}
export function resolveSnapshotRef(store,ref) {
  if(typeof ref!=='string'||!ref.startsWith('ref:')||!Array.isArray(store?.items))return null;
  const matches=store.items.filter(row=>snapshotRef(row)===ref);
  return matches.length===1 ? matches[0] : null;
}

export function createTelegramSnapshotMenu({ SNAP_PAGE_SIZE, escapeHtml, loadSchedSnap, scheduleKey, noteError, cbTag, truncate, cbAsk, cbInfo, editTelegramMessage, isValidServerId, listSnapshotsForServer, loadSnapList, saveSnapList, pvKey }){
async function renderSnapListPage(chatId, messageId, provider, serverId, stored, page, env, notice = null, userId = null) {
  const en=botEnglish(env);
  const items = stored.items || [];
  const totalPages = Math.max(1, Math.ceil(items.length / SNAP_PAGE_SIZE));
  const p = Math.min(Math.max(0, page), totalPages - 1);
  const slice = items.slice(p * SNAP_PAGE_SIZE, p * SNAP_PAGE_SIZE + SNAP_PAGE_SIZE);
  const titleLine = en?`📸 <b>Snapshots</b> — <code>${escapeHtml(serverId)}</code> (${items.length})`:`📸 <b>اسنپ‌شات‌ها</b> — <code>${escapeHtml(serverId)}</code> (${items.length} عدد)`;
  let text = notice ? `${notice}

${titleLine}` : titleLine;
  if (stored.note) text += `
ℹ️ ${escapeHtml(stored.note)}`;
  if (!slice.length) {
    text += `

📭 ${en?"No snapshots.":"اسنپ‌شاتی نیست."}`;
  } else {
    slice.forEach((s, i) => {
      const n = p * SNAP_PAGE_SIZE + i + 1;
      text += `

${n}. <b>${escapeHtml(s.name)}</b>
   <code>${escapeHtml(s.sub || '')}</code>`;
    });
  }
  const kb = [];
  let schedCfg = null;
  if (userId) {
    try {
      const _sa = await loadSchedSnap(userId, env);
      if (_sa && _sa[scheduleKey(provider.id,serverId)] && _sa[scheduleKey(provider.id,serverId)].pid === provider.id) schedCfg = _sa[scheduleKey(provider.id,serverId)];
    } catch (e) { await noteError(userId, 'schedule:config', e, env); }
  }
  const canRestore = !!stored.restorable;
  const canReuse = provider.type === 'do';
  const canVolume = provider.type === 'aws';
  if (!stored.noDelete || canRestore || canReuse || canVolume) {
    for (let i = 0; i < slice.length; i++) {
      const idx = snapshotRef(slice[i]);
      if (!idx) continue;
      const row = [];
      if (canRestore && ['successful','completed','finished'].includes(slice[i].state)) row.push({ text: en?"♻️ Restore":`♻️ ریستور`, callback_data: await cbTag(userId, 'snaprst', provider.id, serverId, idx, env) });
      if (canReuse) row.push({ text: en?"🆕 Create server":`🆕 ساخت سرور`, callback_data: await cbTag(userId, 'snapuse', provider.id, serverId, idx, env) });
      if (canVolume && slice[i].state === "available") row.push({ text: en?"💽 Volume":`💽 والیوم`, callback_data: await cbTag(userId, 'snapvol', provider.id, serverId, idx, env) });
      if (!stored.noDelete) row.push({ text: `🗑 ${truncate(slice[i].name, 26)}`, callback_data: await cbTag(userId, 'snapdel', provider.id, serverId, idx, env) });
      if (row.length) kb.push(row);
    }
  }
  kb.push([{ text: en?(schedCfg?.enabled?`⏰ Automatic · ${schedCfg.interval==='daily'?'Daily':'Weekly'} · keep ${schedCfg.keep}`:'⏰ Automatic snapshots'):(schedCfg && schedCfg.enabled) ? `⏰ خودکار: روشن · ${schedCfg.interval === 'daily' ? 'روزانه' : 'هفتگی'} · ${schedCfg.keep} نسخه` : "⏰ اسنپ‌شات خودکار", callback_data: await cbTag(userId, 'snapcfg', provider.id, serverId, null, env) }]);
  kb.push([{ text: en?"📸 Take snapshot":"📸 گرفتن اسنپ‌شات جدید", callback_data: await cbAsk(userId, provider.id, 'snapshot', serverId, env) }]);
  if (totalPages > 1) {
    const nav = [];
    if (p > 0) nav.push({ text: en?"◀️ Previous":"◀️ قبلی", callback_data: await cbTag(userId, 'snappg', provider.id, serverId, p - 1, env) });
    nav.push({ text: `📄 ${p + 1}/${totalPages}`, callback_data: "noop" });
    if (p < totalPages - 1) nav.push({ text: en?"Next ▶️":"بعدی ▶️", callback_data: await cbTag(userId, 'snappg', provider.id, serverId, p + 1, env) });
    kb.push(nav);
  }
  kb.push([{ text: en?"🔙 Back":"🔙 بازگشت", callback_data: await cbInfo(userId, provider.id, serverId, env) }]);
  await editTelegramMessage(chatId, messageId, text, env, kb);
}
// رژیم KV: بازنویسی لیست فقط وقتی داده واقعاً فرق کرده (savedAt نادیده گرفته می‌شود)
function snapListSame(a, b) {
  if (!a || !b) return false;
  if (!!a.noDelete !== !!b.noDelete || (a.note || null) !== (b.note || null) || !!a.restorable !== !!b.restorable) return false;
  const ai = a.items || [], bi = b.items || [];
  if (ai.length !== bi.length) return false;
  const fields = ['id', 'name', 'sub', 'region', 'sizeGb', 'created', 'startTime', 'state'];
  return ai.every((x, i) => fields.every(f => (x[f] == null ? null : String(x[f])) === (bi[i][f] == null ? null : String(bi[i][f]))));
}
async function showSnapshots(chatId, messageId, userId, provider, serverId, env, page = 0, notice = null) {
  const en=botEnglish(env);
  if (!isValidServerId(serverId)) return editTelegramMessage(chatId, messageId, en?"❌ Invalid server ID.":"❌ شناسه سرور نامعتبر است.", env, [[{ text: en?"🔙 List":"🔙 لیست", callback_data: "list_droplets" }]]);
  await editTelegramMessage(chatId, messageId, en?"⏳ Loading snapshots…":"⏳ دریافت لیست اسنپ‌شات‌ها...", env, []);
  const res = await listSnapshotsForServer(provider, serverId, env);
  if (res.error && res.needEnable) {
    return editTelegramMessage(chatId, messageId, en?"ℹ️ Linode snapshots require Backups. Review pricing before enabling the service.":"ℹ️ اسنپ‌شات در Linode بخشی از سرویس Backups است. اول بکاپ را روشن کنید.", env, [[{ text: en?"🟢 Enable backups":"🟢 روشن کردن بکاپ", callback_data: await cbAsk(userId, provider.id, 'enable_backups', serverId, env) }], [{ text: en?"🔙 Back":"🔙 بازگشت", callback_data: await cbInfo(userId, provider.id, serverId, env) }]]);
  }
  if (res.error) return editTelegramMessage(chatId, messageId, en?'❌ Could not load snapshots. Check the account and permissions, then refresh.':`❌ خطا:
${res.message}`, env, [[{ text: en?"🔙 Back":"🔙 بازگشت", callback_data: await cbInfo(userId, provider.id, serverId, env) }]]);
  const fresh = { items: res.items || [], noDelete: !!res.noDelete, note: res.note || null, restorable: provider.type === 'linode' };
  const prev = await loadSnapList(userId, serverId, provider, env);
  let stored = prev;
  if (!snapListSame(prev, fresh)) {
    await saveSnapList(userId, serverId, pvKey(provider), fresh, env);
    stored = fresh;
  }
  return renderSnapListPage(chatId, messageId, provider, serverId, stored || fresh, page, env, notice, userId);
}

return { showSnapshots, renderSnapListPage };
}
