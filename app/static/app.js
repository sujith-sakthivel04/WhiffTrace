const HERE=document.currentScript.src,$=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
const map=L.map('map',{zoomControl:false}).setView([40.4,-79.92],11),shadeLayer=L.layerGroup().addTo(map),layer=L.layerGroup().addTo(map);L.control.zoom({position:'topleft'}).addTo(map);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:18,attribution:'© OpenStreetMap contributors, wind by Open-Meteo'}).addTo(map);Sky.init(map);
const TOWN=[[40.318,-80.027],[40.482,-79.813]];let cur=null,timer=null,fitted=null,busy=false,picking=false,hero=0;
let device=mem.get('device')||(crypto.randomUUID?.()||'tab-'+Math.random().toString(36).slice(2)+'xxxxxxxx');mem.set('device',device);
const owners=mem.get('owners',{}),ownerHead=()=>({'X-Owner':owners[cur.id]||''});
const say=m=>$('#msg').textContent=m||'',css=v=>getComputedStyle(document.documentElement).getPropertyValue(v).trim(),pct=v=>Math.round(v*100)+'%',clock=s=>new Date(s*1000).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
const tip=s=>Object.assign(document.createElement('span'),{textContent:s});
const row=(a,b)=>{const e=document.createElement('li'),s=document.createElement('strong');e.append(tip(a),s);s.textContent=b;return e};
function act(b,fn){$(b).addEventListener('click',async()=>{const e=$(b);if(e.disabled)return;e.disabled=true;say();tell(e,'');try{await fn(e)}catch(x){tell(e,x.cancel?'':x.message)}e.disabled=false;gates()})}
// When the phone cannot give a location, the person taps their place on the map instead.
let tap=null;const cancelled=()=>Object.assign(Error('cancelled'),{cancel:true});
function dropTap(){if(tap){const w=tap;tap=null;cap('');w.no(cancelled())}}
async function locate(btn){dropTap();const screen=hero,note=m=>tell(btn,m);
  try{const p=await where(note);if(screen!==hero)throw cancelled();note('');return p}catch(x){if(screen!==hero)throw cancelled();if(!x.location)throw x;
    note(x.message+' '+t('tapmap'));if(!cur)map.setView([20,30],2);cap(t('tapmap'));picking=false;return new Promise((ok,no)=>tap={no,ok:p=>{cap('');note('');ok(p)}})}}
function gates(){if(cur){$('#predict').disabled=!cur.best||cur.historical;$('#predwhy').textContent=cur.best?'':t(cur.status==='waiting_for_wind'?'needwind':'needlead');$('#blind').disabled=!cur.witnesses.available}}
function wipe(){layer.clearLayers();shadeLayer.clearLayers();Sky.clear();$('#caption').hidden=true}
function show(id){hero++;dropTap();$$('.note').forEach(n=>n.remove());for(const s of ['start','begin','case','more','game','real'])$('#'+s).hidden=s!==id;wipe();setWind(null);say();picking=false;stopReplay();if(id!=='case'){clearTimeout(timer);cur=null;fitted=null}$('aside').scrollTop=0}
function setWind(w){Sky.wind(w);$('#windtag').hidden=!w;if(w){$('#windtag svg').style.transform=`rotate(${+w.towards}deg)`;$('#windtag span').textContent=`${w.speed} m/s`}}
const dot=(p,o)=>L.circleMarker(p,{radius:8,color:css('--ink'),weight:2,fillOpacity:1,...o}).addTo(layer);
const answer=(p,yes,o={})=>dot(p,{fillColor:css(yes?'--smell':'--clear'),...o}),grey=(p,o={})=>dot(p,{radius:5.5,color:css('--panel'),weight:1.5,fillColor:css('--soft'),fillOpacity:.75,...o});
const badge=(p,txt,alt)=>L.marker(p,{icon:L.divIcon({className:'',html:`<div class="ask">${txt}</div>`,iconSize:[32,32]}),alt}).addTo(layer);
const pinned=(p,name,c,dir='right')=>L.circleMarker(p,{radius:10,color:css('--panel'),weight:3,fillColor:css(c),fillOpacity:1}).bindTooltip(tip(name),{permanent:true,direction:dir}).addTo(layer);
function shade(cells,lat,half=.25,k=1){shadeLayer.clearLayers();const a=half/110.57,o=half/(111.32*Math.cos(lat*Math.PI/180)),c=css('--source');for(const[x,y,p]of cells)L.rectangle([[x-a,y-o],[x+a,y+o]],{stroke:false,fillColor:c,fillOpacity:k*(.14+.62*p),interactive:false}).addTo(shadeLayer)}
function cap(s,ms){const c=$('#caption');c.textContent=s;c.hidden=!s;clearTimeout(cap.t);if(ms)cap.t=setTimeout(()=>c.hidden=true,ms)}

