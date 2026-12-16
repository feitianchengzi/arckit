const tip = document.createElement('div');
tip.className = 'navigation-tooltip'; tip.role = 'tooltip'; tip.id = 'navigationTooltip'; tip.hidden = true; document.body.append(tip);
let timer;
const hide = () => { clearTimeout(timer); tip.hidden = true; };
for (const button of document.querySelectorAll('.sidebar .nav-item, .sidebar .profile-button')) {
  const label = button.getAttribute('title') || button.querySelector('strong')?.textContent || button.getAttribute('aria-label');
  button.removeAttribute('title'); button.setAttribute('aria-label', label);
  const show = () => { hide(); timer = setTimeout(() => { const r=button.getBoundingClientRect(); tip.textContent=label; tip.style.left=`${r.right+10}px`; tip.style.top=`${Math.min(r.top,innerHeight-40)}px`; tip.hidden=false; },300); };
  button.addEventListener('mouseenter',show); button.addEventListener('focus',show);
  for(const event of ['mouseleave','blur','click'])button.addEventListener(event,hide);
}
document.querySelector('.primary-nav')?.addEventListener('scroll',hide);
const toggle=document.getElementById('chatDetailsToggle');
const detailsClose=document.getElementById('chatDetailsClose');
let detailsDesktopOpen=true;
function details(open,focus=false) {
 if(innerWidth>1100)detailsDesktopOpen=open;
 if(open && innerWidth<=760)document.dispatchEvent(new Event('chat-sessions-close'));
 document.body.classList.toggle('chat-details-open',open);
 document.body.classList.toggle('chat-details-collapsed',!open);
 toggle.setAttribute('aria-expanded',String(open));
 if(open && (focus||innerWidth<=1100))detailsClose.focus();
 if(!open && focus)toggle.focus();
}
toggle.addEventListener('click',()=>{
 document.dispatchEvent(new Event('chat-details-reveal'));
 details(true,true);
});
detailsClose.addEventListener('click',()=>details(false,true));
document.addEventListener('chat-details-open',()=>details(true));
document.addEventListener('chat-details-close',()=>details(false));
document.addEventListener('keydown',e=>{
 if(e.key==='Escape'&&!e.defaultPrevented&&document.body.classList.contains('chat-active')&&
   document.body.classList.contains('chat-details-open')&&document.getElementById('chatDetailsPanel').contains(e.target)){
  e.preventDefault();
  details(false,true);
 }
});
matchMedia('(max-width:1100px)').addEventListener('change',()=>details(innerWidth>1100&&detailsDesktopOpen));
details(innerWidth>1100);
const handle=document.getElementById('chatDetailsResize'), view=document.getElementById('chatView');
let width=320, drag;
try { width=Number(localStorage.getItem('arcorbit.chat.detailsWidth'))||320; } catch {}
const applyWidth=value=>{width=Math.max(240,Math.min(480,value));view.style.setProperty('--chat-details-width',`${width}px`);handle.setAttribute('aria-valuenow',String(width));handle.setAttribute('aria-valuemin','240');handle.setAttribute('aria-valuemax','480');};
const saveWidth=()=>{try{localStorage.setItem('arcorbit.chat.detailsWidth',String(width));}catch{}};
applyWidth(width);
handle.addEventListener('pointerdown',e=>{if(e.button!==0)return;e.preventDefault();drag={x:e.clientX,width};handle.setPointerCapture(e.pointerId);});
handle.addEventListener('pointermove',e=>{if(drag)applyWidth(drag.width+drag.x-e.clientX);});
for(const event of ['pointerup','pointercancel','lostpointercapture'])handle.addEventListener(event,()=>{drag=null;saveWidth();});
handle.addEventListener('keydown',e=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();applyWidth(e.key==='Home'?240:e.key==='End'?480:width+(e.key==='ArrowLeft'?20:-20));saveWidth();});
