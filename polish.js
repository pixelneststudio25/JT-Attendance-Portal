(function(){
  var $=function(i){return document.getElementById(i)};
  document.body.dataset.page='pageHome';
  /* page tracking (counter strip only on Home) */
  var orig=navigateTo;navigateTo=function(id){orig(id);document.body.dataset.page=id;if(id==='pageFollowup'&&typeof loadFollowup==='function')loadFollowup()};
  /* haptics */
  var buzz=function(n){try{navigator.vibrate&&navigator.vibrate(n)}catch(e){}};
  document.addEventListener('click',function(e){if(e.target.closest('.pin-btn,.tab-mark'))buzz(8)});
  /* unlock animation: play when the lock screen hides */
  var ov=$('pinOverlay'),wasShown=!ov.classList.contains('hidden');
  new MutationObserver(function(){
    var shown=!ov.classList.contains('hidden');
    if(wasShown&&!shown&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
      var fx=document.createElement('div');fx.className='unlock-fx';
      fx.innerHTML='<svg viewBox="0 0 112 112" aria-hidden="true"><circle cx="56" cy="56" r="46"/><path d="M36 58l15 15 26-31"/></svg>';
      document.body.appendChild(fx);buzz([12,40,12]);
      fx.addEventListener('click',function(){fx.remove()});setTimeout(function(){fx.remove()},1700)}
    wasShown=shown}).observe(ov,{attributes:true,attributeFilter:['class']});
  /* wrong PIN: shake + buzz */
  var sub=$('pinSubText');
  new MutationObserver(function(){if(/incorrect|wrong|invalid|try again/i.test(sub.textContent)){
    var d=document.querySelector('.pin-dots');d.classList.remove('shake');void d.offsetWidth;d.classList.add('shake');buzz(60)}})
    .observe(sub,{childList:true,characterData:true,subtree:true});
  /* counters: roll up + total + both */
  var vals=['cnt1st','cnt2nd','cntComb'].map($);
  function roll(el,to){var from=+el.dataset.v||0;if(from===to&&el.textContent===String(to))return;el.dataset.v=to;if(from===to||matchMedia('(prefers-reduced-motion: reduce)').matches){el.textContent=to;return}
    var t0=performance.now();(function f(t){var p=Math.min(1,(t-t0)/450);el.textContent=Math.round(from+(to-from)*(1-Math.pow(1-p,3)));if(p<1)requestAnimationFrame(f)})(t0)}
  var busy=false;
  function refresh(){
    if(busy)return;var log=(typeof STATE!=='undefined'&&STATE.todayLog)||[],ids={},first={},second={},both=0;
    log.forEach(function(l){ids[l.id]=1;if(l.service==='First')first[l.id]=1;if(l.service==='Second')second[l.id]=1});
    Object.keys(first).forEach(function(k){if(second[k])both++});
    busy=true;roll($('heroTotal'),Object.keys(ids).length);roll($('cntBoth'),both);
    var comb=typeof STATE!=='undefined'&&STATE.dayType==='Combined';
    [vals[0].closest('.counter-item'),vals[1].closest('.counter-item'),$('bothItem')].forEach(function(n){n.style.display=comb?'none':''});
    vals[2].closest('.counter-item').style.display=comb?'':'none';
    var t=document.querySelector('#logCard .card-title');
    if(t){var c=document.getElementById('logCount');if(!c){c=document.createElement('span');c.id='logCount';c.className='log-count';t.appendChild(c)}
      var f=document.querySelector('#logCard .filter-btn.active'),k=f?f.dataset.filter:'All',n=k==='All'?log.length:log.filter(function(l){return l.service===k}).length;
      c.textContent=n?String(n):'';}
    busy=false}
  setInterval(refresh,1500);refresh();
  /* pull to refresh */
  var ptr=document.createElement('div');ptr.className='ptr';ptr.textContent='Refreshing…';document.body.appendChild(ptr);
  var y0=null,pull=0;
  document.addEventListener('touchstart',function(e){y0=window.scrollY===0&&!e.target.closest('.modal,.sheet,.pick-sheet')?e.touches[0].clientY:null;pull=0},{passive:true});
  document.addEventListener('touchmove',function(e){if(y0!==null)pull=e.touches[0].clientY-y0},{passive:true});
  document.addEventListener('touchend',function(){if(y0!==null&&pull>90){ptr.classList.add('show');buzz(10);
    Promise.resolve(typeof loadTodayLog==='function'&&loadTodayLog()).finally(function(){setTimeout(function(){ptr.classList.remove('show')},500)});
    var s=$('syncBtn');if(s)s.click()}y0=null});
  /* next-service line in empty states (Lagos time; services 7:30 and 9:30, Combined 8:30) */
  function nextService(){
    var n=new Date(new Date().toLocaleString('en-US',{timeZone:'Africa/Lagos'})),comb=typeof STATE!=='undefined'&&STATE.dayType==='Combined';
    var slots=comb?[[8,30,'Combined']]:[[7,30,'1st'],[9,30,'2nd']],dow=n.getDay(),m=n.getHours()*60+n.getMinutes();
    if(dow===0)for(var i=0;i<slots.length;i++){var t=slots[i][0]*60+slots[i][1];if(m<t-15){var d=t-m;return slots[i][2]+' service in '+(d>=60?Math.floor(d/60)+'h ':'')+d%60+'m'}}
    var days=dow===0?7:7-dow;return 'Next service: Sunday 7:30 AM, in '+days+(days===1?' day':' days')}
  function paintNext(){document.querySelectorAll('#pageHome .empty-state').forEach(function(e){
    var s=e.querySelector('.next-svc');if(!s){s=document.createElement('span');s.className='next-svc';e.appendChild(s)}
    var t=nextService();if(s.textContent!==t)s.textContent=t})}
  setInterval(paintNext,5000);paintNext();

  /* offline: register service worker, show a clear status banner */
  if('serviceWorker' in navigator)window.addEventListener('load',function(){navigator.serviceWorker.register('sw.js').catch(function(){})});
  var bn=document.createElement('div');bn.id='syncBanner';bn.className='sync-banner';bn.hidden=true;
  bn.innerHTML='<span id="syncBannerText"></span><button type="button" id="syncBannerBtn">Sync now</button>';document.body.appendChild(bn);
  $('syncBannerBtn').addEventListener('click',function(){var m=$('manualSyncBtn');if(m)m.click()});
  function paintBanner(){
    var n=(typeof STATE!=='undefined'&&STATE.offlineQueue)?STATE.offlineQueue.length:0,off=!navigator.onLine;
    var t=n?(n+(n===1?' record is':' records are')+' saved on this phone, waiting to sync'+(off?' (offline)':'')):(off?'Offline: new marks are saved on this phone and sync later':'');
    bn.hidden=!t;$('syncBannerText').textContent=t;$('syncBannerBtn').hidden=!n||off;bn.classList.toggle('warn',n>0)}
  setInterval(paintBanner,1200);window.addEventListener('online',paintBanner);window.addEventListener('offline',paintBanner);paintBanner();
  window.addEventListener('beforeunload',function(e){if(typeof STATE!=='undefined'&&STATE.offlineQueue&&STATE.offlineQueue.length){e.preventDefault();e.returnValue=''}});
})();