// ---- One case ----
// Dots that would sit on top of each other get one label with how many answers are there.
let counted=[],marks=[];
function counts(list){counted=list;marks.forEach(m=>layer.removeLayer(m));const groups=[];
  for(const r of list){const p=map.project([r.lat,r.lon]),g=groups.find(g=>g.p.distanceTo(p)<12);g?g.all.push(r):groups.push({p,at:[r.lat,r.lon],all:[r]})}
  marks=groups.filter(g=>g.all.length>1).map(g=>{const y=g.all.filter(r=>r.smell).length,n=g.all.length-y;
    return L.marker(g.at,{icon:L.divIcon({className:'',html:`<div class="count ${y&&n?'mixed':y?'y':'n'}">${g.all.length}</div>`,iconSize:[24,24]}),bubblingMouseEvents:true,keyboard:false}).bindTooltip(tip(t('dotsum',{y,n}))).addTo(layer)})}
map.on('zoomend',()=>{if(cur&&!$('#case').hidden)counts(counted)});
const HEAD={not_enough_evidence:'nolead',narrowing:'narrow',located:'lead',waiting_for_wind:'wind'};
function draw(c){
  if($('#case').hidden)show('case');const first=cur?.id!==c.id;cur=c;layer.clearLayers();if(!Sky.busy())Sky.clear();
  $('#live').hidden=c.demo||c.historical;$('#sim').hidden=!c.demo;$('#verdict').className='verdict '+(c.historical?'':c.status);$('#head').textContent=t(c.historical?'past':HEAD[c.status]);
  const out=[c.older&&`${c.older} older than six hours`,c.other_smell&&`${c.other_smell} about a different smell`].filter(Boolean);
  $('#detail').textContent=`${c.historical?'This shows the last result, as of '+new Date(c.as_of*1000).toLocaleString([],{dateStyle:'medium',timeStyle:'short'})+'. ':''}${c.message} ${c.best?`The area is ${Math.round(c.area_km2)} km², from ${c.used} answers.`:`${c.used} answers so far.`}${out.length?' Left out: '+out.join(', ')+'.':''}`;
  shade(c.cells,c.lat);
  const p=c.predictions.at(-1);if(p&&p.target>=c.now-1800)for(const[a,o]of p.points)L.circle([a,o],{radius:480,color:css('--clear'),weight:2,dashArray:'4 5',fill:false,interactive:false}).addTo(layer);
  for(const r of c.reports)answer([r.lat,r.lon],r.smell,r.used?{}:{fillOpacity:.25,opacity:.4}).bindTooltip(tip(`${r.smell?smellName(r.kind):'Clear'}, ${clock(r.t)}${r.used?'':' (not used)'}`));
  counts(c.reports);
  c.next.forEach((n,i)=>badge([n.lat,n.lon],i+1,'Useful place to ask '+(i+1)).on('click',()=>c.best?liveFuture(c,n):say('An answer from around here would help most. Once there is a lead, tap here to see what each answer would change.')).bindTooltip(tip(c.best?'What would an answer here change?':'An answer from here would help most')));
  for(const s of c.suspects)L.circleMarker([s.lat,s.lon],{radius:7,color:css('--ink'),weight:3,fillColor:css('--panel'),fillOpacity:1}).bindTooltip(tip(s.name)).addTo(layer);
  setWind(c.wind);$('#sus').hidden=!c.suspects.length;$('#sus ul').replaceChildren(...c.suspects.map(s=>row(s.name,pct(s.share))));
  $('#preds').replaceChildren(...c.predictions.map(p=>row('Sealed for '+clock(p.target),p.checked?`${p.matched} of ${p.checked} matched`:'Waiting')));
  $('#evidence').href=`/case/${c.id}/evidence`;$('#rep').hidden=c.reports.length<2;$('#pre').hidden=$('#str').hidden=c.historical;people(c.witnesses);
  if(first){map.fitBounds(c.demo?TOWN:L.latLng(c.lat,c.lon).toBounds(14000));fitted=c.id;history.replaceState(null,'','#'+c.id);invite(c);for(const d of $$('#case details'))d.open=false;$('#hours').hidden=true;$('#strtext').textContent='Pick a place to see the chance of smelling it over the next three hours.';beat();const m=mem.get('place');if(m&&!c.demo&&c.best&&!c.historical)street(m,true)}
  if(myPlace)house(myPlace);gates()}
