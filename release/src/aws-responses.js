// ---------- Minimal EC2 XML parsing (known response shapes only) ----------
// XML entity decoding for AWS responses: tag values and error messages may
// carry &amp; / &lt; / &apos; or numeric references; raw text is wrong for display.
function xmlDecode(s) {
  return String(s).replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (full, ent) => {
    if (ent[0] === '#') {
      const code = (ent[1] === 'x' || ent[1] === 'X') ? parseInt(ent.slice(2), 16) : parseInt(ent.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : full;
    }
    return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[ent] ?? full;
  });
}
function tagVal(xml, tag) {
  const m = xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`));
  return m ? xmlDecode(m[1].trim()) : null;
}


// Depth-aware block extraction: EC2 XML nests <item> inside <item>
// (instances, tagSets, blockDeviceMappings), so naive non-greedy regex
// truncates at the first nested close tag.
function allBlocks(xml, block) {
  const out = [];
  const open = `<${block}>`, close = `</${block}>`;
  let i = 0;
  while (true) {
    const s = xml.indexOf(open, i);
    if (s === -1) break;
    let depth = 0, j = s, end = -1;
    while (true) {
      const no = xml.indexOf(open, j), nc = xml.indexOf(close, j);
      if (nc === -1) break;
      if (no !== -1 && no < nc) { depth++; j = no + open.length; }
      else { depth--; j = nc + close.length; if (depth === 0) { end = nc; break; } }
    }
    if (end === -1) break;
    out.push(xml.slice(s + open.length, end));
    i = j;
  }
  return out;
}
function parseEc2Error(xml, status) {
  const code = tagVal(xml, 'Code') || `HTTP_${status}`;
  const msg = tagVal(xml, 'Message') || 'Unknown AWS error';
  return { code, message: msg };
}
// Maps AWS error codes to safe Persian user messages (no secrets, no raw internals beyond code).
function normalizeAwsError(code, message) {
  const c = String(code || '');
  const M = {
    UnauthorizedOperation: '⛔️ دسترسی کافی نیست (UnauthorizedOperation). به IAM Role/User مجوز این عملیات را بدهید.',
    AccessDenied: '⛔️ دسترسی رد شد (AccessDenied). سیاست IAM کلیدهای همین دیتاسنتر را بررسی کنید.',
    AuthFailure: '🔑 احراز هویت AWS ناموفق شد. کلیدهای همین دیتاسنتر را از «مدیریت دیتاسنترها» دوباره ثبت کنید (یا Secrets ورکر را بررسی کنید).',
    InvalidClientTokenId: '🔑 کلید دسترسی AWS این دیتاسنتر معتبر نیست (InvalidClientTokenId).',
    SignatureDoesNotMatch: '🔑 امضای درخواست معتبر نیست. ساعت سرور و Secret Key همین دیتاسنتر را بررسی کنید.',
    InvalidInstanceID_NotFound: '❌ نمونه‌ای با این شناسه یافت نشد (ممکن است Terminate شده باشد).',
    InvalidInstanceIDNotFound: '❌ نمونه‌ای با این شناسه یافت نشد (ممکن است Terminate شده باشد).',
    'InvalidInstanceID.NotFound': '❌ نمونه‌ای با این شناسه یافت نشد (ممکن است Terminate شده باشد).',
    InvalidAMIIDNotFound: '❌ این AMI در این ریجن یافت نشد (AMI ها مختص ریجن هستند).',
    InvalidAMIID_NotFound: '❌ این AMI در این ریجن یافت نشد (AMI ها مختص ریجن هستند).',
    'InvalidAMIID.NotFound': '❌ این AMI در این ریجن یافت نشد (AMI ها مختص ریجن هستند).',
    InvalidSubnetIDNotFound: '❌ ساب‌نت یافت نشد. AWS_SUBNET_ID را بررسی کنید.',
    'InvalidSubnetID.NotFound': '❌ ساب‌نت یافت نشد. AWS_SUBNET_ID را بررسی کنید.',
    InvalidGroupNotFound: '❌ Security Group یافت نشد. AWS_SECURITY_GROUP_ID را بررسی کنید.',
    'InvalidGroup.NotFound': '❌ Security Group یافت نشد. AWS_SECURITY_GROUP_ID را بررسی کنید.',
    InvalidKeyPairNotFound: '❌ Key Pair یافت نشد. نام Key Pair را بررسی کنید.',
    'InvalidKeyPair.NotFound': '❌ Key Pair یافت نشد. نام Key Pair را بررسی کنید.',
    InsufficientInstanceCapacity: '⚠️ ظرفیت کافی برای این نوع نمونه در این AZ نیست. نوع یا AZ دیگری امتحان کنید.',
    VcpuLimitExceeded: '⚠️ سقف vCPU حساب AWS تمام شده؛ از کنسول AWS افزایش سقف بخواهید.',
    RequestLimitExceeded: '⚠️ لیمیت درخواست AWS پر شده؛ کمی بعد تلاش کنید.',
    IncorrectInstanceState: 'ℹ️ وضعیت فعلی نمونه اجازه‌ی این عملیات را نمی‌دهد. بعد از تثبیت وضعیت تلاش کنید.',
    InvalidInstanceAttributeValue: '❌ مقدار نامعتبر برای این نمونه (مثلاً نوع ناسازگار).',
    PendingModification: 'ℹ️ یک تغییر دیگر روی نمونه در حال انجام است؛ کمی بعد تلاش کنید.',
    DryRunOperation: 'ℹ️ بررسی DryRun موفق بود (مجوز کافی است).',
    InvalidParameterValue: '❌ پارامتر نامعتبر ارسال شد.'
  };
  if (Object.hasOwn(M,c)) return M[c];
  return '❌ درخواست AWS ناموفق بود. وضعیت و دسترسی حساب را بررسی کنید.';
}
function parseTagSet(itemXml) {
  const tags = {};
  for (const b of allBlocks(itemXml, 'item')) {
    const k = tagVal(b, 'key'), v = tagVal(b, 'value');
    if (k) tags[k] = v == null ? '' : v;
  }
  return tags;
}
function parseInstanceBlock(b) {
  const tags = parseTagSet(tagVal(b, 'tagSet') != null ? b : b);
  return {
    instanceId: tagVal(b, 'instanceId'),
    imageId: tagVal(b, 'imageId'),
    instanceType: tagVal(b, 'instanceType'),
    keyName: tagVal(b, 'keyName'),
    subnetId: tagVal(b, 'subnetId'),
    vpcId: tagVal(b, 'vpcId'),
    privateIp: tagVal(b, 'privateIpAddress'),
    publicIp: tagVal(b, 'ipAddress') || tagVal(b, 'publicIp'),
    publicDns: tagVal(b, 'publicDnsName'),
    privateDns: tagVal(b, 'privateDnsName'),
    az: tagVal(b, 'availabilityZone'),
    arch: tagVal(b, 'architecture'),
    state: tagVal(b, 'name'),
    stateCode: tagVal(b, 'code'),
    launchTime: tagVal(b, 'launchTime'),
    name: tags['Name'] || null,
    tags
  };
}
// DescribeInstances / RunInstances XML → flat instance array
function parseInstancesXml(xml) {
  const out = [];
  // reservationSet/item/instancesSet/item/instance (DescribeInstances)
  // or instancesSet/item/instance (RunInstances)
  const instSets = allBlocks(xml, 'instancesSet');
  for (const set of instSets) {
    for (const b of allBlocks(set, 'item')) {
      if (!b.includes('<instanceId>') || b.includes('<instancesSet>')) continue;
      const inst = parseInstanceBlock(b);
      if (inst.instanceId && !out.some(x => x.instanceId === inst.instanceId)) out.push(inst);
    }
  }
  // Fallback: top-level scan (RunInstances returns instancesSet directly)
  if (!out.length) {
    for (const b of allBlocks(xml, 'item')) {
      if (b.includes('<instanceId>') && !b.includes('<instancesSet>') && !b.includes('<reservationSet>')) {
        const inst = parseInstanceBlock(b);
        if (inst.instanceId && !out.some(x => x.instanceId === inst.instanceId)) out.push(inst);
      }
    }
  }
  return out;
}
function parseImagesXml(xml) {
  const out = [];
  for (const b of allBlocks(xml, 'item')) {
    if (!b.includes('<imageId>')) continue;
    const id = tagVal(b, 'imageId');
    const name = tagVal(b, 'name') || id;
    const desc = tagVal(b, 'description') || '';
    const state = tagVal(b, 'imageState') || tagVal(b, 'state');
    const arch = tagVal(b, 'architecture') || null;
    if (id && (!state || state === 'available')) out.push({ id, name, desc, arch });
  }
  return out;
}
function parseSubnetsXml(xml) {
  const out = [];
  for (const b of allBlocks(xml, 'item')) {
    if (!b.includes('<subnetId>')) continue;
    out.push({
      id: tagVal(b, 'subnetId'),
      vpcId: tagVal(b, 'vpcId'),
      az: tagVal(b, 'availabilityZone'),
      isDefault: tagVal(b, 'defaultForAz') === 'true',
      mapPublic: tagVal(b, 'mapPublicIpOnLaunch') === 'true'
    });
  }
  return out;
}
function parseSecurityGroupsXml(xml) {
  const out = [];
  for (const b of allBlocks(xml, 'item')) {
    if (!b.includes('<groupId>')) continue;
    out.push({ id: tagVal(b, 'groupId'), name: tagVal(b, 'groupName'), vpcId: tagVal(b, 'vpcId'), desc: tagVal(b, 'groupDescription') });
  }
  return out;
}
function parseGroupId(xml) {
  return tagVal(xml, 'groupId') || null;
}
function parseVolumeId(xml) {
  return tagVal(xml, 'volumeId') || null;
}
function parseSnapshotsXml(xml) {
  const out = [];
  for (const b of allBlocks(xml, 'item')) {
    if (!b.includes('<snapshotId>')) continue;
    const tags = parseTagSet(b);
    out.push({
      id: tagVal(b, 'snapshotId'),
      volumeId: tagVal(b, 'volumeId'),
      sizeGb: Number(tagVal(b, 'volumeSize')) || null,
      state: tagVal(b, 'state'),
      startTime: tagVal(b, 'startTime'),
      desc: tagVal(b, 'description'),
      name: tags['Name'] || null
    });
  }
  return out.filter(x => x.id);
}
function parseKeyPairsXml(xml) {
  const out = [];
  for (const b of allBlocks(xml, 'item')) {
    if (!b.includes('<keyName>')) continue;
    out.push({ name: tagVal(b, 'keyName'), fingerprint: tagVal(b, 'keyFingerprint') });
  }
  return out;
}
function parseVolumesXml(xml) {
  const out = [];
  for (const b of allBlocks(xml, 'item')) {
    if (!b.includes('<volumeId>')) continue;
    const attachments = [];
    for (const ab of allBlocks(b, 'item')) {
      if (ab.includes('<instanceId>') && ab.includes('<device>')) {
        attachments.push({ instanceId: tagVal(ab, 'instanceId'), device: tagVal(ab, 'device') });
      }
    }
    out.push({
      id: tagVal(b, 'volumeId'), size: Number(tagVal(b, 'size')) || null,
      az: tagVal(b, 'availabilityZone'), state: tagVal(b, 'status'), attachments
    });
  }
  return out;
}
// CreateSnapshot → snapshotId (works for single or batched responses)
function parseSnapshotIds(xml) {
  const out = [];
  for (const b of allBlocks(xml, 'item')) {
    const id = tagVal(b, 'snapshotId');
    if (id && !out.includes(id)) out.push(id);
  }
  const direct = tagVal(xml, 'snapshotId');
  if (direct && !out.includes(direct)) out.push(direct);
  return out;
}
// ModifyInstanceAttribute / Monitor* style boolean responses
function parseReturnOk(xml) {
  return tagVal(xml, 'return') === 'true' || tagVal(xml, 'status') === 'ok';
}


export {tagVal, parseEc2Error, normalizeAwsError, parseInstancesXml, parseImagesXml, parseSubnetsXml, parseSecurityGroupsXml, parseGroupId, parseVolumeId, parseSnapshotsXml, parseKeyPairsXml, parseVolumesXml, parseSnapshotIds, parseReturnOk};
