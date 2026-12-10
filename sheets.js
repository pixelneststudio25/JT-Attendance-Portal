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
    function sync(){txt.textContent=label(sel)||'Select'}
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
  document.addEventListener('keydown',function(e){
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
  function init(){document.querySelectorAll('select.form-input,select.sort-select,select.filter-select').forEach(enhance)}
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();