let heard={};
function arrived(w){if(heard.id===cur.id){if(w.answered>heard.answered)say(t('newanswer'));else if(w.not_sure>heard.not_sure)say(t('notcounted'));else if(!w.waiting&&$('#msg').textContent===t('asked'))say()}
  heard={id:cur.id,answered:w.answered,not_sure:w.not_sure}}
function people(w){arrived(w);const mine=!!owners[cur.id];$('#vol').hidden=!mine||cur.historical;
  $('#asknow').hidden=!mine||cur.historical||!w.available;$('#readytext').textContent=w.available===1?t('readyone'):t('readymany',{n:w.available});
  $('#voltext').textContent=w.available?`${w.available} ${w.available===1?'volunteer is':'volunteers are'} reachable right now. The app picks the one whose answer should teach us most. They see only the question.`:w.recent?t('allrecent'):'Nobody is reachable right now. Invite someone below.';
  $('#score').replaceChildren(...(w.asked?[row('Asked',w.asked),row('Answered',w.answered),w.waiting?row('Waiting for a reply',w.waiting):'',w.no_reply?row('No reply, so the next person was asked',w.no_reply):'',w.not_sure?row('Not sure, or had left',w.not_sure):'',w.answered>=10?row('Our forecast error',w.ours):'',w.answered>=10?row('Error from simple guessing',w.simple):'']:[]));
  $('#scorenote').textContent=w.asked?`${w.answered<10?t('scorewait',{n:w.answered}):'We write down our forecast before asking. Lower error is better.'} Silence is never counted as “no smell”.`:''}
function invite(c){const u=`${location.origin}/v/${c.id}`;$('#invitetext').textContent=c.demo?'Scan this with your phone to play one of the neighbours. Your phone gets the next question.':'Neighbours who open this link agree to be asked. They do not see the map.';
  const q=qrcode(0,'M');q.addData(u);q.make();$('#qr').innerHTML=q.createSvgTag({cellSize:4,margin:0,scalable:true});$('#copyv').onclick=()=>copy(u)}
