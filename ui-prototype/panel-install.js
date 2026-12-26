// No credentials or API data are stored. The same-origin worker only supplies
// the offline navigation message. Browser installation always needs a gesture.
let pending=null;
let installed=false;
let apple=false;
let prompting=false;
let supported=false;
let status='';

export function installPanel(){
  if(!supported||installed)return '';
  const guide=apple?'در Safari از منوی اشتراک‌گذاری، «افزودن به صفحهٔ اصلی» را انتخاب کنید.':
    'در مرورگرهای سازگار، گزینهٔ نصب یا افزودن به صفحهٔ اصلی را از منوی مرورگر انتخاب کنید.';
  return `<section data-install-panel aria-labelledby="install-title"><h3 id="install-title">نصب مدار</h3>
    ${pending?'<button type="button" class="btn small" data-install-app>نصب روی این دستگاه</button>':''}
    <p class="help-text" role="status" tabindex="-1">${status||guide}</p>
    <p class="help-text">استفاده از پنل نصب‌شده به اتصال اینترنت و ورود نیاز دارد.</p></section>`;
}

export function setupInstall(){
  if(!window.isSecureContext||location.protocol!=='https:'||window.top!==window.self)return;
  installed=window.matchMedia('(display-mode: standalone)').matches||Reflect.get(navigator,'standalone')===true;
  apple=Reflect.get(navigator,"standalone")===false;
  supported=true;
  const update=()=>{
    const panel=document.querySelector('[data-install-panel]');
    if(!panel)return;
    const moveFocus=panel.contains(document.activeElement);
    panel.outerHTML=installPanel();
    if(moveFocus){
      const next=document.querySelector(installed?'#page-content [data-action="login"], #page-content button':'[data-install-panel] [role="status"]');
      if(next instanceof HTMLElement)next.focus({preventScroll:true});
    }
  };
  window.addEventListener('beforeinstallprompt',event=>{
    if(installed||prompting||typeof Reflect.get(event,'prompt')!=='function')return;
    event.preventDefault();
    pending=event;
    status='مرورگر آمادهٔ نصب برنامه است.';
    update();
  });
  window.addEventListener('appinstalled',()=>{
    installed=true;
    pending=null;
    update();
  });
  document.addEventListener('click',async event=>{
    if(!(event.target instanceof Element)||!pending||prompting)return;
    const button=event.target.closest('[data-install-app]');
    if(!button)return;
    prompting=true;
    const prompt=pending;
    pending=null;
    // Keep keyboard focus while waiting for the native dialog.
    button.setAttribute('aria-disabled','true');
    button.closest('[data-install-panel]')?.setAttribute('aria-busy','true');
    button.textContent='در انتظار پاسخ مرورگر…';
    try{
      await prompt.prompt();
      status=(await prompt.userChoice)?.outcome==='accepted'?'درخواست نصب پذیرفته شد.':'درخواست نصب لغو شد. می‌توانید از منوی مرورگر دوباره اقدام کنید.';
    }catch{status='نصب را از منوی مرورگر بررسی کنید.';}
    prompting=false;
    if(!installed)update();
  });
  const manifest=document.createElement('link');
  manifest.rel='manifest';
  manifest.href='/manifest.webmanifest';
  const icon=document.createElement('link');
  icon.rel='apple-touch-icon';
  icon.href='/app-192.png';
  document.head.append(manifest,icon);
  if('serviceWorker' in navigator){
    navigator.serviceWorker.register('/sw.js',{scope:'/'}).catch(()=>{
      status='ثبت برنامه برای این مرورگر ممکن نشد. استفادهٔ آنلاین از پنل ادامه دارد.';
      update();
    });
  }
}
