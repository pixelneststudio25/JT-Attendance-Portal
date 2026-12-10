(function(){
  /* ---- custom dropdowns: native <select> stays as the source of truth ---- */
  var back=document.createElement('div'),sheet=document.createElement('div'),cur=null,lastFocus=null;
  back.className='pick-backdrop';back.hidden=true;
  sheet.className='pick-sheet';sheet.hidden=true;sheet.setAttribute('role','dialog');sheet.setAttribute('aria-modal','true');
  document.body.appendChild(back);document.body.appendChild(sheet);
  var valDesc=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value');
  var idxDesc=Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'selectedIndex');
  function label(sel){var o=sel.options[sel.selectedIndex];return o?o.textContent:''}
  function enhance(sel){
    if(sel.dataset.dd)return;sel.dataset.dd='1';
    var btn=document.createElement('button');btn.type='button';
    btn.className=sel.className.replace('dd-native','')+' dd-trigger';
    btn.setAttribute('aria-haspopup','listbox');
    if(sel.id)btn.id=sel.id+'Btn';
    var txt=document.createElement('span');btn.appendChild(txt);
    sel.classList.add('dd-native');sel.parentNode.insertBefore(btn,sel);
    function sync(){txt.textContent=label(sel)||'Select';btn.classList.toggle('dd-empty',!valDesc.get.call(sel))}
    sync();
    Object.defineProperty(sel,'value',{get:function(){return valDesc.get.call(this)},set:function(v){valDesc.set.call(this,v);sync()}});
    Object.defineProperty(sel,'selectedIndex',{get:function(){return idxDesc.get.call(this)},set:function(v){idxDesc.set.call(this,v);sync()}});
    new MutationObserver(sync).observe(sel,{childList:true});
    sel.addEventListener('change',sync);
    btn.addEventListener('click',function(){open(sel,btn)});
  }
  function open(sel,btn){
    cur={sel:sel,btn:btn};lastFocus=btn;
    var lab=sel.id&&document.querySelector('label[for="'+sel.id+'"]');
    var html='<div class="pick-title">'+(lab?lab.textContent:'Choose')+'</div><div class="pick-list" role="listbox">';
    Array.prototype.forEach.call(sel.options,function(o,i){
      var s=i===sel.selectedIndex;
      html+='<button type="button" class="pick-opt" role="option" data-i="'+i+'" aria-selected="'+s+'">'+o.textContent+'</button>'});
    sheet.innerHTML=html+'</div>';sheet.hidden=false;back.hidden=false;
    requestAnimationFrame(function(){sheet.classList.add('show');back.classList.add('show');
      var s=sheet.querySelector('[aria-selected="true"]')||sheet.querySelector('.pick-opt');if(s){s.focus();s.scrollIntoView({block:'center'})}})}
  function close(){sheet.classList.remove('show');back.classList.remove('show');
    setTimeout(function(){sheet.hidden=true;back.hidden=true},230);if(lastFocus)lastFocus.focus();cur=null}
  sheet.addEventListener('click',function(e){var b=e.target.closest('.pick-opt');if(!b||!cur)return;
    var sel=cur.sel;idxDesc.set.call(sel,+b.dataset.i);sel.dispatchEvent(new Event('change',{bubbles:true}));
    sel.dispatchEvent(new Event('input',{bubbles:true}));close()});
  back.addEventListener('click',close);

  /* ---- custom date picker: replaces the native date input ---- */
  var MONTHS=['January','February','March','April','May','June','July','August','September','October','November','December'];
  var dpBack=document.createElement('div'),dpSheet=document.createElement('div'),dpCur=null,dpV=null;
  dpBack.className='pick-backdrop';dpBack.hidden=true;
  dpSheet.className='pick-sheet dp-sheet';dpSheet.hidden=true;dpSheet.setAttribute('role','dialog');dpSheet.setAttribute('aria-modal','true');dpSheet.setAttribute('aria-label','Choose a date');
  document.body.appendChild(dpBack);document.body.appendChild(dpSheet);
  var inDesc=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value');
  function pad(n){return (n<10?'0':'')+n}
  function iso(y,m,d){return y+'-'+pad(m+1)+'-'+pad(d)}
  function parseIso(s){var r=/^(\d{4})-(\d{2})-(\d{2})$/.exec(s||'');return r?{y:+r[1],m:+r[2]-1,d:+r[3]}:null}
  function today(){var n=new Date();return {y:n.getFullYear(),m:n.getMonth(),d:n.getDate()}}
  function fmt(s){var p=parseIso(s);return p?p.d+' '+MONTHS[p.m].slice(0,3)+' '+p.y:''}
  var CH_L='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>';
  var CH_R='<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>';
  var MIN_Y=1950;
  function enhanceDate(inp){
    if(inp.dataset.dp)return;inp.dataset.dp='1';
    var btn=document.createElement('button');btn.type='button';
    btn.className=inp.className.replace('dd-native','')+' dd-trigger dp-trigger';
    btn.setAttribute('aria-haspopup','dialog');
    if(inp.id)btn.id=inp.id+'Btn';
    var txt=document.createElement('span');btn.appendChild(txt);
    inp.classList.add('dd-native');inp.parentNode.insertBefore(btn,inp);
    function sync(){var f=fmt(inDesc.get.call(inp));txt.textContent=f||'Select date';btn.classList.toggle('dd-empty',!f)}
    sync();
    Object.defineProperty(inp,'value',{get:function(){return inDesc.get.call(this)},set:function(v){inDesc.set.call(this,v);sync()}});
    inp.addEventListener('change',sync);
    btn.addEventListener('click',function(){dpOpen(inp,btn)});
  }
  function dpRender(){
    var inp=dpCur.inp,sel=parseIso(inDesc.get.call(inp)),t=today(),maxIso=iso(t.y,t.m,t.d),v=dpV,h='';
    var canNext=!(v.y>t.y||(v.y===t.y&&v.m>=t.m)),canPrev=v.mode==='days'&&(v.y>MIN_Y||v.m>0);
    h+='<div class="cal-nav"><button type="button" class="cal-arrow" data-a="prev" aria-label="Previous month"'+(canPrev?'':' disabled')+'>'+CH_L+'</button>'
      +'<div class="dp-title"><button type="button" class="dp-chip'+(v.mode==='months'?' on':'')+'" data-a="months">'+MONTHS[v.m]+'</button>'
      +'<button type="button" class="dp-chip'+(v.mode==='years'?' on':'')+'" data-a="years">'+v.y+'</button></div>'
      +'<button type="button" class="cal-arrow" data-a="next" aria-label="Next month"'+(canNext&&v.mode==='days'?'':' disabled')+'>'+CH_R+'</button></div>';
    if(v.mode==='years'){
      h+='<div class="dp-grid dp-years">';
      for(var y=t.y;y>=MIN_Y;y--)h+='<button type="button" class="dp-cell'+(y===v.y?' sel':'')+'" data-y="'+y+'">'+y+'</button>';
      h+='</div>';
    }else if(v.mode==='months'){
      h+='<div class="dp-grid dp-months">';
      for(var m=0;m<12;m++){var off=v.y===t.y&&m>t.m;h+='<button type="button" class="dp-cell'+(m===v.m?' sel':'')+'" data-m="'+m+'"'+(off?' disabled':'')+'>'+MONTHS[m].slice(0,3)+'</button>'}
      h+='</div>';
    }else{
      h+='<div class="cal-dow"><span>Mo</span><span>Tu</span><span>We</span><span>Th</span><span>Fr</span><span>Sa</span><span>Su</span></div><div class="cal-grid">';
      var first=(new Date(v.y,v.m,1).getDay()+6)%7,n=new Date(v.y,v.m+1,0).getDate(),i,d;
      for(i=0;i<first;i++)h+='<span></span>';
      for(d=1;d<=n;d++){var s=iso(v.y,v.m,d),cls='cal-day'+(sel&&sel.y===v.y&&sel.m===v.m&&sel.d===d?' sel':'')+(s===maxIso?' today':'');
        h+='<button type="button" class="'+cls+'" data-date="'+s+'"'+(s>maxIso?' disabled':'')+'>'+d+'</button>'}
      h+='</div>';
    }
    h+='<div class="dp-foot"><button type="button" class="btn-secondary" data-a="today">Today</button></div>';
    dpSheet.innerHTML=h;
    var on=dpSheet.querySelector('.dp-cell.sel');if(on)on.scrollIntoView({block:'center'});
  }
  function dpOpen(inp,btn){
    var s=parseIso(inDesc.get.call(inp))||today();
    dpCur={inp:inp,btn:btn};dpV={y:s.y,m:s.m,mode:'days'};
    dpRender();dpSheet.hidden=false;dpBack.hidden=false;
    requestAnimationFrame(function(){dpSheet.classList.add('show');dpBack.classList.add('show')});
  }
  function dpClose(){dpSheet.classList.remove('show');dpBack.classList.remove('show');
    setTimeout(function(){dpSheet.hidden=true;dpBack.hidden=true},230);if(dpCur&&dpCur.btn)dpCur.btn.focus();dpCur=null}
  function dpPick(s){var inp=dpCur.inp;inp.value=s;inp.dispatchEvent(new Event('change',{bubbles:true}));inp.dispatchEvent(new Event('input',{bubbles:true}));dpClose()}
  dpSheet.addEventListener('click',function(e){
    if(!dpCur)return;var t=today(),b;
    if((b=e.target.closest('.cal-day'))){if(!b.disabled)dpPick(b.dataset.date);return}
    if((b=e.target.closest('[data-y]'))){dpV.y=+b.dataset.y;if(dpV.y===t.y&&dpV.m>t.m)dpV.m=t.m;dpV.mode='days';dpRender();return}
    if((b=e.target.closest('[data-m]'))){if(!b.disabled){dpV.m=+b.dataset.m;dpV.mode='days';dpRender()}return}
    b=e.target.closest('[data-a]');if(!b||b.disabled)return;
    var a=b.dataset.a;
    if(a==='prev'){dpV.m--;if(dpV.m<0){dpV.m=11;dpV.y--}dpRender()}
    else if(a==='next'){dpV.m++;if(dpV.m>11){dpV.m=0;dpV.y++}dpRender()}
    else if(a==='months'){dpV.mode=dpV.mode==='months'?'days':'months';dpRender()}
    else if(a==='years'){dpV.mode=dpV.mode==='years'?'days':'years';dpRender()}
    else if(a==='today')dpPick(iso(t.y,t.m,t.d));
  });
  dpBack.addEventListener('click',dpClose);
  window.__dpEsc=function(e){
    if(dpSheet.hidden)return false;
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();dpClose()}
    else if(e.key==='Tab')e.preventDefault();
    return true};

  document.addEventListener('keydown',function(e){
    if(window.__dpEsc&&window.__dpEsc(e))return;
    if(!sheet.hidden){
      var opts=Array.prototype.slice.call(sheet.querySelectorAll('.pick-opt')),i=opts.indexOf(document.activeElement);
      if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close()}
      else if(e.key==='ArrowDown'){e.preventDefault();(opts[i+1]||opts[0]).focus()}
      else if(e.key==='ArrowUp'){e.preventDefault();(opts[i-1]||opts[opts.length-1]).focus()}
      else if(e.key==='Tab'){e.preventDefault()}
      return}
    /* ---- modals: Escape closes top one, Tab stays inside ---- */
    var ov=document.querySelectorAll('.modal-overlay:not(.hidden)'),top=ov[ov.length-1];if(!top)return;
    if(e.key==='Escape'){var c=top.querySelector('.modal-close');if(c)c.click()}
    if(e.key==='Tab'){var f=top.querySelectorAll('button,input,select,textarea,[href]'),v=Array.prototype.filter.call(f,function(x){return x.offsetParent&&!x.disabled});
      if(!v.length)return;var a=v[0],z=v[v.length-1];
      if(e.shiftKey&&document.activeElement===a){e.preventDefault();z.focus()}else if(!e.shiftKey&&document.activeElement===z){e.preventDefault();a.focus()}}
  },true);
  /* ---- drag a modal's top area down to dismiss ---- */
  var y0=null,dy=0,mod=null,drag=false;
  document.addEventListener('touchstart',function(e){
    var h=e.target.closest('.modal-header');
    /* taps on Edit / Delete / Close must stay plain taps, never start a drag */
    if(!h||e.target.closest('button,a,input,select,textarea')){y0=null;return}
    mod=h.closest('.modal');y0=e.touches[0].clientY;dy=0;drag=false},{passive:true});
  document.addEventListener('touchmove',function(e){
    if(y0===null)return;
    dy=Math.max(0,e.touches[0].clientY-y0);
    if(!drag){if(dy<8)return;drag=true;mod.classList.add('dragging')}
    mod.style.transform='translateY('+dy+'px)'},{passive:true});
  function endDrag(allowClose){
    if(y0===null)return;
    if(drag){mod.classList.remove('dragging');mod.style.transform='';
      if(allowClose&&dy>90){var c=mod.querySelector('.modal-close');if(c)c.click()}}
    y0=null;drag=false;dy=0}
  document.addEventListener('touchend',function(){endDrag(true)});
  document.addEventListener('touchcancel',function(){endDrag(false)});
  function scan(root){
    root.querySelectorAll('select:not(.hist-native)').forEach(enhance);
    root.querySelectorAll('input[type="date"].form-input').forEach(enhanceDate)}
  function init(){scan(document);
    new MutationObserver(function(ms){ms.forEach(function(m){m.addedNodes.forEach(function(n){
      if(n.nodeType!==1)return;if(n.matches&&n.matches('select:not(.hist-native)'))enhance(n);
      if(n.matches&&n.matches('input[type="date"].form-input'))enhanceDate(n);scan(n)})})}).observe(document.body,{childList:true,subtree:true})}
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();