const $=s=>document.querySelector(s),cid=location.pathname.split('/')[2],KEY='seat.'+cid;let info,me,seat=mem.get(KEY),timer,busy=false;
const say=m=>$('#msg').textContent=m||'',see=id=>{for(const s of ['join','wait','q','gone'])$('#'+s).hidden=s!==id},head=()=>({'X-Token':seat.token});
function text(){applyPrefs();$('#lang').value=prefs.lang;$('#for').replaceChildren(...[[30,'mins',30],[60,'mins',60],[120,'hrs',2],[240,'hrs',4]].map(([v,k,n])=>new Option(t(k,{n}),v,v===60,v===60)));
  $('#kchips').replaceChildren(...Object.keys(TEXT.en.k).filter(k=>k!==info?.target&&k!=='other').map(k=>{const b=document.createElement('button');b.textContent=smellName(k);b.onclick=()=>send('yes',k,'#kinds');return b}));if(me)paint()}
const left=()=>{if(!me?.question)return;const s=Math.max(0,Math.round(me.question.expires-Date.now()/1000));$('#left').textContent=t('vclose',{m:Math.floor(s/60)+':'+String(s%60).padStart(2,'0')})};setInterval(left,1000);
function paint(){const q=me.question;if(q){if($('#q').hidden){see('q');$('#kinds').hidden=true;navigator.vibrate?.(200)}
    $('#ask').textContent=q.card===null?t('vq',{k:smellName(info.target)}):t('q');$('#card').hidden=q.card===null;$('#card').className='card '+(q.card?'y':'n');$('#card').textContent=t(q.card?'cardyes':'cardno');$('#diff').hidden=q.card!==null;left();document.title='1 question for you';return}
  document.title='WhiffTrace: volunteer';if(!me.active){see('join');return}
  see('wait');const i=me.impact;$('#impact').textContent=i?say2(i):'';$('#w2').textContent=t(me.email_on?'vmailon':'vwait2');$('#mail').hidden=!info.email||me.email_on;
  if(info.email)$('#mailto').href=`mailto:${info.email}?subject=${encodeURIComponent('Join WhiffTrace')}&body=${encodeURIComponent('JOIN '+seat.code)}`}
const say2=i=>Math.round(i.before)===Math.round(i.after)?t('thanks'):t(i.after<i.before?'narrowed':'widened',{a:Math.round(i.before),b:Math.round(i.after)});
async function poll(){clearTimeout(timer);if(seat&&!busy)try{me=await api('/api/me',undefined,head());paint()}catch(e){if(/no longer valid/.test(e.message)){seat=null;mem.set(KEY,null);see('join')}else say(e.message)}if(seat)timer=setTimeout(poll,4000)}
async function send(answer,kind,btn){if(busy||!me?.question)return;busy=true;say();tell(btn,'');try{const r=await api('/api/me/answer',{check:me.question.id,answer,kind},head());say(t('thanks'));if(answer==='away'){seat=null;mem.set(KEY,null);see('gone')}}catch(e){tell(btn,e.message)}busy=false;poll()}
document.querySelectorAll('[data-a]').forEach(b=>b.onclick=()=>send(b.dataset.a,undefined,b));$('#diff').onclick=()=>$('#kinds').hidden=false;$('#lang').onchange=e=>{prefs.lang=e.target.value;text()};
let vmap=null,joining=false;
async function signUp(p){if(joining)return;joining=true;$('#go').disabled=true;try{if(!info.demo){p={lat:+(Math.round(p.lat/.005)*.005).toFixed(3),lon:+(Math.round(p.lon/.005)*.005).toFixed(3)}}seat=await api(`/api/cases/${cid}/volunteers`,{...p,minutes:+$('#for').value,lang:prefs.lang});mem.set(KEY,seat);tell('#go','');$('#vmap').hidden=true;await poll()}catch(e){tell('#go',e.message)}joining=false;$('#go').disabled=false}
// A plain map for when the phone gives no location. It shows nothing about the case.
function pickPlace(){$('#vmap').hidden=false;if(!vmap){vmap=L.map('vmap').setView([20,30],2);L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:18,attribution:'© OpenStreetMap contributors'}).addTo(vmap);
    vmap.on('click',e=>{if(vmap.getZoom()<12){vmap.setView(e.latlng,Math.min(14,vmap.getZoom()+5));tell('#go',t('zoomin'));return}const at=e.latlng.wrap();signUp({lat:at.lat,lon:at.lng})})}
  vmap.invalidateSize();$('#vmap').scrollIntoView({block:'nearest'})}
$('#go').onclick=async()=>{$('#go').disabled=true;say();tell('#go','');let p={};try{if(!info.demo)p=await where(m=>tell('#go',m))}catch(e){$('#go').disabled=false;tell('#go',e.location?e.message+' '+t('tapmap'):e.message);if(e.location)pickPlace();return}signUp(p)};
$('#leave').onclick=async()=>{try{await api('/api/me/leave',{},head());seat=null;mem.set(KEY,null);see('gone')}catch(e){tell('#leave',e.message)}};
document.addEventListener('visibilitychange',()=>document.hidden||poll());
(async()=>{wordmark($('.mark'));applyPrefs();try{info=await api('/api/join/'+cid);$('#practice').hidden=!info.demo;$('#priv').hidden=$('#mins').hidden=info.demo;text();seat?poll():see('join')}catch(e){say(e.message)}})();
