(function(){
  var $=function(i){return document.getElementById(i)};
  document.body.dataset.page='pageHome';
  /* page tracking (counter strip only on Home) */
  var orig=navigateTo;navigateTo=function(id){orig(id);document.body.dataset.page=id};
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
      fx.addEventListener('click',function(){fx.remove()});setTimeout(function(){fx.remove()},1000)}
    wasShown=shown}).observe(ov,{attributes:true,attributeFilter:['class']});
  /* wrong PIN: shake + buzz */
  var sub=$('pinSubText');
  new MutationObserver(function(){if(/incorrect|wrong|invalid|try again/i.test(sub.textContent)){
    var d=document.querySelector('.pin-dots');d.classList.remove('shake');void d.offsetWidth;d.classList.add('shake');buzz(60)}})
    .observe(sub,{childList:true,characterData:true,subtree:true});
  /* counters: roll up + total + both */
  var vals=['cnt1st','cnt2nd','cntComb'].map($);
  function roll(el,to){var from=+el.dataset.v||0;el.dataset.v=to;if(from===to||matchMedia('(prefers-reduced-motion: reduce)').matches){el.textContent=to;return}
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
    busy=false}
  var tgt=$('counterStrip');
  new MutationObserver(function(){if(!busy)refresh()}).observe(tgt,{childList:true,characterData:true,subtree:true});
  setInterval(refresh,1500);refresh();
  /* pull to refresh */
  var ptr=document.createElement('div');ptr.className='ptr';ptr.textContent='Refreshing…';document.body.appendChild(ptr);
  var y0=null,pull=0;
  document.addEventListener('touchstart',function(e){y0=window.scrollY===0&&!e.target.closest('.modal,.sheet,.pick-sheet')?e.touches[0].clientY:null;pull=0},{passive:true});
  document.addEventListener('touchmove',function(e){if(y0!==null)pull=e.touches[0].clientY-y0},{passive:true});
  document.addEventListener('touchend',function(){if(y0!==null&&pull>90){ptr.classList.add('show');buzz(10);
    Promise.resolve(typeof loadTodayLog==='function'&&loadTodayLog()).finally(function(){setTimeout(function(){ptr.classList.remove('show')},500)});
    var s=$('syncBtn');if(s)s.click()}y0=null});
})();