const copy=async u=>{try{await navigator.clipboard.writeText(u);say('Link copied.')}catch{say(u)}};
async function beat(){clearTimeout(timer);if(!cur)return;const id=cur.id;if(!document.hidden&&!busy&&$('#more').hidden)try{const p=await api(`/api/cases/${id}/pulse`);if(cur?.id===id&&!playing){if(p.reports!==cur.reports.length)draw(await api('/api/cases/'+id));else if(JSON.stringify(p.witnesses)!==JSON.stringify(cur.witnesses)){cur.witnesses=p.witnesses;people(p.witnesses);gates()}}}catch{}if(cur?.id===id)timer=setTimeout(beat,3000)}
document.addEventListener('visibilitychange',()=>document.hidden||beat());
const impact=i=>i.before&&i.after?Math.round(i.before)===Math.round(i.after)?t('thanks'):t(i.after<i.before?'narrowed':'widened',{a:Math.round(i.before),b:Math.round(i.after)}):!i.before&&i.after?t('firstlead'):t('thanks');
async function report(smell,kind,btn){const p=await locate(btn),d=await api(`/api/cases/${cur.id}/reports`,{...p,smell,kind:kind||cur.target,device});draw(d);say(impact(d.impact))}
const chips=(el,fn,skip)=>$(el).replaceChildren(...Object.keys(TEXT.en.k).filter(k=>k!==skip).map(k=>{const b=document.createElement('button');b.textContent=smellName(k);b.dataset.kind=k;b.onclick=()=>fn(k,b);return b}));
let kind=null,started=null;act('#new',async()=>{show('begin');kind=started=null;chips('#kinds',(k,b)=>{kind=k;tell('#go','');$$('#kinds button').forEach(x=>x.setAttribute('aria-pressed',x===b))})});
act('#go',async btn=>{if(!kind)throw Error(t('picksmell'));
  // If the case was made but the first answer failed, pressing again sends only the answer.
  if(started?.kind!==kind){const p=await locate(btn);tell(btn,t('starting'));const c=await api('/api/cases',{title:'Smell of '+TEXT.en.k[kind],kind,...p});owners[c.id]=c.owner;mem.set('owners',owners);started={id:c.id,kind,p}}
  const s=started;tell(btn,t('starting'));let d;try{d=await api(`/api/cases/${s.id}/reports`,{...s.p,smell:true,kind:s.kind,device})}
  catch(x){if(x.status!==429)throw Error(t('noreport')+' '+x.message);d=await api('/api/cases/'+s.id)}
  started=null;tell(btn,'');draw(d);$('#vol').open=true;say('Case started. Invite neighbours to answer.')});
act('#ryes',b=>report(true,undefined,b));act('#rno',b=>report(false,undefined,b));act('#rdiff',async()=>{chips('#rkinds',async k=>{tell('#rkinds','');try{await report(true,k,'#rkinds');$('#rkinds').hidden=true}catch(e){tell('#rkinds',e.cancel?'':e.message)}},cur.target);$('#rkinds').hidden=!$('#rkinds').hidden});
const seedOf=()=>{const s=new URLSearchParams(location.search).get('seed');return s&&/^\d{1,6}$/.test(s)?+s:null};
act('#demo',async()=>{const s=seedOf(),d=await api('/api/demo'+(s===null?'':'?seed='+s),{});owners[d.id]=d.owner;mem.set('owners',owners);draw(d)});
act('#ask',async()=>{busy=true;try{draw(await api(`/api/demo/${cur.id}/ask`,{}))}finally{busy=false}});
act('#reveal',async()=>{const r=await api(`/api/demo/${cur.id}/reveal`);pinned([r.lat,r.lon],`Hidden source, ${r.error_km} km from the best guess`,'--ink');say(cur.best?`The best guess is ${r.error_km} km from the hidden source.`:`There is no confident lead yet. The best guess so far is ${r.error_km} km off.`)});
async function askOne(){const r=await api(`/api/cases/${cur.id}/ask`,{n:1},ownerHead());cur.witnesses=r.witnesses;people(r.witnesses);say(t('asked'))}act('#blind',askOne);act('#now',askOne);
act('#predict',async()=>{draw(await api(`/api/cases/${cur.id}/predict`,{}));$('#pre').open=true;say('Prediction sealed. The dashed blue circles should smell it in one hour.')});act('#share',()=>copy(location.origin+'/#'+cur.id));

// ---- My street ----
let myPlace=null,homeMark=null;function house(p){myPlace=p;homeMark?.remove();homeMark=L.marker([p.lat,p.lon],{icon:L.divIcon({className:'',html:'<div class="home"></div>',iconSize:[34,34],iconAnchor:[17,41]}),alt:'Your place'}).addTo(layer)}
async function street(p,quiet){try{const d=await api(`/api/cases/${cur.id}/street`,p),h=d.hours,m=h.reduce((a,b)=>b.chance>a.chance?b:a);house(p);$('#str').open=true;$('#hours').hidden=false;
  $('#hours').replaceChildren(...h.map(x=>{const e=document.createElement('div'),i=document.createElement('i');i.style.height=Math.max(3,x.chance*74)+'px';e.append(pct(x.chance),i,x.t===h[0].t?'Now':clock(x.t).replace(/\s?[ap]m/i,''));return e}));
  $('#strtext').textContent=m.chance<.1?'Unlikely to reach this place in the next three hours.':`${m.chance<.4?'It might reach this place':'It will probably reach this place'}. The highest chance is ${pct(m.chance)}, ${m.t===h[0].t?'right now':'around '+clock(m.t)}.`}catch(e){if(!quiet)throw e}}
