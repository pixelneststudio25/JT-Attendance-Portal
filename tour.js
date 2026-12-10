/* First-run app tour and install prompt */
(function(){
  var $id=function(i){return document.getElementById(i)},q=function(s){return document.querySelector(s)};
  var get=function(k){try{return localStorage.getItem(k)}catch(e){return null}},set=function(k,v){try{localStorage.setItem(k,v)}catch(e){}};
  var DONE='jt_tour_done',LATER='jt_install_later',WEEK=6048e5,deferred=null;
  var ua=navigator.userAgent,ios=/iPad|iPhone|iPod/.test(ua)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1),
    android=/Android/.test(ua),inApp=/FBAN|FBAV|Instagram|WhatsApp|Line\/|; wv\)/.test(ua);
  var installed=function(){return navigator.standalone===true||(window.matchMedia&&matchMedia('(display-mode: standalone)').matches)};
  window.addEventListener('beforeinstallprompt',function(e){e.preventDefault();deferred=e});
  window.addEventListener('appinstalled',function(){deferred=null;closeInstall()});

  var css=document.createElement('style');
  css.textContent='.tr-root{position:fixed;inset:0;z-index:9000}.tr-hole{position:fixed;border-radius:16px;box-shadow:0 0 0 2px #E56621,0 0 0 200vmax rgba(10,9,8,.74);transition:all .25s}'
  +'.tr-card{position:fixed;left:50%;transform:translateX(-50%);width:min(340px,calc(100vw - 32px));max-height:calc(100% - 32px);overflow:auto;box-sizing:border-box;padding:18px;border-radius:20px;background:var(--bg-surface);color:var(--text-primary);border:1px solid var(--border)}'
  +'.tr-card h3{margin:0 0 6px;font:600 22px Newsreader,serif}.tr-card p,.tr-card li{margin:0 0 8px;font-size:14px;line-height:1.5;color:var(--text-secondary)}.tr-card ul,.tr-card ol{padding-left:18px;margin:8px 0}'
  +'.tr-row{display:flex;gap:8px;align-items:center;margin-top:12px}.tr-row span{flex:1;font-size:12px;color:var(--text-muted)}'
  +'.tr-btn{min-height:44px;padding:0 18px;border-radius:999px;border:1px solid var(--border-hover);background:none;color:var(--text-primary);font:600 14px inherit;cursor:pointer}.tr-btn.go{background:#E56621;border-color:#E56621;color:#1C1B19}'
  +'.tr-sheet{bottom:calc(12px + env(safe-area-inset-bottom,0px))}.tr-dim{position:absolute;inset:0;background:rgba(10,9,8,.74)}.tr-sheet img{width:56px;height:56px;border-radius:14px;margin-bottom:10px}'
  +'@media (prefers-reduced-motion:reduce){.tr-hole{transition:none}}';
  document.head.appendChild(css);

  var STEPS=[
    [null,'Welcome to the portal','Mark attendance, look after members and record offerings. If the network drops, marks are saved on this device and synced later.'],
    ['#searchInput','Find a member','Type a name or phone number, then tap Present.'],
    ['#pageHome .service-selector','Pick the service','Choose 1st or 2nd before marking. Combined is for special Sundays when everyone meets together.'],
    ['#markBtn','Quick mark','From any tab, this takes you straight to the search box.'],
    ['.app-header .theme-btn','Light or dark','Tap to switch the theme.'],
    ['#tabBar','History and More','History is where you fix mistakes. More holds follow-up, offerings, reports and this tour.']];
  var root=null,n=0,auto=false;

  function startTour(isAuto){
    endInstall();if(root)root.remove();auto=isAuto;n=0;
    if(typeof navigateTo==='function')navigateTo('pageHome');window.scrollTo(0,0);
    root=document.createElement('div');root.className='tr-root';
    root.innerHTML='<div class="tr-hole"></div><div class="tr-card" role="dialog" aria-modal="true" aria-labelledby="trT"><h3 id="trT"></h3><p></p><div class="tr-row"><span></span><button class="tr-btn" data-a="skip">Skip</button><button class="tr-btn" data-a="back">Back</button><button class="tr-btn go" data-a="next">Next</button></div></div>';
    document.body.appendChild(root);
    root.addEventListener('click',function(e){var b=e.target.closest('[data-a]');if(!b)return;var a=b.dataset.a;
      if(a==='skip'||(a==='next'&&n===STEPS.length-1))return finish();n+=a==='next'?1:-1;paint()});
    paint();
  }
  function paint(){
    var s=STEPS[n];root.querySelector('h3').textContent=s[1];root.querySelector('p').textContent=s[2];
    root.querySelector('.tr-row span').textContent=(n+1)+' of '+STEPS.length;
    root.querySelector('[data-a=back]').hidden=!n;
    root.querySelector('[data-a=next]').textContent=n===STEPS.length-1?'Done':'Next';
    var t=s[0]&&q(s[0]);if(t&&t.scrollIntoView)t.scrollIntoView({block:'nearest'});
    place();root.querySelector('[data-a=next]').focus({preventScroll:true});
  }
  function place(){
    if(!root)return;var s=STEPS[n],t=s[0]&&q(s[0]),h=root.querySelector('.tr-hole'),c=root.querySelector('.tr-card'),H=window.innerHeight;
    var r=t?t.getBoundingClientRect():{left:window.innerWidth/2,top:H/2,width:0,height:0,bottom:H/2},p=t?6:0;
    h.style.cssText='left:'+(r.left-p)+'px;top:'+(r.top-p)+'px;width:'+(r.width+2*p)+'px;height:'+(r.height+2*p)+'px';
    var ch=c.offsetHeight,top=!t?(H-ch)/2:(r.bottom+ch+22<H?r.bottom+18:r.top-ch-18);
    c.style.top=Math.max(16,Math.min(top,H-ch-16))+'px';
  }
  function finish(){root.remove();root=null;set(DONE,'1');if(auto)maybeInstall()}

  var box=null;
  function endInstall(){if(box){box.remove();box=null}}
  function closeInstall(){if(box)set(LATER,String(Date.now()));endInstall()}
  function maybeInstall(){
    if(installed()||Date.now()-(+get(LATER)||0)<WEEK)return;
    if(deferred||ios||android)showInstall();
  }
  function showInstall(){
    endInstall();var how;
    if(installed())how='<p>The app is already installed on this device.</p>';
    else if(inApp)how='<p>This in-app browser may not be able to install. Open the link in '+(ios?'Safari':'Chrome')+' first.</p>';
    else if(deferred)how='<ul><li>Opens from your home screen</li><li>Full screen, with no address bar</li><li>Starts quickly, even on a weak network</li></ul>';
    else if(ios)how='<ol><li>Tap the Share button in your browser</li><li>Choose Add to Home Screen</li><li>Tap Add</li></ol><p>Sync any offline marks first. The installed app may not see them.</p>';
    else how='<p>Open your browser menu, then choose Install app or Add to Home screen.</p>';
    box=document.createElement('div');box.className='tr-root';
    box.innerHTML='<div class="tr-dim"></div><div class="tr-card tr-sheet" role="dialog" aria-modal="true" aria-label="Install the app"><img src="assets/icon-192.png" alt=""><h3>Install JT Attendance</h3>'+how+'<div class="tr-row"><span></span><button class="tr-btn" data-a="no">'+(deferred?'Not now':'Close')+'</button>'+(deferred&&!inApp?'<button class="tr-btn go" data-a="yes">Install</button>':'')+'</div></div>';
    document.body.appendChild(box);
    box.addEventListener('click',function(e){
      if(e.target.closest('[data-a=yes]')){var d=deferred;deferred=null;set(LATER,String(Date.now()));endInstall();d.prompt()}
      else if(e.target.closest('[data-a=no]')||e.target.className==='tr-dim')closeInstall()});
  }

  document.addEventListener('keydown',function(e){if(e.key!=='Escape')return;if(root)finish();else closeInstall()});
  window.addEventListener('resize',place);window.addEventListener('scroll',place,{passive:true});

  var sheet=$id('moreSheet');
  [['Take the tour','li-user-check',function(){startTour(false)}],['Install app','li-maximize',showInstall]].forEach(function(x){
    if(x[0]==='Install app'&&installed())return;
    var b=document.createElement('button');b.type='button';b.className='sheet-row';
    b.innerHTML='<i class="li '+x[1]+'"></i><span>'+x[0]+'</span><em aria-hidden="true">›</em>';
    b.addEventListener('click',function(){$id('sheetBackdrop').click();setTimeout(x[2],300)});sheet.appendChild(b)});

  /* start once the app is unlocked and the loading screen has gone */
  var timer=setInterval(function(){
    var app=$id('appShell'),boot=$id('bootOverlay');if(!app||app.style.display!=='flex')return;
    if(boot){var c=getComputedStyle(boot);if(c.display!=='none'&&c.visibility!=='hidden'&&c.opacity!=='0')return}
    clearInterval(timer);setTimeout(function(){if(get(DONE))maybeInstall();else startTour(true)},600)},400);
})();
