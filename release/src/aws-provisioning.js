import { parseImagesXml, parseInstancesXml } from './aws-responses.js';

export function createAwsProvisioning({ batchIpLine, clearStateIfAny, editTelegramMessage, withAwsRotateKb, stOk, stCount, expandBatchNames, isValidInstanceType, isValidAmiId, awsArchOfType, awsDescribeByName, escapeHtml, cbInfo, ec2Query, noteError, awsArchLabel, loadWizNet, isValidSubnetId, isValidSgId, isValidKeyName, awsResolveNetwork, wizCb, awsDryRun, awsPriceCaption, awsPriceText, clearState, addAudit, IPV4_RE, singleIpKeyboard, withDeadline, MON_BUDGET_MS, ipPollMaxMs, registerCreationWatches, scheduleBackgroundPoll, TG_RESERVE_MS, ipPollDelayMs, delay, fetchServerIpStatus, throttledEditTelegramMessage, batchIpKeyboard, backgroundIpPollBatch }){
// ---------- ساخت نمونه EC2 ----------
async function executeAwsCreate(userId, chatId, messageId, provider, st, wiz, env, execCtx) {
  const cat = wiz.cat;
  const fail = async (m, kb) => {
    await clearStateIfAny(userId, env);
    return editTelegramMessage(chatId, messageId, m, env, withAwsRotateKb(m, kb || [[{ text: "🔙 منوی اصلی", callback_data: "main_menu" }]], provider));
  };
  const failKeep = async (m, kb) => editTelegramMessage(chatId, messageId, m, env, withAwsRotateKb(m, kb, provider));
  if (!stOk(cat, st, 'aws')) return fail("❌ داده‌های ساخت نامعتبر است. لطفاً دوباره تلاش کنید.");
  const count = stCount(st);
  const names = expandBatchNames('aws', st.name, count);
  const sizeRec = cat.sizes[Number(st.s)], imgRec = cat.images[Number(st.i)], regRec = cat.regions[Number(st.r)];
  if (!sizeRec || !isValidInstanceType(sizeRec.s)) return fail("❌ نوع نمونه نامعتبر است.");
  if (!imgRec || !isValidAmiId(imgRec.s)) return fail("❌ AMI نامعتبر است. AMI باید با ami- شروع شود و مختص همین ریجن باشد.");
  if (!regRec || regRec.s !== provider.region) return fail("❌ ریجن با دیتاسنتر فعال هم‌خوان نیست.");
  // تطبیق معماری AMI با تایپ (کاتالوگ + بررسی زنده) — ARM روی x86 (و برعکس) بوت نمی‌شود
  const typeArch = awsArchOfType(sizeRec.s);
  const catArchRaw = imgRec.arch ? String(imgRec.arch).toLowerCase() : '';
  const catArch = catArchRaw.includes('arm') ? 'arm64' : (catArchRaw.includes('x86') ? 'x86_64' : null);

  // جلوگیری از نام تکراری برای همه‌ی نام‌های batch — every page inspected
  // (Phase 3 §4): a same-name instance on page 2+ must still block creation.
  // No mutation (RunInstances) may follow an incomplete enumeration.
  for (const nm of names) {
    const dup = await awsDescribeByName(provider, env, nm);
    if (dup.error) return fail('❌ بررسی نام تکراری کامل نشد؛ ساخت انجام نشد.');
    if (!dup.error) {
      const found = dup.instances.find(x => x.state !== 'terminated' && (x.name || '').toLowerCase() === nm.toLowerCase());
      if (found) {
        return failKeep(`❌ سروری با نام <code>${escapeHtml(nm)}</code> از قبل وجود دارد.\n\nنام دیگری انتخاب کنید یا از اول شروع کنید:`, [[{ text: "🔍 جزئیات سرور موجود", callback_data: await cbInfo(userId, provider.id, found.instanceId, env) }], [{ text: "➕ شروع دوباره", callback_data: "create_start" }], [{ text: "🔙 منوی اصلی", callback_data: "main_menu" }]]);
      }
    }
  }

  // AMI انتخابی باید واقعاً در این ریجن وجود داشته باشد (fail-fast قبل از RunInstances)
  const chkImg = await ec2Query(provider, env, 'DescribeImages', { 'ImageId.1': imgRec.s });
  if (chkImg.error) return fail(`❌ بررسی AMI ناموفق بود:\n${chkImg.message}`, [[{ text: "➕ تلاش مجدد", callback_data: "create_start" }], [{ text: "🔙 منوی اصلی", callback_data: "main_menu" }]]);
  let amiArch = catArch;
  try {
    const liveImg = parseImagesXml(chkImg.xml).find(x => x.id === imgRec.s);
    const lr = liveImg && liveImg.arch ? String(liveImg.arch).toLowerCase() : '';
    if (lr.includes('arm')) amiArch = 'arm64'; else if (lr.includes('x86')) amiArch = 'x86_64';
  } catch (e) { await noteError(null, 'aws:ami-arch', e, env); }
  // Unknown AMI architecture fails closed (Phase 4 §2): without a provable
  // arch match, RunInstances must not run — an unbootable instance is a
  // silent billing/resource failure.
  if (!amiArch) return fail(`❌ معماری AMI انتخابی نامشخص است (${escapeHtml(imgRec.s)}). AMI معتبر ${awsArchLabel(typeArch)} انتخاب کنید.`, [[{ text: "➕ تلاش مجدد", callback_data: "create_start" }], [{ text: "🔙 منوی اصلی", callback_data: "main_menu" }]]);
  if (amiArch !== typeArch) return fail(`❌ ناسازگاری معماری CPU: AMI انتخابی ${awsArchLabel(amiArch)} است ولی نوع <code>${escapeHtml(sizeRec.s)}</code> ${awsArchLabel(typeArch)} است.\n\nAMI مناسب ${awsArchLabel(typeArch)} انتخاب کنید.`, [[{ text: "➕ تلاش مجدد", callback_data: "create_start" }], [{ text: "🔙 منوی اصلی", callback_data: "main_menu" }]]);

  let net = null;
  const cachedNet = await loadWizNet(userId, env);
  if (cachedNet && cachedNet.region === provider.region && isValidSubnetId(cachedNet.subnetId)
      && Array.isArray(cachedNet.sgIds) && cachedNet.sgIds.length && cachedNet.sgIds.every(g => isValidSgId(g))
      && (!cachedNet.keyName || isValidKeyName(cachedNet.keyName))) {
    net = { ok: true, subnetId: cachedNet.subnetId, subnets: cachedNet.subnets || [{ id: cachedNet.subnetId }], sgIds: cachedNet.sgIds, keyName: cachedNet.keyName, notes: ['wiznet'] };
  } else {
    net = await awsResolveNetwork(provider, env);
  }
  if (net.error) return fail(`❌ تنظیمات شبکه:\n${net.message}`, [[{ text: "➕ تلاش مجدد", callback_data: "create_start" }], [{ text: "🔙 منوی اصلی", callback_data: "main_menu" }]]);

  const baseParams = {
    'ImageId': imgRec.s,
    'InstanceType': sizeRec.s,
    'NetworkInterface.1.DeviceIndex': '0',
    'NetworkInterface.1.AssociatePublicIpAddress': 'true',
    'NetworkInterface.1.SubnetId': net.subnetId,
    // روت‌والیوم صریح: ۲۵ گیگ gp3 با حذف هنگام Terminate (نه پیش‌فرض ۸ گیگی AMI)
    'BlockDeviceMapping.1.DeviceName': '/dev/sda1',
    'BlockDeviceMapping.1.Ebs.VolumeSize': '25',
    'BlockDeviceMapping.1.Ebs.VolumeType': 'gp3',
    'BlockDeviceMapping.1.Ebs.DeleteOnTermination': 'true',
    'TagSpecification.1.ResourceType': 'instance',
    'TagSpecification.1.Tag.1.Key': 'Name',
  };
  net.sgIds.forEach((g, i) => { baseParams[`NetworkInterface.1.SecurityGroupId.${i + 1}`] = g; });
  if (net.keyName) baseParams['KeyName'] = net.keyName;

  const weRetryCb = wizCb('we', st.name, st.r, st.s, st.i, st.v, '0', count);
  // DryRun یک بار با نام پایه (دسترسی IAM یکسان برای همه)
  const dryProbe = { ...baseParams, 'MinCount': '1', 'MaxCount': '1', 'TagSpecification.1.Tag.1.Value': names[0] };
  const dry = await awsDryRun(provider, env, 'RunInstances', dryProbe);
  if (dry.denied) {
    return editTelegramMessage(chatId, messageId, dry.message, env, [[{ text: "🔁 تلاش مجدد", callback_data: weRetryCb }], [{ text: "🔙 منوی اصلی", callback_data: "main_menu" }]]);
  }
  await editTelegramMessage(chatId, messageId, count > 1 ? `⏳ در حال ساخت ${count} نمونه EC2...` : "⏳ در حال ساخت نمونه EC2...", env, []);
  // Multi-AZ retry: خطای ظرفیتی/زونی → تلاش بی‌صدا در ساب‌نت بعدی (AZ دیگر)
  const ZONE_RETRY_CODES = new Set(['InsufficientInstanceCapacity', 'Unsupported', 'UnsupportedHostConfiguration', 'VolumeTypeNotAvailableInZone']);
  const candIds = [];
  for (const s of (net.subnets && net.subnets.length ? net.subnets : [{ id: net.subnetId }])) {
    const sid = typeof s === 'string' ? s : s.id;
    if (sid && !candIds.includes(sid)) candIds.push(sid);
  }
  async function runOneWithRetry(name) {
    const params = { ...baseParams, 'MinCount': '1', 'MaxCount': '1', 'TagSpecification.1.Tag.1.Value': name };
    let run = null;
    const triedZones = [];
    for (const cand of candIds) {
      params['NetworkInterface.1.SubnetId'] = cand;
      run = await ec2Query(provider, env, 'RunInstances', params);
      if (!run.error) break;
      if (!ZONE_RETRY_CODES.has(run.code)) break; // خطای قطعی: retry بی‌فایده
      triedZones.push(cand);
    }
    return { run, triedZones };
  }
  let openNote = '';
  if ((net.notes || []).includes('open-sg-created')) openNote = `
✨ SG باز all-traffic ساخته و وصل شد (0.0.0.0/0 — همه پورت‌ها).`;
  else if ((net.notes || []).includes('open-sg-exists')) openNote = `
ℹ️ از SG باز موجود (open-all-traffic-sg) استفاده شد.`;
  const netInfo = `🛡 SG: ${net.sgIds.map(g => `<code>${escapeHtml(g)}</code>`).join(' ')}
🌐 Subnet: <code>${escapeHtml(net.subnetId)}</code>${openNote}`;
  const keyLine = net.keyName ? `\n🔑 Key Pair: <code>${escapeHtml(net.keyName)}</code>` : `\n🔑 Key Pair: — (بدون کلید؛ دسترسی SSH ندارید مگر SSM)`;
  const priceLineSingle = sizeRec.p != null ? `\n💰 ${awsPriceCaption(sizeRec.approx)}: ${awsPriceText(sizeRec.p, sizeRec.approx)}` : '';
  const priceLineBatch = sizeRec.p != null ? `\n💰 ${sizeRec.approx === false ? 'هزینه‌ی مجموع' : 'هزینه‌ی تقریبی مجموع'}: ${awsPriceText(Number((sizeRec.p * count).toFixed(2)), sizeRec.approx)}/mo (${count} عدد)` : '';

  if (count <= 1) {
    const { run, triedZones } = await runOneWithRetry(names[0]);
    if (!run || run.error) {
      const retryNote = triedZones.length > 1 ? `\n\nℹ️ در ${triedZones.length} ساب‌نت (AZ مختلف) تلاش شد؛ ظرفیت کافی نبود.` : '';
      return fail(`❌ ساخت سرور ناموفق بود:\n${run ? run.message : 'خطای نامشخص'}${retryNote}`, [[{ text: "➕ تلاش مجدد", callback_data: "create_start" }], [{ text: "🔙 منوی اصلی", callback_data: "main_menu" }]]);
    }
    const created = parseInstancesXml(run.xml)[0];
    await clearState(userId, env);
    const serverId = created?.instanceId || null;
    if (serverId) await addAudit(userId, env, { a: 'create', id: serverId, p: 'aws', to: sizeRec.s });

    // فقط IP حاضر در پاسخ همان لحظه؛ صفر poll همگام در مسیر وب‌هوک (ادامه: waitUntil + cron).
    const ip0 = created?.publicIp && IPV4_RE.test(created.publicIp) ? created.publicIp : null;
    const ip = ip0;

    const hwSingle = `\n🧩 تایپ: <code>${escapeHtml(sizeRec.s)}</code> — ${escapeHtml(sizeRec.n)}`;
    // renderSingleIpText already includes IP line; rebuild with AWS-specific lines:
    const awsText = `🎉 <b>سرور ایجاد شد!</b>\n📝 نام: <code>${escapeHtml(names[0])}</code>\n🆔 ID: <code>${escapeHtml(serverId ?? '—')}</code>\n🌐 IP: ${ip ? `<code>${escapeHtml(ip)}</code>` : '<code>در حال تخصیص</code>'}\n🧩 تایپ: <code>${escapeHtml(sizeRec.s)}</code> — ${escapeHtml(sizeRec.n)}${priceLineSingle}${keyLine}${netInfo}${!ip ? '\n\n⏳ IP هنوز تخصیص نیافته؛ در حال پیگیری خودکار... چند لحظه بعد «بررسی مجدد» را بزنید.' : ''}`;
    await editTelegramMessage(chatId, messageId, awsText, env, await singleIpKeyboard(userId, serverId, !!ip, provider.id, env));
    if (!ip && serverId) {
      const bgEnv = withDeadline(env, Math.min(MON_BUDGET_MS, ipPollMaxMs(env) + 15000));
      const bgProvider = { ...provider };
      await registerCreationWatches(userId,provider,chatId,messageId,[{id:serverId,name:names[0],ip}],{
        kind:'single',baseName:names[0],hwLine:hwSingle+keyLine+netInfo,priceLine:priceLineSingle
      },env);
      // wrapper تا متن AWS-specific حفظ شود؛ اولین poll فوری، بعد backoff؛ editها گلوگاهی.
      scheduleBackgroundPoll(execCtx || env.__execCtx, () => (async () => {
        const maxMs = ipPollMaxMs(bgEnv);
        const start = Date.now();
        let attempt = 0;
        for (;;) {
          const elapsed = Date.now() - start;
          if (elapsed >= maxMs) break;
          if (bgEnv && bgEnv.__deadline && Date.now() > bgEnv.__deadline - TG_RESERVE_MS - 1500) break;
          if (attempt > 0) {
            const wait = ipPollDelayMs(attempt);
            await delay(Math.min(wait, Math.max(0, maxMs - elapsed)));
            if (bgEnv && bgEnv.__deadline && Date.now() > bgEnv.__deadline - TG_RESERVE_MS - 1000) break;
          }
          const cur = await fetchServerIpStatus(bgProvider, serverId, bgEnv);
          attempt++;
          if (!cur.error && cur.ip) {
            const t2 = `🎉 <b>سرور ایجاد شد!</b>\n📝 نام: <code>${escapeHtml(names[0])}</code>\n🆔 ID: <code>${escapeHtml(serverId)}</code>\n🌐 IP: <code>${escapeHtml(cur.ip)}</code>\n🧩 تایپ: <code>${escapeHtml(sizeRec.s)}</code> — ${escapeHtml(sizeRec.n)}${priceLineSingle}${keyLine}${netInfo}`;
            await throttledEditTelegramMessage(chatId, messageId, t2, bgEnv, await singleIpKeyboard(userId, serverId, true, bgProvider.id, bgEnv));
            return;
          }
          if (Date.now() - start >= maxMs) break;
        }
        const tTimeout = `🎉 <b>سرور ایجاد شد!</b>\n📝 نام: <code>${escapeHtml(names[0])}</code>\n🆔 ID: <code>${escapeHtml(serverId)}</code>\n🌐 IP: <code>در حال تخصیص</code>\n🧩 تایپ: <code>${escapeHtml(sizeRec.s)}</code> — ${escapeHtml(sizeRec.n)}${priceLineSingle}${keyLine}${netInfo}\n\n⚠️ IP allocation timed out. Use the button below to check manually.`;
        // فقط اگر هنوز IP نیامده (چک مجدد سریع)
        const chk = await fetchServerIpStatus(bgProvider, serverId, bgEnv);
        if (!chk.error && chk.ip) {
          const t2 = `🎉 <b>سرور ایجاد شد!</b>\n📝 نام: <code>${escapeHtml(names[0])}</code>\n🆔 ID: <code>${escapeHtml(serverId)}</code>\n🌐 IP: <code>${escapeHtml(chk.ip)}</code>\n🧩 تایپ: <code>${escapeHtml(sizeRec.s)}</code> — ${escapeHtml(sizeRec.n)}${priceLineSingle}${keyLine}${netInfo}`;
          await throttledEditTelegramMessage(chatId, messageId, t2, bgEnv, await singleIpKeyboard(userId, serverId, true, bgProvider.id, bgEnv));
        } else {
          await throttledEditTelegramMessage(chatId, messageId, tTimeout, bgEnv, await singleIpKeyboard(userId, serverId, false, bgProvider.id, bgEnv));
        }
        // Cron owns final cleanup; a background timeout must not discard the durable watch.
      })());
    }
    return;
  }

  // batch: Promise.allSettled موازی (حداکثر ۵) با retry چند-AZ برای هر کدام
  const settled = await Promise.allSettled(names.map(nm => runOneWithRetry(nm).then(o => ({ nm, ...o }))));
  await clearState(userId, env);
  const okItems = []; // {id,name,ip}
  const failItems = [];
  for (let i = 0; i < settled.length; i++) {
    const nm = names[i];
    const s = settled[i];
    if (s.status !== 'fulfilled') { failItems.push({ name: nm, error: String(s.reason?.message || 'failed') }); continue; }
    const { run } = s.value;
    if (!run || run.error) { failItems.push({ name: nm, error: run ? run.message : 'unknown' }); continue; }
    const created = parseInstancesXml(run.xml)[0];
    const sid = created?.instanceId || null;
    let pip = created?.publicIp && IPV4_RE.test(created.publicIp) ? created.publicIp : null;
    okItems.push({ id: sid, name: nm, ip: pip });
    if (sid) await addAudit(userId, env, { a: 'create', id: sid, p: 'aws', to: sizeRec.s });
  }
  if (!okItems.length) {
    return fail(`❌ ساخت batch ناموفق بود:\n${failItems.map(f => `• <code>${escapeHtml(f.name)}</code>`).join('\n')}`, [[{ text: "➕ تلاش مجدد", callback_data: "create_start" }], [{ text: "🔙 منوی اصلی", callback_data: "main_menu" }]]);
  }
  // بدون هیچ poll همگام: IPهای حاضر در پاسخ همان لحظه، بقیه در waitUntil + cron.
  const batchItems = okItems.map(c => ({ id: c.id, name: c.name, ip: c.ip || null }));
  const allResolved = batchItems.every(x => x.ip);
  let text = `🎉 <b>${batchItems.length} سرور ایجاد شد!</b>\n📝 نام پایه: <code>${escapeHtml(st.name)}</code>\n🧩 تایپ: <code>${escapeHtml(sizeRec.s)}</code> — ${escapeHtml(sizeRec.n)}${priceLineBatch}${keyLine}${netInfo}\n\n${batchItems.map(batchIpLine).join('\n')}${!allResolved ? '\n\n⏳ IPهای باقی‌مانده در حال پیگیری خودکار...' : ''}`;
  if (failItems.length) text += `\n\n⚠️ ناموفق (${failItems.length}):\n${failItems.map(f => `• <code>${escapeHtml(f.name)}</code>`).join('\n')}`;
  await editTelegramMessage(chatId, messageId, text, env, await batchIpKeyboard(userId, batchItems, provider.id, env));
  if (!allResolved) {
    const bgEnv = withDeadline(env, Math.min(MON_BUDGET_MS, ipPollMaxMs(env) + 15000));
    const bgProvider = { ...provider };
    const ctx = { baseName: st.name, items: batchItems, hwLine: `\n🧩 تایپ: <code>${escapeHtml(sizeRec.s)}</code> — ${escapeHtml(sizeRec.n)}${keyLine}${netInfo}`, passPart: '', priceLine: priceLineBatch, providerId: provider.id, userId };
    await registerCreationWatches(userId,provider,chatId,messageId,batchItems,{...ctx,kind:'batch'},env);
    scheduleBackgroundPoll(execCtx || env.__execCtx, () => backgroundIpPollBatch(bgEnv, bgProvider, chatId, messageId, ctx, userId));
  }
}

return { executeAwsCreate };
}
