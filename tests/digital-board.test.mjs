import test from 'node:test';
import assert from 'node:assert/strict';
import {Window} from 'happy-dom';
import {traditionalDevice,resolveVisualMode} from '../web/visual-mode.js';
import {starterWorkspace,clone,animatedPlayer,animatedBall,passFlightRoute,pointAlong,sampledRoute} from '../web/model.js';
import {fieldSVG,updateAnimation,routePath,project,displayColor} from '../web/field.js';
import {feedbackProgress,createRouteFeedback} from '../web/digital-routes.js';
import {createDigitalBoard} from '../web/digital-board.js';

test('phones and iPads stay traditional including desktop-site iPad with a mouse; desktops keep their choice',()=>{
  for(const device of [
    {userAgent:'Mozilla iPhone'}, {userAgent:'Android 15'}, {userAgent:'Mozilla iPad'},
    {userAgent:'Macintosh Intel Mac OS X',platform:'MacIntel',maxTouchPoints:5,coarse:false,noHover:false},
    {mobile:true}, {coarse:true,noHover:true}
  ]){assert.equal(traditionalDevice(device),true);assert.equal(resolveVisualMode('digital',traditionalDevice(device)),'traditional');}
  assert.equal(traditionalDevice({platform:'MacIntel',maxTouchPoints:0}),false);
  assert.equal(traditionalDevice({platform:'Win32',maxTouchPoints:10,coarse:false,noHover:false}),false);
  assert.equal(resolveVisualMode('digital',false),'digital');assert.equal(resolveVisualMode(null,false),'traditional');
});

test('block-only players follow their route; optional blocks do not change playback',()=>{
  const play=clone(starterWorkspace().plays[0]), route=play.routes.find(r=>r.kind==='block'), player=play.players.find(p=>p.id===route.playerId);
  assert.deepEqual(animatedPlayer(play,player,route.delay+route.duration),route.points.at(-1));
  route.optional=true;assert.deepEqual(animatedPlayer(play,player,10),{x:player.x,y:player.y});
});

test('drawn passing bends, release and catch share the same path across playback and scrubbing',()=>{
  const play=clone(starterWorkspace().plays[0]), holder=play.players.find(p=>p.id===play.ball.holderId);
  play.routes.push({id:'bent-pass',playerId:holder.id,kind:'pass',points:[{x:holder.x,y:holder.y},{x:20,y:15},{x:70,y:35}],smooth:true,optional:false,color:'#ffffff',endCap:'arrow',delay:0,duration:4});
  const before=JSON.stringify(play),flight=passFlightRoute(play), t=(play.ball.passAt+play.ball.arriveAt)/2;
  assert.deepEqual(flight.points[0],animatedPlayer(play,holder,play.ball.passAt));
  assert.deepEqual(flight.points.at(-1),animatedPlayer(play,play.players.find(p=>p.id===play.ball.receiverId),play.ball.arriveAt));
  assert.deepEqual(animatedBall(play,t),pointAlong(sampledRoute(flight),.5));
  const win=new Window();win.document.body.innerHTML=fieldSVG(play);const svg=win.document.querySelector('svg');
  updateAnimation(svg,play,t);assert.equal(svg.querySelector('[data-route="bent-pass"] .route-stroke').getAttribute('d'),routePath(flight));
  updateAnimation(svg,play,0);assert.equal(svg.querySelector('[data-route="bent-pass"] .route-stroke').getAttribute('d'),routePath(play.routes.at(-1)));
  assert.equal(JSON.stringify(play),before);win.happyDOM.abort();
});

