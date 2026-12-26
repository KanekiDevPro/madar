// Deliberately local. No provider endpoints or live rule changes.
function networkParts(text){
  const [raw,prefix]=text.split('/');
  const v6=raw.includes(':'),bits=v6?128:32;
  if(!/^(?:0|[1-9]\d{0,2})$/.test(prefix)||Number(prefix)>bits)throw Error('طول پیشوند شبکه معتبر نیست.');
  let address=raw,value=0n;
  if(v6){
    if(!/^[a-f0-9:]+$/i.test(raw))throw Error('نشانی IPv6 معتبر نیست.');
    try{address=new URL('https://['+raw+']/').hostname.slice(1,-1);}
    catch{throw Error('نشانی IPv6 معتبر نیست.');}
    const [left,right]=address.split('::');
    const a=left?left.split(':'):[],b=right?right.split(':'):[];
    for(const word of [...a,...Array(8-a.length-b.length).fill('0'),...b])value=value*65536n+BigInt('0x'+word);
  }else{
    const bytes=raw.split('.');
    if(bytes.length!==4||bytes.some(x=>!/^(0|[1-9]\d{0,2})$/.test(x)||Number(x)>255))throw Error('نشانی IPv4 معتبر نیست.');
    for(const n of bytes)value=value*256n+BigInt(n);
  }
  if(value%(1n<<BigInt(bits-Number(prefix))))throw Error('نشانی باید آغاز یک شبکهٔ معتبر باشد.');
  return {canonical:address+'/'+prefix,value,bits,shift:BigInt(bits-Number(prefix))};
}

// Replay an explicit source, protocol and port against the entered allow rules.
// No sockets, hostname resolution or requests. The source is not exported.
export function reviewReachability(before,after,probe){
  const match=/^(tcp|udp)\s+([1-9]\d{0,4})\s+([a-f0-9:.]+)$/i.exec(probe.trim());
  if(!match||Number(match[2])>65535)throw Error('برای آزمون، پروتکل، یک پورت و نشانی مبدأ بدون پیشوند وارد کنید.');
  const [_,protocol,port,host]=match;
  const source=networkParts(host+(host.includes(':')?'/128':'/32'));
  function covers(text){
    return [...parse(text)].some(line=>{
      const [transport,ports,cidr]=line.split(' ');
      const [min,max=min]=ports.split('-').map(Number);
      const net=networkParts(cidr);
      return transport===protocol.toLowerCase()&&Number(port)>=min&&Number(port)<=max&&source.bits===net.bits&&
        (source.value>>net.shift)===(net.value>>net.shift);
    });
  }
  return {before:covers(before),after:covers(after)};
}
function parse(text){
  const set=new Set();
  if(typeof text!=='string'||text.length>12000)throw Error('ورودی بیش از حد طولانی است.');
  for(const [index,line] of text.trim().split(/\r?\n/).entries()){
    if(!line.trim())continue;
    const m=/^(tcp|udp)\s+([1-9]\d{0,4})(?:-([1-9]\d{0,4}))?\s+([a-f0-9.:]+\/\d{1,3})$/i.exec(line.trim());
    if(!m||+m[2]>65535||(m[3]&&(+m[3]>65535||+m[3]<+m[2])))throw Error('پروتکل، پورت یا شبکهٔ سطر '+(index+1)+' معتبر نیست.');
    const port=m[3]&&m[3]!==m[2]?m[2]+'-'+m[3]:m[2];
    set.add(m[1].toLowerCase()+' '+port+' '+networkParts(m[4]).canonical);
  }
  return set;
}
export function reviewRules(before,after){
  const from=parse(before),to=parse(after);
  return {added:[...to].filter(x=>!from.has(x)),removed:[...from].filter(x=>!to.has(x)),
    publicRules:[...to].filter(x=>x.endsWith('/0'))};
}
export function networkProposal(type,before,after){
  if(!['do','linode','aws'].includes(type))throw Error('ارائه‌دهنده را انتخاب کنید.');
  const diff=reviewRules(before,after);
  if(!diff.added.length&&!diff.removed.length)throw Error('تغییری وجود ندارد.');
  if(diff.publicRules.length)throw Error('برای دریافت فایل پیشنهادی، محدوده‌های عمومی با پیشوند صفر را محدود کنید.');
  function encode(line,index){
    const [protocol,ports,cidr]=line.split(' ');
    const [from,to=from]=ports.split('-');
    const v6=cidr.includes(':');
    if(type==='aws')return {IpProtocol:protocol,FromPort:Number(from),ToPort:Number(to),[v6?'CidrIpv6':'CidrIp']:cidr};
    if(type==='do')return {protocol,port_range:ports,source_addresses:[cidr]};
    return {label:'madar-'+(index+1),protocol:protocol.toUpperCase(),ports,action:'ACCEPT',[v6?'ipv6':'ipv4']:[cidr]};
  }
  return {format:'madar-inbound-review-v1',provider:type,scope:'inbound-only',diff,
    previous:[...parse(before)].map(encode),proposed:[...parse(after)].map(encode)};
}

