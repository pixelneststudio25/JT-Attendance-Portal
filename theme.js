(function(){
  var KEY='jt_theme';
  function pref(){try{return localStorage.getItem(KEY)||'auto'}catch(e){return 'auto'}}
  function resolve(p){return p==='auto'?(matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'):p}
  function apply(){var t=resolve(pref());document.documentElement.dataset.theme=t;
    var m=document.querySelector('meta[name="theme-color"]');if(m)m.content=t==='light'?'#F2EEE6':'#1C1B19';
    document.querySelectorAll('.seg3 button').forEach(function(b){b.setAttribute('aria-pressed',String(b.dataset.theme===pref()))})}
  window.JTTheme={toggle:function(){try{localStorage.setItem(KEY,document.documentElement.dataset.theme==='light'?'dark':'light')}catch(x){}apply()}};
  document.addEventListener('click',function(e){if(e.target.closest('.theme-btn'))JTTheme.toggle()});
  apply();matchMedia('(prefers-color-scheme: light)').addEventListener('change',apply);
  document.addEventListener('click',function(e){var b=e.target.closest('.seg3 button');if(!b)return;
    try{localStorage.setItem(KEY,b.dataset.theme)}catch(x){}apply()});
  document.addEventListener('DOMContentLoaded',function(){apply();
    var h=+new Date().toLocaleString('en-GB',{hour:'numeric',hour12:false,timeZone:'Africa/Lagos'});
    var t=document.querySelector('.pin-title');if(t)t.textContent=h<12?'Good morning':h<17?'Good afternoon':'Good evening'})
})();