// Everything that moves over the map: the wind, and the trails that follow each answer back up it.
const Sky=(()=>{let map,cv,g,W=0,H=0,wind=null,on=true,bits=[],trail=null,raf=0,last=0,still=matchMedia('(prefers-reduced-motion:reduce)');
 const css=v=>getComputedStyle(document.documentElement).getPropertyValue(v).trim();let ink='#0f3b44',src='#8a1c5c';
 function size(){const r=cv.parentNode.getBoundingClientRect(),d=Math.min(2,devicePixelRatio||1);W=r.width;H=r.height;cv.width=W*d;cv.height=H*d;g.setTransform(d,0,0,d,0,0);seed();draw(performance.now())}
 function seed(){bits=Array.from({length:Math.min(90,Math.round(W*H/9000))},()=>({x:Math.random()*W,y:Math.random()*H,a:Math.random(),n:.6+Math.random()*.8}))}
 function pt(lat,lon){return map.latLngToContainerPoint([lat,lon])}
 function streaks(dt){if(!wind||!on)return;const a=wind.towards*Math.PI/180,v=16+Math.min(9,wind.speed)*13,ux=Math.sin(a),uy=-Math.cos(a);g.lineCap='round';g.lineWidth=1.6;g.strokeStyle=ink;
  for(const b of bits){b.x+=ux*v*b.n*dt;b.y+=uy*v*b.n*dt;b.a+=dt*.32;if(b.a>1||b.x<-60||b.x>W+60||b.y<-60||b.y>H+60){b.x=Math.random()*W;b.y=Math.random()*H;b.a=0}
   const l=(14+wind.speed*6)*b.n;g.globalAlpha=.34*Math.sin(Math.PI*b.a);g.beginPath();g.moveTo(b.x,b.y);g.lineTo(b.x-ux*l,b.y-uy*l);g.stroke()}g.globalAlpha=1}
 // One puff per answer, drifting backwards and widening. Overlap makes the colour build up.
 function trails(now){if(!trail)return;const T=trail,k=Math.max(0,Math.min(1,(now-T.t0)/T.ms)),age=still.matches?T.max:k*T.max;
  const one=pt(T.lat,T.lon),up=pt(T.lat+1/110.57,T.lon),px=Math.abs(one.y-up.y);
  for(const r of T.from){const p=T.paths[String(r.t)]||T.paths[Object.keys(T.paths)[0]];if(!p)continue;const o=pt(r.lat,r.lon),e=Math.min(age,p.length-1);
   g.strokeStyle=src;g.lineWidth=2;g.globalAlpha=.55;g.beginPath();g.moveTo(o.x,o.y);for(let i=1;i<=e;i++)g.lineTo(o.x-p[i][0]*px,o.y+p[i][1]*px);
   const i=Math.floor(e),f=e-i,q=p[Math.min(i+1,p.length-1)],x=p[i][0]+(q[0]-p[i][0])*f,y=p[i][1]+(q[1]-p[i][1])*f,w=p[i][2]+(q[2]-p[i][2])*f;g.lineTo(o.x-x*px,o.y+y*px);g.stroke();
   g.fillStyle=src;for(let j=1;j<=e;j++){g.globalAlpha=Math.min(.16,.05/p[j][2]);g.beginPath();g.arc(o.x-p[j][0]*px,o.y+p[j][1]*px,p[j][2]*px,0,7);g.fill()}
   if(k<1){g.globalAlpha=.9;g.lineWidth=2;g.beginPath();g.arc(o.x-x*px,o.y+y*px,w*px,0,7);g.stroke()}}
  g.globalAlpha=1;if(k>=1&&!T.done){T.done=true;T.end?.()}}
 function draw(now){g.clearRect(0,0,W,H);const dt=Math.min(.06,(now-last)/1000||0);last=now;trails(now);streaks(dt)}
 function loop(now){raf=0;if(now-last>=30)draw(now);if(!document.hidden&&(on&&wind&&!still.matches||trail&&!trail.done))raf=requestAnimationFrame(loop)}
 const go=()=>{if(!raf)raf=requestAnimationFrame(loop)};
 return{init(m){map=m;cv=document.querySelector('#sky');g=cv.getContext('2d');new ResizeObserver(()=>{size();go()}).observe(cv.parentNode);m.on('move zoom zoomend',()=>draw(performance.now()));document.addEventListener('visibilitychange',go)},
  look(){ink=css('--ink');src=css('--source');on=prefs.wind;draw(performance.now());go()},wind(w){wind=w;draw(performance.now());go()},
  trace(o,end){trail={...o,ms:4200,max:o.max||15,t0:performance.now(),end,done:false};go()},clear(){trail=null;if(g)draw(performance.now())},busy(){return!!trail&&!trail.done}}})();