export function rulePanel(){
  return `<details class="panel settings-panel"><summary>پیش‌نمایش تغییر دسترسی ورودی</summary>
    <p class="help-text">هر سطر یک اجازهٔ TCP یا UDP با یک پورت یا بازهٔ پورت و شبکهٔ IPv4 یا IPv6 است. مقایسه محلی است و تنظیمات فایروال را تغییر نمی‌دهد.</p>
    <form data-review-rules class="workspace-form">${['قواعد فعلی','قواعد پیشنهادی'].map((title,i)=>`<label>${title}<textarea name="rules${i}" maxlength="12000" rows="4" class="field" dir="ltr" placeholder="tcp 443 192.0.2.0/24"></textarea></label>`).join('')}
    <label>آزمون دسترسی ضروری (اختیاری)<input class="field" name="probe" dir="ltr" maxlength="70" autocomplete="off" placeholder="tcp 22 192.0.2.5"></label>
    <p class="help-text">فقط مجوزهای ورودی بالا بررسی می‌شوند. هیچ بسته‌ای به شبکه فرستاده نمی‌شود. اگر مجوز ضروری حذف شود، دریافت طرح تا اصلاح قواعد متوقف می‌شود.</p>
    <button type="submit" class="btn small">مقایسه</button><button type="button" data-reverse>پیش‌نمایش معکوس</button><output style="white-space:pre-wrap;overflow-wrap:anywhere" aria-live="polite"></output>
    <label>قالب قواعد ورودی<select class="field" name="provider"><option value="do">DigitalOcean · Terraform</option><option value="linode">Linode · Terraform</option><option value="aws">AWS · CloudFormation</option></select></label>
    <p class="help-text">فایل بازبینی شامل ورودی‌های قبل و بعد است. این فایل تنظیمات خروجی، شناسهٔ مقصد و فرمان اجرا ندارد.</p>
    <button type="button" class="btn small" data-download-rules disabled>دریافت تغییرات بررسی‌شده</button></form></details>`;
}
export function initRulePanel(){
  const previews=new WeakMap();
  document.addEventListener('input',event=>{
    if(!(event.target instanceof HTMLTextAreaElement||event.target instanceof HTMLSelectElement||event.target instanceof HTMLInputElement))return;
    const output=event.target.closest('[data-review-rules]')?.querySelector('output');
    if(output)output.textContent='';
    const btn=event.target.form?.querySelector('[data-download-rules]');
    if(btn instanceof HTMLButtonElement){btn.disabled=true;previews.delete(btn);}
  });
  document.addEventListener('click',event=>{
    if(!(event.target instanceof HTMLButtonElement))return;
    if(event.target.hasAttribute('data-download-rules')&&event.target.form){
      const button=event.target,fields=new FormData(button.form);
      const checked=previews.get(button);
      if(!checked||checked.stamp!==JSON.stringify([...fields]))return;
      const url=URL.createObjectURL(new Blob([JSON.stringify(checked.proposal,null,2)],{type:'application/json'}));
      const link=document.createElement('a');link.download='madar-inbound-review.json';link.href=url;link.click();
      setTimeout(()=>URL.revokeObjectURL(url),10000);
      return;
    }
    if(!event.target.hasAttribute('data-reverse'))return;
    const form=event.target.closest('form[data-review-rules]');
    if(!(form instanceof HTMLFormElement))return;
    const a=form.querySelector('textarea[name=rules0]'),b=form.querySelector('textarea[name=rules1]');
    if(!(a instanceof HTMLTextAreaElement&&b instanceof HTMLTextAreaElement))return;
    [a.value,b.value]=[b.value,a.value];
    form.requestSubmit();
  });
  document.addEventListener('submit',event=>{
    const form=event.target;
    if(!(form instanceof HTMLFormElement)||!form.hasAttribute('data-review-rules'))return;
    event.preventDefault();
    const fields=new FormData(form);
    const output=form.querySelector('output');
    const download=form.querySelector('[data-download-rules]');
    if(!(download instanceof HTMLButtonElement))return;
    download.disabled=true;previews.delete(download);
    try{
      const diff=reviewRules(fields.get('rules0'),fields.get('rules1'));
      output.textContent=[['افزودن',diff.added],['حذف',diff.removed],['هشدار دسترسی عمومی',diff.publicRules]]
        .map(([title,lines])=>[title,...(lines.length?Array.from(lines):['—'])].join('\n')).join('\n\n');
      try{
        const probe=String(fields.get('probe')||'').trim();
        if(probe){
          const result=reviewReachability(fields.get('rules0'),fields.get('rules1'),probe);
          const label=ok=>ok?'مجاز':'بدون مجوز';
          output.textContent+='\n\nآزمون مبدأ · قبل '+label(result.before)+' · بعد '+label(result.after);
          if(!result.after)throw Error(result.before?'هشدار حذف دسترسی ضروری. ابتدا قواعد پیشنهادی را اصلاح کنید.':'دسترسی ضروری در قواعد پیشنهادی مجاز نیست.');
        }
        const proposal=networkProposal(fields.get('provider'),fields.get('rules0'),fields.get('rules1'));
        previews.set(download,{proposal,stamp:JSON.stringify([...fields])});download.disabled=false;
      }catch(error){output.textContent+='\n'+error.message;}
    }catch(error){output.textContent=error.message;}
  });
}