test('preview masks temporarily hide digital route and zone decorations',()=>{
  const win=new Window(),play=clone(starterWorkspace().plays[0]);
  play.zones=[{id:'masked-zone',x:50,y:35,rx:10,ry:8,color:'#888888',label:'Zone'}];
  const before=JSON.stringify(play),route=play.routes[0];
  win.document.body.innerHTML=fieldSVG(play);
  const feedback=createRouteFeedback(win.document.querySelector('svg'),play);
  try{
    const routeNode=feedback.layer.querySelector(`[data-feedback-route="${route.id}"]`),zoneNode=feedback.layer.querySelector('[data-feedback-zone="masked-zone"]');
    feedback.update({play,time:0,presentationMask:{routeIds:[route.id],zoneIds:['masked-zone']}});
    assert.equal(routeNode.style.display,'none');assert.equal(zoneNode.style.display,'none');
    feedback.update({play,time:0});
    assert.equal(routeNode.style.display,'');assert.equal(zoneNode.style.display,'');
    assert.equal(JSON.stringify(play),before);
  }finally{feedback.destroy();win.happyDOM.abort();}
});

test('route light, blocking pulse and zones are deterministic at the playback time and do not mutate the play',()=>{
  const play=clone(starterWorkspace().plays[0]), before=JSON.stringify(play), route=play.routes.find(r=>r.kind==='block');
  assert.equal(feedbackProgress(play,route,route.delay+route.duration/2).progress,.5);
  assert.equal(feedbackProgress(play,route,route.delay+route.duration).impact,1);
  assert.equal(feedbackProgress(play,route,route.delay+route.duration+1).impact,0);
  const win=new Window();win.document.body.innerHTML=fieldSVG(play);const svg=win.document.querySelector('svg'), player=svg.querySelector('[data-player]');
  const feedback=createRouteFeedback(svg,play);feedback.update({play,time:1,animated:true});const first=feedback.layer.outerHTML;
  for(const ring of feedback.layer.querySelectorAll('circle'))assert.ok(Number(ring.getAttribute('r'))>=0,'a hidden pre-catch ring must still have valid SVG geometry');
  feedback.update({play,time:4,animated:true});feedback.update({play,time:1,animated:true});assert.equal(feedback.layer.outerHTML,first);
  assert.equal(svg.querySelector('[data-player]'),player);assert.equal(JSON.stringify(play),before);feedback.destroy();assert.equal(svg.querySelector('.digital-decoration'),null);win.happyDOM.abort();
});

test('selection and rehearsal cues use route ownership, model positions and the scrubbed time in both themes',async()=>{
  const win=new Window(),play=starterWorkspace().plays[0],route=play.routes[0];
  win.document.body.innerHTML=fieldSVG(play);
  const svg=win.document.querySelector('svg'),feedback=createRouteFeedback(svg,play);
  const paint=(time,extra={})=>feedback.update({play,time,rehearsal:true,...extra});
  const cue=()=>svg.querySelector('[data-ball-cue]');
  const location=(id,time)=>{const p=project(animatedPlayer(play,play.players.find(p=>p.id===id),time));return `translate(${p.x} ${p.y})`;};
  const halo=svg.querySelector(`[data-feedback-route="${route.id}"] [data-route-focus]`);
  const before=JSON.stringify(play);
  try {
    paint(0,{selected:{type:'route',id:route.id},settings:{fieldTheme:'light'},animated:false});
    assert.equal(halo.getAttribute('stroke'),displayColor(route.color,true));
    const focused=Number(halo.getAttribute('opacity'));assert.ok(focused>0);
    paint(0,{selected:{type:'players',ids:[route.playerId]}});
    assert.ok(Number(halo.getAttribute('opacity'))>0&&Number(halo.getAttribute('opacity'))<focused);
    assert.equal(cue().dataset.ballCue,'snap');assert.equal(cue().getAttribute('transform'),location(play.ball.holderId,0));
    const release=play.ball.passAt,arrival=play.ball.arriveAt;
    paint(release+.1);assert.equal(cue().dataset.ballCue,'release');assert.equal(cue().getAttribute('transform'),location(play.ball.holderId,release));
    assert.equal(halo.getAttribute('opacity'),'0');assert.ok(svg.querySelector('[data-ball-trail]').getAttribute('d'));
    const released=feedback.layer.outerHTML;
    paint(arrival+.1);assert.equal(cue().dataset.ballCue,'catch');assert.equal(cue().getAttribute('transform'),location(play.ball.receiverId,arrival));
    const radius=Number(cue().firstElementChild.getAttribute('r'));
    paint(arrival+.18);assert.ok(Number(cue().firstElementChild.getAttribute('r'))<radius);
    paint(arrival+.6);assert.equal(cue(),null);
    paint(release+.1);assert.equal(feedback.layer.outerHTML,released);
    paint(release+.1,{animated:false});const staticRing=cue().outerHTML;
    paint(release+.2,{animated:false});assert.equal(cue().outerHTML,staticRing);
    assert.equal(svg.querySelector('[data-ball-trail]').style.display,'none');
    assert.equal(svg.querySelector('#pitch-ball ellipse').getAttribute('transform'),'rotate(-35)');
    paint(arrival+.1,{presentationMask:{playerIds:[play.ball.receiverId]}});assert.equal(cue(),null);
    assert.equal(JSON.stringify(play),before);
    play.ball.receiverId='';paint(arrival);assert.equal(cue(),null);assert.equal(svg.querySelector('[data-ball-trail]').style.display,'none');
  } finally { feedback.destroy();await win.happyDOM.abort(); }
});

