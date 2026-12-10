(function(){
  var sheet=document.getElementById('moreSheet'),back=document.getElementById('sheetBackdrop'),more=document.getElementById('moreBtn'),last=null;
  function open(){last=document.activeElement;sheet.hidden=false;back.hidden=false;sheet.style.transform='';
    requestAnimationFrame(function(){sheet.classList.add('show');back.classList.add('show')});
    var f=sheet.querySelector('.sheet-row');if(f)f.focus()}
  function close(){sheet.classList.remove('show');back.classList.remove('show');sheet.style.transform='';
    setTimeout(function(){sheet.hidden=true;back.hidden=true},260);if(last&&last.focus)last.focus()}
  more.addEventListener('click',open);back.addEventListener('click',close);
  document.addEventListener('keydown',function(e){if(e.key==='Escape'&&!sheet.hidden)close();
    if(e.key==='Tab'&&!sheet.hidden){var r=sheet.querySelectorAll('.sheet-row'),f=r[0],l=r[r.length-1];
      if(e.shiftKey&&document.activeElement===f){e.preventDefault();l.focus()}else if(!e.shiftKey&&document.activeElement===l){e.preventDefault();f.focus()}}});
  sheet.addEventListener('click',function(e){var b=e.target.closest('[data-go]');if(!b)return;close();navigateTo(b.dataset.go)});
  // drag down to dismiss
  var y0=null,dy=0;
  sheet.addEventListener('touchstart',function(e){y0=e.touches[0].clientY;dy=0;sheet.classList.add('drag')},{passive:true});
  sheet.addEventListener('touchmove',function(e){if(y0===null)return;dy=Math.max(0,e.touches[0].clientY-y0);sheet.style.transform='translateY('+dy+'px)'},{passive:true});
  sheet.addEventListener('touchend',function(){sheet.classList.remove('drag');if(dy>90)close();else sheet.style.transform='';y0=null});
  // Mark: go Home, focus search
  document.getElementById('markBtn').addEventListener('click',function(){
    navigateTo('pageHome');window.scrollTo({top:0,behavior:'smooth'});
    var s=document.getElementById('searchInput');if(s)setTimeout(function(){s.focus()},120)});
  // More shows as active on its own pages
  var own={pageOfferings:1,pageAnalytics:1,pageReports:1,pageSettings:1,pageFollowup:1},orig=navigateTo;
  navigateTo=function(id){orig(id);more.classList.toggle('active',!!own[id])};
})();