act('#pick',async()=>{dropTap();picking=true;cap('Tap your street on the map.')});act('#here',async b=>{const p=await locate(b);if(!cur.demo)mem.set('place',p);await street(p)});
map.on('click',async e=>{if(tap){
    if(map.getZoom()<12){map.setView(e.latlng,Math.min(14,map.getZoom()+5));cap(t('zoomin'));return}
    const w=tap,at=e.latlng.wrap();tap=null;return w.ok({lat:+at.lat.toFixed(3),lon:+at.lng.toFixed(3)})}
  if(!picking||!cur)return;picking=false;cap('');say();const p={lat:+e.latlng.lat.toFixed(3),lon:+e.latlng.lng.toFixed(3)};if(!cur.demo)mem.set('place',p);try{await street(p)}catch(x){tell('#pick',x.message)}});

// ---- Replay ----
let film=null,playing=null;function stopReplay(){clearInterval(playing);playing=null;$('#runrep').textContent='Play'}
async function loadFilm(){if(film?.id===cur.id&&film.n===cur.reports.length)return;const d=await api(`/api/cases/${cur.id}/replay`);film={id:cur.id,n:cur.reports.length,f:d.frames};$('#slide').max=film.f.length-1;$('#slide').value=film.f.length-1;graph(film.f.length-1)}
function graph(k){const f=film.f,m=Math.log(620),x=i=>f.length<2?350:10+i*340/(f.length-1),y=a=>66-Math.log(Math.max(1,a))/m*58,s=f.map((q,i)=>`${x(i)},${y(q.area_km2)}`).join(' ');$('#graph').innerHTML=`<polygon points="${x(0)},72 ${s} ${x(f.length-1)},72" fill="var(--well)"/><polyline points="${s}" fill="none" stroke="var(--source)" stroke-width="3" vector-effect="non-scaling-stroke"/><line x1="${x(k)}" x2="${x(k)}" y1="2" y2="72" stroke="var(--ink)" stroke-width="2" vector-effect="non-scaling-stroke"/>`;
  $('#slidetext').textContent=`After ${f[k].n} answers: ${f[k].status==='not_enough_evidence'?'not enough evidence, so no area is shown.':`${Math.round(f[k].area_km2)} km² left to search.`}`}
function frame(k){const f=film.f[k];$('#slide').value=k;graph(k);layer.clearLayers();shade(f.cells,cur.lat);const used=cur.reports.filter(r=>r.used),old=k?film.f[k-1].n:0;used.slice(0,f.n).forEach((r,i)=>answer([r.lat,r.lon],r.smell,i>=old?{radius:12,weight:4}:{}));counts(used.slice(0,f.n));if(myPlace)house(myPlace)}
$('#rep').addEventListener('toggle',()=>{if($('#rep').open)loadFilm().catch(e=>tell('#runrep',e.message));else if(cur){stopReplay();draw(cur)}});$('#slide').oninput=e=>{stopReplay();film&&frame(+e.target.value)};
act('#runrep',async()=>{if(playing)return stopReplay();await loadFilm();let k=0;frame(0);playing=setInterval(()=>{if(++k>=film.f.length){stopReplay();return}frame(k)},1100);$('#runrep').textContent='Stop'});

// ---- Follow the wind back ----
function traceFrom(reports,paths,lat,lon,done){const from=reports.filter(r=>r.smell);cap('Each yellow answer is followed back up the wind…');Sky.trace({from,paths,lat,lon},()=>{cap(done,9000)})}
act('#trace',async()=>{if(!cur.reports.some(r=>r.smell&&r.used))throw Error('Nobody has smelled it yet, so there is nothing to follow.');shadeLayer.clearLayers();traceFrom(cur.reports.filter(r=>r.used),cur.paths,cur.lat,cur.lon,'Look where the trails overlap. The clear answers then rule places out.');setTimeout(()=>cur&&shade(cur.cells,cur.lat),4300)});