function fixture(makeEngine,{notify=()=>{},IntersectionObserver,ResizeObserver}={}){
  const win=new Window({width:1440,height:900}),doc=win.document,frames=new Map();let id=0,hidden=false;
  if(IntersectionObserver)win.IntersectionObserver=IntersectionObserver;
  if(ResizeObserver)win.ResizeObserver=ResizeObserver;
  win.CanvasRenderingContext2D=function(){};win.requestAnimationFrame=fn=>{frames.set(++id,fn);return id;};win.cancelAnimationFrame=id=>frames.delete(id);
  Object.defineProperty(doc,'hidden',{get:()=>hidden});
  const data=starterWorkspace(),state={play:data.plays[0],settings:data.settings,time:0,playing:false,rehearsal:false};
  doc.body.innerHTML=`<div id="field">${fieldSVG(state.play)}</div>`;doc.documentElement.dataset.visualMode='traditional';
  const controller=createDigitalBoard({doc,getState:()=>state,makeEngine,notify});
  return {win,doc,state,controller,frames,step(now){const all=[...frames.values()];frames.clear();all.forEach(fn=>fn(now));},async close(){controller.destroy();await win.happyDOM.abort();},visibility(value){hidden=value;doc.dispatchEvent(new win.Event('visibilitychange'));}};
}
test('digital drawing pauses offscreen, resumes on return, and ignores pointer movement outside the board',async()=>{
  let picks=0,draws=0;
  class Observer{constructor(callback){this.callback=callback;Observer.current=this;}observe(node){this.node=node;}disconnect(){this.disconnected=true;}}
  const f=fixture(async()=>({status:'ready',mount(){},draw(){draws++;},refreshBackground(){},destroy(){},pick(){picks++;return null;}}),{IntersectionObserver:Observer});
  try{
    f.state.playing=true;f.doc.documentElement.dataset.visualMode='digital';await f.controller.sync();f.step(0);
    const stage=f.doc.querySelector('.pitch-stage');stage.getBoundingClientRect=()=>({left:100,top:100,width:500,height:400});
    f.doc.dispatchEvent(new f.win.PointerEvent('pointermove',{clientX:25,clientY:25,bubbles:true}));assert.equal(picks,0);
    f.doc.dispatchEvent(new f.win.PointerEvent('pointermove',{clientX:200,clientY:200,bubbles:true}));assert.equal(picks,1);
    Observer.current.callback([{target:Observer.current.node,isIntersecting:false}]);
    assert.equal(f.frames.size,0);const before=draws;f.controller.presentTimeline(100);assert.equal(draws,before);
    f.doc.dispatchEvent(new f.win.PointerEvent('pointermove',{clientX:200,clientY:200,bubbles:true}));assert.equal(picks,1);
    Observer.current.callback([{target:Observer.current.node,isIntersecting:true}]);await Promise.resolve();
    assert.equal(f.frames.size,0);f.controller.presentTimeline(200);assert.ok(draws>before);
  }finally{await f.close();assert.equal(Observer.current.disconnected,true);}
});

test('a still board sleeps and coalesces drag updates into one draw and texture request per frame',async()=>{
  const draws=[];let wake,decoded=false,ready=true;
  const f=fixture(async invalidate=>{
    wake=invalidate;
    return {status:'ready',get backgroundReady(){return ready;},mount(){},destroy(){},
      draw(view,{refreshTexture=false}={}){draws.push({draggingId:view.draggingId,refreshTexture});if(refreshTexture)ready=false;else if(decoded)ready=true;}};
  });
  try{
    f.doc.documentElement.dataset.visualMode='digital';f.doc.documentElement.dataset.effects='off';
    await f.controller.sync();
    for(let i=1;i<=60;i++)f.step(i*16);
    assert.equal(draws.length,1);assert.equal(f.frames.size,0);
    f.state.draggingId=f.state.play.players[0].id;
    f.controller.refreshBackground();f.controller.refreshBackground();f.controller.refreshBackground();
    assert.equal(draws.length,1,'input events do not submit their own draws');
    assert.equal(f.frames.size,1);assert.equal(f.controller.backgroundReady,false,'queued geometry is newer than the presented texture');
    f.step(1000);
    assert.equal(draws.length,2);assert.deepEqual(draws.at(-1),{draggingId:f.state.draggingId,refreshTexture:true});
    assert.equal(f.frames.size,0,'an in-flight decode needs no frame polling');
    decoded=true;wake();
    assert.equal(f.controller.backgroundReady,false,'decoding alone must not complete the preview handoff');
    f.step(1016);
    assert.equal(f.controller.backgroundReady,true);assert.equal(f.frames.size,0);
    assert.equal(draws.length,3);assert.equal(draws.at(-1).refreshTexture,false,'presenting the decoded texture must not request another one');
    f.controller.invalidate();f.controller.invalidate();
    assert.equal(f.frames.size,1);
    f.step(1032);
    assert.equal(draws.length,4);assert.equal(draws.at(-1).refreshTexture,false,'mesh-only edits wake the renderer without baking the field');
    assert.equal(f.controller.backgroundReady,true);assert.equal(f.frames.size,0);
  }finally{await f.close();}
});

test('hidden edits and selection-only updates refresh the visible field exactly once',async()=>{
  const paints=[];
  const f=fixture(async()=>({status:'ready',mount(){},draw(view,options){paints.push(options.refreshTexture);},destroy(){}}));
  try {
    f.doc.documentElement.dataset.visualMode='digital';await f.controller.sync();
    const route={...clone(f.state.play.routes[0]),id:'hidden-edit'};
    f.visibility(true);const before=paints.length;
    f.state.play.routes.push(route);
    await f.controller.sync({contentChanged:true});f.controller.presentTimeline();f.controller.invalidate();
    assert.equal(f.frames.size,0);assert.equal(paints.length,before);
    assert.equal(f.controller.backgroundReady,false);
    f.visibility(false);await Promise.resolve();
    assert.deepEqual(paints.slice(before),[true]);assert.ok(f.doc.querySelector('[data-feedback-route="hidden-edit"]'));
    f.state.selected={type:'route',id:route.id};await f.controller.sync();
    assert.equal(paints.at(-1),true);
    await f.controller.sync();assert.equal(paints.at(-1),false);
    f.state.selected=null;await f.controller.sync();assert.equal(paints.at(-1),true);
    assert.equal(f.frames.size,0);
  } finally { await f.close(); }
});