// ---- One more person: two possible futures ----
const H=p=>p<=0||p>=1?0:-(p*Math.log2(p)+(1-p)*Math.log2(1-p)),info=f=>H(f.before.support)-f.p_yes*H(f.yes.support)-(1-f.p_yes)*H(f.no.support);
const FAIL=38,GOOD=[36,18,7,4,35,21,38];let more={seed:36,data:null,who:'you',k:'before',shown:false};
function futureSay(f,k){const d=Math.round((f[k].support-f.before.support)*100);if(k==='before')return `We expect a yes from here ${pct(f.p_yes)} of the time. Compare both replies.`;
  return `${Math.abs(d)<3?'This reply would barely change the picture.':d>0?'This reply would back the current lead.':'This reply would weaken the current lead.'} The best guess would move ${f[k].moved_km.toFixed(1)} km, and the area would go from ${Math.round(f.before.area_km2)} to ${Math.round(f[k].area_km2)} km².`}
function lead(centre,v){L.circle(centre,{radius:2000,color:css('--ink'),weight:3,dashArray:'8 7',fill:false,interactive:false}).addTo(layer);if(v.moved_km>.1)L.polyline([centre,v.best],{color:css('--ink'),weight:3,dashArray:'2 6',interactive:false}).addTo(layer);L.circleMarker(v.best,{radius:7,color:css('--panel'),weight:3,fillColor:css('--source'),fillOpacity:1,interactive:false}).addTo(layer)}
function panel(f,k){$('#fut').hidden=false;$('#sup').textContent=pct(f[k].support);$('#supb').style.width=pct(f[k].support);$('#supm').style.left=pct(f.before.support);$('#say2').textContent=futureSay(f,k);$$('#ans button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.k===k));$$('#who button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.who===more.who))}
const knownPts=d=>d.known.map(p=>({smell:p.smell,lat:d.people[p.i][0],lon:d.people[p.i][1],t:0}));
function drawMore(){const d=more.data,f=d[more.who],k=more.k,v=f?f[k]:d.start.before,known=new Map(d.known.map(p=>[p.i,p.smell]));layer.clearLayers();setWind(d.wind);shade(v.cells,40.4);lead(d.start.centre,v);
  d.people.forEach((p,i)=>{const kn=known.has(i),here=f&&f.i===i;if(here){k==='before'?badge(p,'?','Person being asked'):answer(p,k==='yes',{radius:13,weight:5});return}
    if(kn)answer(p,known.get(i));else{const m=grey(p,{fillOpacity:more.shown?.25:.75});if(!more.shown)m.on('click',()=>pickMore(i))}});
  if(more.shown)pinned(d.source,'Hidden source','--ink');if(f)panel(f,k)}
async function loadMore(seed){show('more');more={seed,data:null,who:'you',k:'before',shown:false};map.fitBounds(TOWN);for(const s of ['#fut','#rev','#out','#mback'])$(s).hidden=true;for(const s of ['#mt','#mnote','#mnew','#mfail','#who','#mtrace'])$(s).hidden=false;
  $('#mnote').textContent='Simulated people and wind, from cases picked because the first 14 answers give a usable lead. The dashed circle has a 2 km radius and never moves. The percentage is what the model believes. It is not a safety or accuracy rating.';
  $('#mh').textContent='14 people have answered. You can ask one more. Who could change this map?';say('Setting up the case…');const d=await api('/api/one-more',{seed});if(more.seed!==seed||$('#more').hidden)return;more.data=d;say();drawMore()}
async function pickMore(i){if(busy)return;busy=true;Sky.clear();cap('');say('Working out both futures…');try{const d=await api('/api/one-more',{seed:more.seed,pick:i});more.data=d;more.who='you';more.k='before';say();$('#mt').hidden=true;$('#rev').hidden=false;drawMore();const r=info(d.you)/Math.max(info(d.app),1e-6);
  $('#say2').textContent=d.you.i===d.app.i?'You picked the same person as the app. Try both replies.':`Your question tests the lead ${r>=1.05?'even better than':r>=.95?'as well as':'about '+Math.round(r*100)+'% as well as'} the app's. Try both replies.`;if(innerWidth<=800)$('#fut').scrollIntoView({block:'start'})}catch(e){say(e.message)}busy=false}
$$('#ans button').forEach(b=>b.onclick=()=>{more.k=b.dataset.k;more.live?more.live():drawMore()});$$('#who button').forEach(b=>b.onclick=()=>{more.who=b.dataset.who;if(more.shown)more.k=more.data.answers[more.who]?'yes':'no';drawMore()});
act('#rev',async()=>{const d=await api('/api/one-more',{seed:more.seed,pick:more.data.you.i,reveal:true});more.data=d;more.shown=true;more.k=d.answers[more.who]?'yes':'no';$('#rev').hidden=true;drawMore();const a=d.answers.app,f=d.app,up=(a?f.yes:f.no).support>f.before.support,right=d.lead_error_km<=2,o=$('#out'),h=document.createElement('h2'),p=document.createElement('p');o.hidden=false;
  h.textContent=`The lead was ${d.lead_error_km} km from the source.`;p.textContent=`Your person said ${d.answers.you?'yes':'no'}. The app's person said ${a?'yes':'no'}, which ${up?'backed':'weakened'} the lead. ${up===right?'That pointed the right way.':up?'That was misleading: the lead was wrong. One reply is never proof.':'That was misleading: the lead was good. People and wind are noisy, so one reply is never proof.'}`;o.replaceChildren(h,p)});
act('#more1',()=>loadMore(36));act('#mnew',()=>loadMore(GOOD[(GOOD.indexOf(more.seed)+1)%GOOD.length]));act('#mfail',()=>loadMore(FAIL));act('#mtrace',async()=>{const d=more.data;if(d){shadeLayer.clearLayers();traceFrom(knownPts(d),{0:d.path},40.4,-79.92,'Look where the trails overlap. The clear answers then rule places out.');setTimeout(()=>more.data===d&&!$('#more').hidden&&shade((d[more.who]?d[more.who][more.k]:d.start.before).cells,40.4),4300)}});
async function liveFuture(c,n){if(busy)return;busy=true;say('Working out both futures…');try{const f=await api(`/api/cases/${c.id}/futures?lat=${n.lat}&lon=${n.lon}`);clearTimeout(timer);show('more');more={who:'you',k:'before',shown:false};$('#mh').textContent='What would an answer from here change?';for(const s of ['#mt','#rev','#out','#mnew','#mfail','#who','#mtrace'])$(s).hidden=true;$('#mback').hidden=false;$('#mnote').textContent='Possible replies only. Nothing has been asked. The percentage is what the model believes. It is not a safety or accuracy rating.';setWind(c.wind);
  more.live=()=>{const v=f[more.k];layer.clearLayers();shade(v.cells,c.lat);lead(f.centre,v);for(const r of c.reports)if(r.used)answer([r.lat,r.lon],r.smell);more.k==='before'?badge(f.spot,'?','Place being tested'):answer(f.spot,more.k==='yes',{radius:13,weight:5});panel(f,more.k)};more.live();$('#mback').onclick=()=>draw(c)}catch(e){say(e.message)}busy=false}

// ---- Six questions ----
let game={seed:0,picks:[]};async function play(fresh){if(fresh!==undefined){show('game');game={seed:fresh,picks:[]};map.fitBounds(TOWN);$('#gs').replaceChildren()}
  const g=await api('/api/challenge',game);if($('#game').hidden)return;layer.clearLayers();setWind(g.wind);const seen=new Map([...g.start,...g.picks].map(p=>[p.i,p.smell])),mine=new Set(g.picks.map(p=>p.i)),done=!!g.you;$('#gt').hidden=done;
  g.people.forEach((p,i)=>{if(seen.has(i))return answer(p,seen.get(i),mine.has(i)?{radius:11,weight:4}:{});const m=grey(p,{fillOpacity:done?.25:.75});if(!done)m.on('click',async()=>{if(busy)return;busy=true;say();game.picks.push(i);try{await play()}catch(e){game.picks.pop();say(e.message)}busy=false})});
  if(!done){$('#gh').textContent='Find the hidden source';$('#gs').replaceChildren(Object.assign(document.createElement('div'),{className:'num',textContent:g.left}),tip(g.left===1?'question left':'questions left'));return}
  const y=g.you.error_km,a=g.app.error_km;$('#gh').textContent=a<y?'The app got closer':a>y?'You beat the app':"It's a tie";$('#gs').replaceChildren(row('You',y+' km off'),row('App',a+' km off'));
  g.app.picks.forEach((p,n)=>badge(g.people[p.i],n+1,'App question '+(n+1)));pinned(g.you.guess,'Your guess','--clear');pinned(g.app.guess,'App guess','--source','left');pinned(g.source,'Hidden source','--ink');if(innerWidth<=800)$('#gh').scrollIntoView()}
const dice=()=>Math.floor(Math.random()*1e6);act('#play',()=>play(seedOf()??dice()));act('#again',()=>play(dice()));act('#same',()=>play(game.seed));
act('#proof',async()=>{const d=await api(new URL('pittsburgh.json',HERE).href);show('real');map.setView([40.37,-79.9],11);shade(d.cells,40.4,.5);for(const[n,p]of Object.entries(d.plants))pinned(p,n,'--ink');pinned(d.best,'Best match','--source','left');$('#realnum').textContent=d.error_km+' km';$('#realtext').textContent=`from the Clairton Coke Works. That is where the method landed when given ${d.reports.toLocaleString('en')} real reports from 2021 to 2026 and no plant locations.`});

// ---- Home, settings, start-up ----
async function welcome(){show('start');history.replaceState(null,'',location.pathname+location.search);map.fitBounds(TOWN);const me=hero;try{const d=await api('/api/one-more',{seed:36});if(hero!==me)return;setWind(d.wind);d.people.forEach((p,i)=>{const k=d.known.find(q=>q.i===i);if(k)answer(p,k.smell,{interactive:false});else grey(p,{interactive:false,fillOpacity:.4})});setTimeout(()=>{if(hero!==me)return;Sky.trace({from:knownPts(d).filter(r=>r.smell),paths:{0:d.path},lat:40.4,lon:-79.92},()=>hero===me&&shade(d.start.before.cells,40.4))},700)}catch{}}
$('#home').onclick=welcome;$('#gear').onclick=()=>{$('#slang').value=prefs.lang;$('#stheme').value=prefs.theme;$('#slarge').checked=prefs.large;$('#swind').checked=prefs.wind;const p=mem.get('place');$('#splace').textContent=p?'Your place is saved on this device only.':'No place saved.';$('#sforget').hidden=!p;$('#settings').showModal()};
function restyle(){applyPrefs();Sky.look();if(cur)draw(cur);else if(!$('#more').hidden)more.live?more.live():more.data&&drawMore();else if(!$('#start').hidden)welcome();else if(!$('#real').hidden)$('#proof').click();else if(!$('#game').hidden)play()}
$('#slang').onchange=e=>{prefs.lang=e.target.value;restyle()};$('#stheme').onchange=e=>{prefs.theme=e.target.value;restyle()};$('#slarge').onchange=e=>{prefs.large=e.target.checked;restyle()};$('#swind').onchange=e=>{prefs.wind=e.target.checked;applyPrefs();Sky.look()};$('#sforget').onclick=()=>{mem.set('place',null);myPlace=null;homeMark?.remove();$('#splace').textContent='No place saved.';$('#sforget').hidden=true};$('#sclose').onclick=()=>$('#settings').close();
matchMedia('(prefers-color-scheme:dark)').addEventListener('change',()=>prefs.theme==='auto'&&restyle());
async function openHash(){const id=location.hash.slice(1);if(id.length<2||cur?.id===id&&!$('#case').hidden)return;
  try{const c=await api('/api/cases/'+encodeURIComponent(id));if(location.hash.slice(1)!==id)return;stopReplay();show('case');cur=fitted=null;draw(c)}catch(e){welcome();say(e.message)}}
addEventListener('hashchange',openHash);
wordmark($('#home'));applyPrefs();Sky.look();if(location.hash.length>2)openHash();else welcome();