test('a still board wakes on a changed hover or stage resize and then sleeps again',async()=>{
  const draws=[];
  class Observer{constructor(callback){this.callback=callback;Observer.current=this;}observe(node){this.node=node;}disconnect(){this.disconnected=true;}}
  const f=fixture(async()=>({status:'ready',mount(){},destroy(){},draw(view){draws.push(view);},pick(){return {id:'raised'};}}),{ResizeObserver:Observer});
  try{
    f.doc.documentElement.dataset.visualMode='digital';f.doc.documentElement.dataset.effects='off';await f.controller.sync();
    const stage=f.doc.querySelector('.pitch-stage');stage.getBoundingClientRect=()=>({left:100,top:100,width:500,height:400});
    const pointer=(x,y)=>f.doc.dispatchEvent(new f.win.PointerEvent('pointermove',{clientX:x,clientY:y,bubbles:true}));
    pointer(200,200);pointer(210,200);assert.equal(f.frames.size,1);f.step(0);
    assert.equal(draws.at(-1).hoveredId,'raised');assert.equal(f.frames.size,0);
    pointer(220,200);assert.equal(f.frames.size,0,'moving over the same raised piece does not change the scene');
    pointer(25,25);assert.equal(f.frames.size,1);f.step(16);assert.equal(draws.at(-1).hoveredId,null);
    assert.equal(Observer.current.node,stage);
    Observer.current.callback();f.win.dispatchEvent(new f.win.Event('resize'));
    assert.equal(f.frames.size,1);f.step(32);assert.equal(f.frames.size,0);assert.equal(draws.length,4);
  }finally{await f.close();assert.equal(Observer.current.disconnected,true);}
});
test('background readiness distinguishes startup, decoded scenes and vector fallback',async()=>{
  let resolve,ready=false,status='loading';
  const f=fixture(()=>new Promise(r=>{resolve=r;}));
  try{
    assert.equal(f.controller.backgroundReady,true);
    f.doc.documentElement.dataset.visualMode='digital';
    assert.equal(f.controller.backgroundReady,false);
    const pending=f.controller.sync();await Promise.resolve();
    assert.equal(f.controller.backgroundReady,false);
    resolve({get status(){return status;},get backgroundReady(){return ready;},mount(){},draw(){},refreshBackground(){},destroy(){}});
    await pending;assert.equal(f.controller.backgroundReady,false);
    status='ready';ready=true;assert.equal(f.controller.backgroundReady,true);
    ready=false;assert.equal(f.controller.backgroundReady,false);
    status='unavailable';assert.equal(f.controller.backgroundReady,true,'current SVG is the fallback when field rasterization fails');
    f.doc.documentElement.dataset.visualMode='traditional';await f.controller.sync();
    assert.equal(f.controller.backgroundReady,true);
  }finally{await f.close();}
  const compatible=fixture(async()=>({mount(){},draw(){},refreshBackground(){},destroy(){}}));
  try{
    compatible.doc.documentElement.dataset.visualMode='digital';await compatible.controller.sync();
    assert.equal(compatible.controller.backgroundReady,true,'older engines without the optional hook remain compatible');
  }finally{await compatible.close();}
  const unavailable=fixture(async()=>{throw new Error('WebGL unavailable');});
  unavailable.win.console.warn=()=>{};
  try{
    unavailable.doc.documentElement.dataset.visualMode='digital';await unavailable.controller.sync();
    assert.equal(unavailable.controller.backgroundReady,true,'the labelled vector fallback can take over immediately');
  }finally{await unavailable.close();}
});

test('traditional mode never starts Three; stale digital startup is disposed without replacing the SVG',async()=>{
  let resolve,started=0,destroyed=0;
  const f=fixture(()=>{started++;return new Promise(r=>resolve=r);});
  try{
    const svg=f.doc.querySelector('svg');await f.controller.sync();assert.equal(started,0);
    f.doc.documentElement.dataset.visualMode='digital';const pending=f.controller.sync();await Promise.resolve();
    f.doc.documentElement.dataset.visualMode='traditional';await f.controller.sync();
    resolve({destroy(){destroyed++;}});await pending;
    assert.equal(destroyed,1);assert.equal(f.frames.size,0);assert.equal(f.doc.querySelector('svg'),svg);
  }finally{await f.close();}
});
test('digital renderer follows playback and survives theme remounts without resetting time or the play',async()=>{
  const draws=[];let mounts=0,destroyed=0;
  const f=fixture(async()=>({status:'ready',mount(){mounts++;},draw(state){draws.push({...state});},refreshBackground(){},destroy(){destroyed++;}}));
  try{
    f.state.play.zones.push({id:'active-zone',x:50,y:35,rx:10,ry:8,color:'#888888',label:'Zone'});
    f.doc.documentElement.dataset.visualMode='digital';await f.controller.sync();f.step(0);f.step(100);
    assert.equal(draws.length,1,'zones do not keep an idle board awake');
    f.state.rehearsal=true;f.state.playing=true;f.state.time=2.4;f.controller.presentTimeline(200);
    assert.equal(draws.at(-1).materialTime,2.4);assert.equal(f.frames.size,0,'only the editor schedules the next playback tick');
    f.state.playing=false;f.state.time=2.5;f.controller.presentTimeline(250);
    const frozen=draws.at(-1).materialTime;f.step(300);assert.equal(draws.at(-1).materialTime,frozen);assert.equal(draws.at(-1).time,2.5);assert.equal(f.frames.size,0);
    f.state.time=.15;f.controller.presentTimeline(311);assert.equal(draws.at(-1).materialTime,.15);assert.equal(f.frames.size,0);
    f.state.time=2.5;f.controller.presentTimeline(312);
    f.doc.querySelector('svg').outerHTML=fieldSVG(f.state.play,{fieldTheme:'light'},{time:2.5});await f.controller.sync();f.step(400);
    assert.equal(mounts,2);assert.equal(draws.at(-1).time,2.5);assert.equal(f.doc.querySelectorAll('.digital-decoration').length,1);
    f.visibility(true);assert.equal(f.frames.size,0);const before=draws.length;f.visibility(false);await Promise.resolve();assert.equal(draws.length,before+1);assert.equal(f.frames.size,0);
    f.doc.documentElement.dataset.visualMode='traditional';await f.controller.sync();assert.equal(f.frames.size,0);assert.equal(destroyed,1);assert.equal(f.doc.querySelectorAll('.digital-decoration').length,0);
  }finally{await f.close();}
});
test('unavailable WebGL keeps SVG route feedback and accessible players; switching modes can recover',async()=>{
  let starts=0,mounts=0;
  const f=fixture(async()=>{if(++starts===1)throw new Error('WebGL disabled');return{status:'ready',mount(){mounts++;},draw(){},refreshBackground(){},destroy(){}};});
  f.win.console.warn=()=>{};
  try{
    const player=f.doc.querySelector('[data-player]');f.doc.documentElement.dataset.visualMode='digital';await f.controller.sync();f.step(0);
    assert.equal(f.doc.documentElement.dataset.digitalBoard,'unavailable');assert.equal(f.doc.querySelector('[data-player]'),player);assert.ok(f.doc.querySelector('.digital-decoration'));assert.equal(f.frames.size,0);
    await f.controller.sync({retry:true});f.step(100);assert.equal(mounts,1);assert.equal(f.doc.documentElement.dataset.digitalBoard,'ready');
  }finally{await f.close();}
});

test('perspective stage cleans up on mode switch and raised-piece picking reaches the renderer',async()=>{
  const f=fixture(async()=>({status:'ready',mount(){},draw(){},refreshBackground(){},destroy(){},pick(x,y){return x===71&&y===25?{type:'player',id:'raised'}:null;}}));
  try{
    f.doc.documentElement.dataset.visualMode='digital';await f.controller.sync();f.step(0);
    const stage=f.doc.querySelector('.pitch-stage');assert.ok(stage.classList.contains('is-perspective'));
    assert.match(stage.style.getPropertyValue('--board-projection'),/^matrix3d\(/);
    assert.deepEqual(f.controller.pick({clientX:71,clientY:25}),{type:'player',id:'raised'});
    f.doc.documentElement.dataset.visualMode='traditional';await f.controller.sync();
    assert.equal(stage.classList.contains('is-perspective'),false);
    assert.equal(stage.style.getPropertyValue('--board-projection'),'');
    assert.equal(f.controller.pick({clientX:71,clientY:25}),null);
  }finally{await f.close();}
});

test('in-place route edits refresh feedback and paint synchronously without remounting the scene',async()=>{
  let mounts=0,draws=0;
  const f=fixture(async()=>({status:'ready',mount(){mounts++;},draw(){draws++;},refreshBackground(){},destroy(){}}));
  try{
    f.doc.documentElement.dataset.visualMode='digital';await f.controller.sync();
    const svg=f.doc.querySelector('.pitch-svg'),stage=svg.parentElement,previousDraws=draws;
    const route={...clone(f.state.play.routes[0]),id:'new-live-route'};f.state.play.routes.push(route);
    const template=f.doc.createElement('template');template.innerHTML=fieldSVG(f.state.play);
    svg.replaceChildren(...template.content.firstElementChild.childNodes);
    const sync=f.controller.sync({contentChanged:true});
    assert.equal(mounts,1);assert.equal(draws,previousDraws+1,'paint must happen before returning to the browser');
    assert.equal(svg.parentElement,stage);assert.equal(f.doc.querySelectorAll('.digital-decoration').length,1);
    assert.ok(svg.querySelector('[data-feedback-route="new-live-route"]'));await sync;
    f.state.play.routes.pop();const next=f.doc.createElement('template');next.innerHTML=fieldSVG(f.state.play);svg.replaceChildren(...next.content.firstElementChild.childNodes);
    await f.controller.sync({contentChanged:true});assert.equal(svg.querySelector('[data-feedback-route="new-live-route"]'),null);
    assert.equal(mounts,1);
  }finally{await f.close();}
});

test('background failures report once, export the current SVG and recover when the renderer is ready',async()=>{
  let status='ready',svg,captures=0,wake;const messages=[];
  const f=fixture(async invalidate=>{wake=invalidate;return {fullScene:true,get status(){return status;},mount(next){svg=next;},
    draw(){svg.classList.toggle('digital-ready',status==='ready');},refreshBackground(){},destroy(){},
    capture(){captures++;return 'data:image/png;base64,c2NlbmU=';}};},{notify:message=>messages.push(message)});
  try{
    f.doc.documentElement.dataset.visualMode='digital';await f.controller.sync();
    assert.equal(f.controller.capture().fullScene,true);assert.equal(captures,1);
    status='unavailable';wake();f.step(0);wake();f.step(100);
    assert.equal(f.doc.documentElement.dataset.digitalBoard,'unavailable');assert.equal(messages.length,1);
    assert.match(messages[0],/显示最新平面图/);
    const capture=f.controller.capture();assert.equal(capture.image,null);assert.equal(capture.fullScene,false);assert.ok(capture.decoration);assert.equal(captures,1);
    status='loading';wake();f.step(200);assert.equal(f.doc.documentElement.dataset.digitalBoard,'loading');assert.equal(f.controller.capture().image,null);
    status='ready';wake();f.step(300);assert.equal(f.doc.documentElement.dataset.digitalBoard,'ready');assert.equal(f.controller.capture().fullScene,true);assert.equal(captures,2);
  }finally{await f.close();}
});

test('route feedback bugs are surfaced without destroying WebGL or claiming a capability failure',async()=>{
  let destroyed=0;const messages=[];
  const f=fixture(async()=>({status:'ready',mount(){},draw(){},refreshBackground(){},destroy(){destroyed++;}}),{notify:message=>messages.push(message)});
  const svg=f.doc.querySelector('.pitch-svg'),querySelector=svg.querySelector;
  try{
    f.doc.documentElement.dataset.visualMode='digital';await f.controller.sync();
    svg.querySelector=()=>{throw new TypeError('Route feedback failed');};
    f.controller.refreshBackground();
    assert.throws(()=>f.step(0),/Route feedback failed/);
    assert.equal(destroyed,0);assert.deepEqual(messages,[]);assert.equal(f.frames.size,0);
  }finally{svg.querySelector=querySelector;await f.close();}
});
