import * as THREE from 'three';
import { GLTFLoader } from './vendor/GLTFLoader.js';
import { MeshoptDecoder } from './vendor/MeshoptDecoder.js';
import { EffectComposer } from './vendor/EffectComposer.js';
import { RenderPass } from './vendor/RenderPass.js';
import { UnrealBloomPass } from './vendor/UnrealBloomPass.js';
import { OutputPass } from './vendor/OutputPass.js';
import { GTAOPass } from './vendor/GTAOPass.js';

const _q=new URLSearchParams(location.search);
const MOBILE = !_q.has('ultra') && (_q.has('mobile') || matchMedia('(pointer:coarse)').matches || Math.min(innerWidth,innerHeight)<520);
const LOWFX = MOBILE || _q.has('lowfx');
const renderer = new THREE.WebGLRenderer({ antialias: !MOBILE, powerPreference:'high-performance' });
renderer.setSize(innerWidth, innerHeight);
let dprCap = MOBILE ? 1.25 : 2; // phones ship DPR 3: cap hard, dynamic drop below if fps sags
renderer.setPixelRatio(Math.min(devicePixelRatio, dprCap));
renderer.shadowMap.enabled = !LOWFX; // mobile: no shadow pass at all (was ON before: bug)
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.AgXToneMapping; // Eevee/Blender default view transform
renderer.toneMappingExposure = 1.05;
document.body.appendChild(renderer.domElement);
renderer.info.autoReset=false; // stats across composer passes

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x4f7fa8);
scene.fog = new THREE.Fog(0x4f7fa8, MOBILE?24:42, MOBILE?52:125); // hides chunk distance-cull pop-in
const camera = new THREE.PerspectiveCamera(58, innerWidth/innerHeight, 0.1, MOBILE?160:500);
// Cinematic bloom (DeepSeek advice): makes the ice Spinjitzu glow like Cycles emission
const composer = LOWFX ? null : new EffectComposer(renderer, new THREE.WebGLRenderTarget(innerWidth,innerHeight,{type:THREE.HalfFloatType,samples:4})); // desktop HDR+MSAA+GTAO+bloom only
if(composer) composer.addPass(new RenderPass(scene, camera));
if(!LOWFX){ // real GTAO (approx GI): contact darkening in corners/crevices like Cycles AO
  const gtao=new GTAOPass(scene,camera,innerWidth,innerHeight);
  gtao.output=GTAOPass.OUTPUT.Default;
  gtao.updateGtaoMaterial({radius:0.55,distanceExponent:1.2,thickness:1.2,scale:1.1,samples:16,distanceFallOff:1,screenSpaceRadius:false});
  gtao.updatePdMaterial({lumaPhi:10,depthPhi:2,normalPhi:3,radius:4,radiusExponent:1,rings:2,samples:16});
  gtao.blendIntensity=0.85;
  composer.addPass(gtao);
}
if(composer){ const bloomPass = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.35, 0.3, 0.85); composer.addPass(bloomPass); composer.addPass(new OutputPass()); }

scene.add(new THREE.HemisphereLight(0xeaf6ff, 0x7a6248, 0.55));
const sun = new THREE.DirectionalLight(0xfff2d8, 2.3);
sun.position.set(35, 55, 25); sun.castShadow = !LOWFX;
sun.shadow.camera.left = sun.shadow.camera.bottom = -48;
sun.shadow.camera.right = sun.shadow.camera.top = 48;
sun.shadow.mapSize.set(4096,4096); sun.shadow.bias = -0.0002; sun.shadow.normalBias = 0.03; sun.shadow.radius = 2;
scene.add(sun);
// ULTRA PBR environment: procedural sky gradient -> PMREM env map (reflections/AO-ish fill)
{
  const c=document.createElement('canvas'); c.width=MOBILE?256:512; c.height=MOBILE?128:256;
  const g=c.getContext('2d'); const gr=g.createLinearGradient(0,0,0,256);
  gr.addColorStop(0,'#7db8e8'); gr.addColorStop(0.45,'#cfe8f7');
  gr.addColorStop(0.55,'#e8dcc4'); gr.addColorStop(1,'#6b5a44');
  g.fillStyle=gr; g.fillRect(0,0,512,256);
  const sg=g.createRadialGradient(360,60,2,360,60,60);
  sg.addColorStop(0,'rgba(255,250,230,1)'); sg.addColorStop(1,'rgba(255,250,230,0)');
  g.fillStyle=sg; g.fillRect(0,0,512,256);
  const tex=new THREE.CanvasTexture(c);
  tex.mapping=THREE.EquirectangularReflectionMapping; tex.colorSpace=THREE.SRGBColorSpace;
  const pmrem=new THREE.PMREMGenerator(renderer);
  scene.environment=pmrem.fromEquirectangular(tex).texture;
}

// ---------- NINJAGO City Full (real Mecabricks model, optimized GLB) ----------
const colliders = []; // {minX,maxX,minZ,maxZ,h}
const mat = (c, r=0.85) => new THREE.MeshStandardMaterial({ color:c, roughness:r });
const CITY_SCALE = 0.09; // city mm -> game units (wide open-world feel)
let cityBounds = { x: 44, z: 55 };
let heightmap=null, cityCx=0, cityCy=0;
const cityChunks=[]; let chunksVisible=0, chunksTotal=0; // real street/step heights (fix sinking)
// ground apron around the city + distant mountains
const ground=new THREE.Mesh(new THREE.PlaneGeometry(420,420), mat(0x8f9a7a,1));
ground.rotation.x=-Math.PI/2; ground.position.y=-0.03; ground.receiveShadow=!LOWFX; scene.add(ground);
let seed=7; const rnd=()=>{seed=(seed*16807)%2147483647;return seed/2147483647;};
for(let i=0;i<10;i++){
  const a=i/10*Math.PI*2, r=215+rnd()*45;
  const cone=new THREE.Mesh(new THREE.ConeGeometry(36+rnd()*22,44+rnd()*30,6), mat(0x5f7f96,1));
  cone.position.set(Math.cos(a)*r,16,Math.sin(a)*r); scene.add(cone);
}
const cityLoader = new GLTFLoader();
cityLoader.setMeshoptDecoder(MeshoptDecoder);
const CITY_PARTS = MOBILE ? ['city-mobile.part00','city-mobile.part01'] : ['city20.part00','city20.part01','city20.part02','city20.part03','city20.part04','city20.part05','city20.part06'];
let loadDone=0, loadTotal=0;
function setProgress(frac,label){
  const bar=document.getElementById('loadbar'), txt=document.getElementById('loadtxt');
  if(bar) bar.style.width=Math.round(frac*100)+'%';
  if(txt) txt.textContent=label+' '+Math.round(frac*100)+'%';
}
async function fetchPart(name){
  const r=await fetch('./assets/'+name); if(!r.ok) throw new Error(name);
  const len=+r.headers.get('content-length')||0; loadTotal+=len;
  const reader=r.body.getReader(); const chunks=[]; let got=0;
  for(;;){ const {done,value}=await reader.read(); if(done) break;
    chunks.push(value); got+=value.length; loadDone+=value.length;
    if(loadTotal) setProgress(Math.min(0.92,loadDone/loadTotal*0.92),'Loading NINJAGO City…'); }
  const buf=new Uint8Array(got); let o=0; for(const c of chunks){ buf.set(c,o); o+=c.length; }
  return buf;
}
async function loadCityParts(){
  const bufs=await Promise.all(CITY_PARTS.map(fetchPart)); // parallel, not one-by-one
  const total=bufs.reduce((a,b)=>a+b.byteLength,0); const all=new Uint8Array(total); let off=0;
  for(const b of bufs){ all.set(b,off); off+=b.byteLength; }
  setProgress(0.95,'Building city…');
  const gltf=await cityLoader.parseAsync(all.buffer,'./assets/');
  setProgress(1,'Ready');
  return gltf;
}
Promise.all([
  loadCityParts(),
  fetch('./assets/city-colliders.json').then(r=>r.json()),
]).then(([gltf, col])=>{
  const cx=(col.bboxMin[0]+col.bboxMax[0])/2, cy=(col.bboxMin[1]+col.bboxMax[1])/2;
  cityCx=cx; cityCy=cy; heightmap=col.heightmap||null;
  const city=gltf.scene;
  city.scale.setScalar(CITY_SCALE);
  // glTF vertex = (blenderX, blenderZ, -blenderY); map blender (cx,cy,0) -> origin
  city.position.set(-cx*CITY_SCALE, 0, cy*CITY_SCALE);
  const maxAniso=Math.min(renderer.capabilities.getMaxAnisotropy(), MOBILE?4:16);
  const physCache=new Map();
  const toPlastic=m=>{ // LEGO ABS plastic: clearcoat sheen over PBR base (Blender Principled look)
    if(physCache.has(m)) return physCache.get(m);
    const base={ map:m.map||null, color:m.color, roughness:Math.min(m.roughness??0.32,0.38),
      metalness:m.metalness||0, transparent:!!m.transparent, opacity:m.opacity??1,
      side:m.side, alphaTest:m.alphaTest||0, envMapIntensity:0.6 };
    const p=MOBILE ? new THREE.MeshStandardMaterial(base) // clearcoat physical = heavy on phone GPUs
      : new THREE.MeshPhysicalMaterial({...base, clearcoat:m.transparent?0.15:0.6, clearcoatRoughness:0.32, specularIntensity:0.9});
    if(p.map) p.map.anisotropy=maxAniso;
    physCache.set(m,p); return p;
  };
  city.traverse(o=>{ if(o.isMesh){ o.castShadow=!LOWFX; o.receiveShadow=!LOWFX;
    o.material=Array.isArray(o.material)?o.material.map(toPlastic):toPlastic(o.material);
    // spatial chunk: tight bounds so frustum culling actually culls (POV only)
    o.geometry.computeBoundingBox(); o.geometry.computeBoundingSphere();
    o.frustumCulled=true;
    const bb=o.geometry.boundingBox;
    o.userData.chunkCenter=new THREE.Vector3(
      (bb.min.x+bb.max.x)/2*CITY_SCALE+city.position.x,
      (bb.min.y+bb.max.y)/2*CITY_SCALE,
      (bb.min.z+bb.max.z)/2*CITY_SCALE+city.position.z);
    o.userData.chunkRadius=o.geometry.boundingSphere.radius*CITY_SCALE;
    cityChunks.push(o);
  } });
  scene.add(city);
  for(const [x0,y0,x1,y1,h] of col.boxes){
    colliders.push({
      minX:(x0-cx)*CITY_SCALE, maxX:(x1-cx)*CITY_SCALE,
      minZ:-(y1-cy)*CITY_SCALE, maxZ:-(y0-cy)*CITY_SCALE,
      h:h*CITY_SCALE,
    });
  }
  cityBounds = {
    x:(col.bboxMax[0]-col.bboxMin[0])/2*CITY_SCALE+7,
    z:(col.bboxMax[1]-col.bboxMin[1])/2*CITY_SCALE+7,
  };
  player.position.set(8.1, 0, 8.5); // open street spawn, clearance-checked (old spawn faced a prop)
  player.position.y=groundHeight(player.position);
  if(new URLSearchParams(location.search).has('debug')){
    const dm=new THREE.MeshBasicMaterial({color:0xff0044,wireframe:true,transparent:true,opacity:0.35});
    for(const c of colliders){
      const b=new THREE.Mesh(new THREE.BoxGeometry(c.maxX-c.minX,c.h,c.maxZ-c.minZ),dm);
      b.position.set((c.minX+c.maxX)/2,c.h/2,(c.minZ+c.maxZ)/2); scene.add(b);
    }
  }
  window.__cityReady=true; const _l=document.getElementById('loading'); if(_l&&window.__zaneReady) _l.remove();
}).catch(e=>{ console.error('city load failed', e); const t=document.getElementById('loadtxt'); if(t)t.textContent='City failed: '+e.message; });

// ---------- Zane ----------
const player=new THREE.Group(); scene.add(player);
// Ice-blue glow that switches on with Spinjitzu (bloom-like, no post pass needed)
const spinLight=new THREE.PointLight(0x9fdcff,0,14,1.6);
spinLight.position.y=1.7; player.add(spinLight);
let mixer=null; const actions={}; let current=null; const funnelObjs=[];
// soft contact shadow blob (AO-ish grounding)
const blob=new THREE.Mesh(new THREE.CircleGeometry(0.85,24),
  new THREE.MeshBasicMaterial({color:0x000000,transparent:true,opacity:0.32,depthWrite:false}));
blob.rotation.x=-Math.PI/2; blob.renderOrder=1; scene.add(blob);
function play(name,fade=0.16){
  const next=actions[name]; if(!next||next===current) return;
  next.reset().setEffectiveWeight(1).fadeIn(fade).play();
  if(current) current.fadeOut(fade); current=next;
}
// Custom fresnel shader for the funnel: translucent ice-blue core, bright white
// rim where the surface turns away (pow3), swirling energy stripes, additive.
const spinUniforms={ uTime:{value:0} };
const funnelMaterial=new THREE.ShaderMaterial({
  uniforms:spinUniforms, transparent:true, depthWrite:false,
  blending:THREE.AdditiveBlending, side:THREE.DoubleSide,
  vertexShader:`
    #include <common>
    #include <skinning_pars_vertex>
    varying vec3 vNormal; varying vec3 vView; varying vec3 vPos;
    void main(){
      #include <beginnormal_vertex>
      #include <skinbase_vertex>
      #include <skinnormal_vertex>
      #include <defaultnormal_vertex>
      #include <begin_vertex>
      #include <skinning_vertex>
      vec4 mv=modelViewMatrix*vec4(transformed,1.0);
      vNormal=normalize(transformedNormal);
      vView=normalize(-mv.xyz);
      vPos=transformed;
      gl_Position=projectionMatrix*mv;
    }`,
  fragmentShader:`
    uniform float uTime;
    varying vec3 vNormal; varying vec3 vView; varying vec3 vPos;
    void main(){
      float fres=pow(1.0-abs(dot(normalize(vNormal),normalize(vView))),3.0);
      float h=clamp(vPos.y/70.0,0.0,1.0);
      float ang=atan(vPos.z,vPos.x);
      float swirl=0.5+0.5*sin(ang*7.0-uTime*9.0+vPos.y*0.22);
      vec3 ice=vec3(0.02,0.34,1.25);
      vec3 white=vec3(1.0,1.05,1.1);
      vec3 col=ice*(0.55+0.7*fres+0.3*swirl)+white*fres*fres*0.55;
      float alpha=0.02+0.15*fres+0.03*swirl*(1.0-h*0.5);
      gl_FragColor=vec4(col*0.8,alpha*0.8);
    }`
});
// Soft round sprite texture for particles
function softSprite(){
  const c=document.createElement('canvas'); c.width=c.height=64;
  const g=c.getContext('2d');
  const grad=g.createRadialGradient(32,32,0,32,32,32);
  grad.addColorStop(0,'rgba(255,255,255,1)');
  grad.addColorStop(0.35,'rgba(180,230,255,0.85)');
  grad.addColorStop(1,'rgba(120,200,255,0)');
  g.fillStyle=grad; g.fillRect(0,0,64,64);
  return new THREE.CanvasTexture(c);
}
const particleMaterial=new THREE.ShaderMaterial({
  uniforms:spinUniforms, transparent:true, depthWrite:false,
  blending:THREE.AdditiveBlending,
  vertexShader:`
    #include <common>
    #include <skinning_pars_vertex>
    void main(){
      #include <begin_vertex>
      #include <skinning_vertex>
      vec4 mv=modelViewMatrix*vec4(transformed,1.0);
      gl_PointSize=clamp(150.0/-mv.z,3.0,24.0);
      gl_Position=projectionMatrix*mv;
    }`,
  fragmentShader:`
    void main(){
      float d=length(gl_PointCoord-vec2(0.5));
      float a=smoothstep(0.5,0.0,d);
      a*=a;
      gl_FragColor=vec4(vec3(0.55,0.85,1.2)*1.5,a*0.85);
    }`
});
new GLTFLoader().load('./assets/zane.glb',gltf=>{
  const model=gltf.scene; model.scale.setScalar(0.04);
  model.traverse(o=>{ if(o.isMesh){o.castShadow=!LOWFX;o.frustumCulled=false;
    const ms=Array.isArray(o.material)?o.material:[o.material];
    for(const m of ms){ if('envMapIntensity' in m) m.envMapIntensity=0.4;
      if(m.map) m.map.anisotropy=Math.min(renderer.capabilities.getMaxAnisotropy(),MOBILE?4:16); }
    for(const m of ms) if(m.name&&m.name.startsWith('yusif_')){
      o.castShadow=false; o.renderOrder=10;
      if(m.name.includes('particle')){
        // Baked spark mesh -> soft additive Points sprites
        const pts=new THREE.Points(o.geometry,particleMaterial);
        pts.position.copy(o.position); pts.quaternion.copy(o.quaternion); pts.scale.copy(o.scale);
        pts.renderOrder=10; pts.frustumCulled=false; funnelObjs.push(pts);
        o.parent.add(pts); o.visible=false;
      } else {
        o.material=funnelMaterial; funnelObjs.push(o);
      }
    }
  } });
  player.add(model);
  mixer=new THREE.AnimationMixer(model);
  for(const clip of gltf.animations){
    const a=mixer.clipAction(clip); actions[clip.name]=a;
  }
  for(const n of ['FrontFlip','BackFlip','SideFlip','Roll','Slide','DoubleJump','Land','Hurt','Turn180'])
    if(actions[n]){ actions[n].setLoop(THREE.LoopOnce); actions[n].clampWhenFinished=true; }
  if(actions.Spinjitzu){ actions.Spinjitzu.setLoop(THREE.LoopRepeat,Infinity); actions.Spinjitzu.enabled=true; }
  play('Idle',0);
  window.__zaneReady=true; const _l=document.getElementById('loading'); if(_l&&window.__cityReady) _l.remove();
},undefined,e=>{const t=document.getElementById('loadtxt'); if(t)t.textContent='Failed: '+e.message;});

// ---------- input / state ----------
const keys={}; let vy=0, grounded=true, facing=Math.PI, lockT=0, lockSpeed=0, airJumps=0;
let camYaw=0, camPitch=0.3, dragging=false, px=0, py=0;
const ONESHOT={KeyF:'FrontFlip',KeyG:'BackFlip',KeyQ:'Roll',KeyE:'Slide',KeyT:'Turn180'};
addEventListener('keydown',e=>{
  if(e.code==='Space') e.preventDefault();
  if(e.repeat) return; keys[e.code]=true;
  if(e.code==='KeyH'&&mixer){
    if(climbing){ climbing=null; grounded=false; vy=0; }
    else { const w=nearestWall(); if(w){ climbing=w; grounded=false; vy=0; lockT=0;
      const c=w.c,p=player.position;
      if(w.n.x!==0) p.x=(w.n.x<0?c.minX:c.maxX)+w.n.x*0.55;
      else p.z=(w.n.z<0?c.minZ:c.maxZ)+w.n.z*0.55;
      facing=Math.atan2(-w.n.x,-w.n.z)+Math.PI; play('Climb',0.1); } }
    return;
  }
  if(climbing&&e.code==='Space'){ const n=climbing.n; climbing=null; grounded=false; vy=5.5;
    player.position.addScaledVector(n,1.2); return; }
  if(lockT>0||!mixer) return;
  if(e.code==='KeyL'&&nearestWall()){ play('WallRun',0.08); lockT=1.1; lockSpeed=10; vy=2.2; grounded=false; return; }
  if(ONESHOT[e.code]){
    const name=(e.code==='KeyF'&&(keys.KeyA||keys.KeyD))?'SideFlip':ONESHOT[e.code];
    play(name,0.08); lockT=actions[name].getClip().duration;
    lockSpeed = name==='Spinjitzu'?0 : name==='Slide'?9 : name==='Roll'?6.5 : 5;
    if(name.includes('Flip')){ vy=5.2; grounded=false; }
  }
  if(e.code==='Space'){
    if(grounded){ vy=6.4; grounded=false; airJumps=1; }
    else if(airJumps>0){ airJumps--; vy=6.8; play('DoubleJump',0.08); lockT=actions.DoubleJump.getClip().duration; }
  }
});
addEventListener('keyup',e=>keys[e.code]=false);
addEventListener('blur',()=>{ for(const k in keys) keys[k]=false; });
addEventListener('pointerdown',e=>{if(e.target.closest&&e.target.closest('#touch'))return;dragging=true;px=e.clientX;py=e.clientY;});
addEventListener('pointerup',()=>dragging=false);
addEventListener('pointermove',e=>{ if(!dragging)return;
  camYaw-=(e.clientX-px)*0.005;
  camPitch=THREE.MathUtils.clamp(camPitch+(e.clientY-py)*0.005,0.03,1.25);
  px=e.clientX;py=e.clientY; });
addEventListener('wheel',e=>{ camDist=THREE.MathUtils.clamp(camDist+e.deltaY*0.01,3.5,16); });
let camDist=8;
if(new URLSearchParams(location.search).has('face')){ camYaw=0; camPitch=0.12; camDist=2.6; }

const clock=new THREE.Clock(); let cullTick=14, ftEMA=16, ftTick=0; // cull on first frame
let climbing=null;
function nearestWall(){
  const p=player.position; let best=null;
  for(const c of colliders){
    if(!c.h||c.h<4) continue;
    const dx=Math.max(c.minX-p.x,0,p.x-c.maxX), dz=Math.max(c.minZ-p.z,0,p.z-c.maxZ);
    const d=Math.hypot(dx,dz);
    if(d<2.8&&(!best||d<best.d)){
      let n;
      if(dx>dz) n=new THREE.Vector3(p.x<c.minX?-1:1,0,0);
      else n=new THREE.Vector3(0,0,p.z<c.minZ?-1:1);
      best={c,d,n};
    }
  }
  return best;
}
function heightmapAt(x,z){
  if(!heightmap) return 0;
  const bx=x/CITY_SCALE+cityCx, by=cityCy-z/CITY_SCALE;
  const i=Math.floor(bx/heightmap.cell)-heightmap.i0;
  const j=Math.floor(by/heightmap.cell)-heightmap.j0;
  if(j<0||j>=heightmap.rows.length||i<0||i>=heightmap.rows[0].length) return 0;
  return heightmap.rows[j][i]*CITY_SCALE;
}
function groundHeight(p){
  let g=heightmapAt(p.x,p.z); // real street/step/dock surface, not y=0
  for(const c of colliders)
    if(c.h&&p.x>c.minX&&p.x<c.maxX&&p.z>c.minZ&&p.z<c.maxZ&&p.y>=c.h-1.0) g=Math.max(g,c.h);
  return g;
}
function collide(p){
  const r=0.5;
  for(const c of colliders){
    if(c.h<=p.y+0.95) continue; // steppable / standing on it: don't push out (was sinking/shoving)
    if(p.x>c.minX-r&&p.x<c.maxX+r&&p.z>c.minZ-r&&p.z<c.maxZ+r){
      const dxl=p.x-(c.minX-r),dxr=(c.maxX+r)-p.x,dzl=p.z-(c.minZ-r),dzr=(c.maxZ+r)-p.z;
      const m=Math.min(dxl,dxr,dzl,dzr);
      if(m===dxl)p.x=c.minX-r; else if(m===dxr)p.x=c.maxX+r;
      else if(m===dzl)p.z=c.minZ-r; else p.z=c.maxZ+r;
    }
  }
  p.x=THREE.MathUtils.clamp(p.x,-cityBounds.x,cityBounds.x);
  p.z=THREE.MathUtils.clamp(p.z,-cityBounds.z,cityBounds.z);
}
function tick(){
  requestAnimationFrame(tick);
  const dt=Math.min(clock.getDelta(),0.05);
  if(MOBILE){ ftEMA=ftEMA*0.95+dt*1000*0.05;
    if((ftTick=(ftTick+1)%120)===0 && ftEMA>26 && dprCap>1.0){
      dprCap=Math.max(1.0,dprCap-0.25); renderer.setPixelRatio(Math.min(devicePixelRatio,dprCap)); renderer.setSize(innerWidth,innerHeight);
    } }
  const f=(keys.KeyW?1:0)-(keys.KeyS?1:0), r=(keys.KeyD?1:0)-(keys.KeyA?1:0);
  const moving=f!==0||r!==0;
  const ninja=keys.KeyN, running=keys.ShiftLeft||keys.ShiftRight;
  const sneak=keys.KeyV, crouch=keys.KeyC, block=keys.KeyB;
  let speed=0, anim='Idle';
  if(climbing){
    const c=climbing.c, n=climbing.n;
    const up=(keys.KeyW?1:0)-(keys.KeyS?1:0), side=(keys.KeyD?1:0)-(keys.KeyA?1:0);
    player.position.y=THREE.MathUtils.clamp(player.position.y+up*2.3*dt,0,c.h-0.15);
    const lat=new THREE.Vector3(-n.z,0,n.x);
    player.position.addScaledVector(lat,side*1.8*dt);
    if(n.x!==0) player.position.z=THREE.MathUtils.clamp(player.position.z,c.minZ+0.6,c.maxZ-0.6);
    else player.position.x=THREE.MathUtils.clamp(player.position.x,c.minX+0.6,c.maxX-0.6);
    if(actions.Climb) actions.Climb.timeScale=(up||side)?1:0.12;
    if(player.position.y>=c.h-0.16&&up>0){ // mantle onto roof
      player.position.addScaledVector(n,-1.4); player.position.y=c.h; climbing=null; grounded=true;
    }
  } else if(lockT>0){
    lockT-=dt; speed=lockSpeed;
    const dir=new THREE.Vector3(Math.sin(facing+Math.PI),0,Math.cos(facing+Math.PI));
    player.position.addScaledVector(dir,speed*dt);
  } else if(keys.KeyR&&!climbing){
    anim='Spinjitzu'; lockT=0; // held: loops until R is released; move + turn while spinning
    if(moving){
      const dir=new THREE.Vector3(r,0,-f).normalize().applyAxisAngle(new THREE.Vector3(0,1,0),camYaw);
      speed=running?9.5:6.5;
      player.position.addScaledVector(dir,speed*dt);
      facing=Math.atan2(dir.x,dir.z)+Math.PI;
    }
  } else if(moving){
    const dir=new THREE.Vector3(r,0,-f).normalize().applyAxisAngle(new THREE.Vector3(0,1,0),camYaw);
    speed = sneak?1.6 : crouch?1.4 : ninja?12 : running?8.5 : 3.4;
    player.position.addScaledVector(dir,speed*dt);
    facing=Math.atan2(dir.x,dir.z)+Math.PI;
    anim = sneak?'Sneak' : crouch?'Crouch' : ninja?'NinjaRun' : running?'FastRun' : 'Walk';
  } else {
    anim = block?'Block' : crouch?'Crouch' : sneak?'Sneak' : 'Idle';
  }
  if(!climbing) collide(player.position);
  let diff=facing-player.rotation.y; diff=Math.atan2(Math.sin(diff),Math.cos(diff));
  player.rotation.y+=diff*Math.min(1,dt*12);

  if(!climbing){
    const gh=groundHeight(player.position);
    if(grounded){
      if(gh>player.position.y&&gh-player.position.y<=1.0) player.position.y=gh; // step up stairs/curbs
      else if(player.position.y-gh>0.45){ grounded=false; vy=0; } // walked off edge
      else player.position.y=gh; // glued to real surface: no sinking, no floating
    }
    if(!grounded){
      vy-=17*dt; player.position.y+=vy*dt;
      const gh2=groundHeight(player.position);
      if(player.position.y<=gh2){ player.position.y=gh2; vy=0; grounded=true; }
    }
  }
  blob.position.set(player.position.x,groundHeight(player.position)+0.03,player.position.z);
  blob.material.opacity=THREE.MathUtils.clamp(0.36-(player.position.y-groundHeight(player.position))*0.05,0.08,0.36);
  if(mixer){
    if(climbing) play('Climb',0.1);
    else if(keys.KeyR&&!climbing){ const sp=actions.Spinjitzu; if(sp){ sp.enabled=true; sp.setLoop(THREE.LoopRepeat,Infinity); sp.setEffectiveWeight(1); if(current!==sp) play('Spinjitzu',0.08); else if(!sp.isRunning()) sp.play(); } }
    else if(lockT<=0) play(!grounded?(vy>0?'Jump':'Fall'):anim,0.14);
    mixer.update(dt);
  }
  const spinning=!!keys.KeyR&&!climbing; // effect lives exactly as long as R is held
  for(const o of funnelObjs) o.visible=spinning;
  const glowTarget=spinning?7+Math.sin(performance.now()*0.02)*2:0;
  spinLight.intensity+=(glowTarget-spinLight.intensity)*Math.min(1,dt*10);
  sun.position.set(player.position.x+35,55,player.position.z+25);
  sun.target.position.copy(player.position); sun.target.updateMatrixWorld();
  const target=player.position.clone().add(new THREE.Vector3(0,1.7,0));
  const camPos=target.clone().add(new THREE.Vector3(
    Math.sin(camYaw)*Math.cos(camPitch),Math.sin(camPitch),Math.cos(camYaw)*Math.cos(camPitch)
  ).multiplyScalar(camDist));
  camPos.y=Math.max(camPos.y,heightmapAt(camPos.x,camPos.z)+0.5);
  for(const c of colliders){ // keep camera out of buildings
    if(camPos.y<c.h&&camPos.x>c.minX-0.3&&camPos.x<c.maxX+0.3&&camPos.z>c.minZ-0.3&&camPos.z<c.maxZ+0.3){
      const dxl=camPos.x-(c.minX-0.3),dxr=(c.maxX+0.3)-camPos.x,dzl=camPos.z-(c.minZ-0.3),dzr=(c.maxZ+0.3)-camPos.z;
      const m=Math.min(dxl,dxr,dzl,dzr);
      if(m===dxl)camPos.x=c.minX-0.3; else if(m===dxr)camPos.x=c.maxX+0.3;
      else if(m===dzl)camPos.z=c.minZ-0.3; else camPos.z=c.maxZ+0.3;
    }
  }
  camera.position.lerp(camPos,Math.min(1,dt*7));
  camera.lookAt(target);
  spinUniforms.uTime.value=performance.now()*0.001;
  // distance culling: raw chunks only within camera range (fog hides the edge)
  if(cityChunks.length && (cullTick=(cullTick+1)%10)===0){
    const R=MOBILE?36:52; chunksVisible=0;
    for(const o of cityChunks){
      const d=o.userData.chunkCenter.distanceTo(camera.position)-o.userData.chunkRadius*0.5;
      // mobile LOD: small detail chunks vanish past 22u, big masses stay to 36u (fog covers edge)
      o.visible = d<R && !(MOBILE && d>22 && o.userData.chunkRadius<1.6);
      if(o.visible) chunksVisible++;
    }
    chunksTotal=cityChunks.length;
  }
  renderer.info.reset();
  if(LOWFX) renderer.render(scene,camera); else composer.render();
}
window.__game={renderer,player,colliders,keys,groundHeight,stats:()=>({calls:renderer.info.render.calls,tris:renderer.info.render.triangles,chunksVisible,chunksTotal,mobile:MOBILE,dpr:renderer.getPixelRatio(),shadow:renderer.shadowMap.enabled}),actions:()=>actions,funnelObjs,state:()=>({grounded,climbing:!!climbing,current:current&&current.getClip().name,spinHeld:!!keys.KeyR,funnelVisible:funnelObjs.some(o=>o.visible),spinTime:actions.Spinjitzu?actions.Spinjitzu.time:null,spinRunning:actions.Spinjitzu?actions.Spinjitzu.isRunning():null}),setCam:(yaw,pitch,dist)=>{camYaw=yaw;camPitch=pitch;camDist=dist;},capture:()=>{if(LOWFX)renderer.render(scene,camera);else composer.render();return renderer.domElement.toDataURL('image/png');}};
tick();
addEventListener('resize',()=>{camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight);if(composer)composer.setSize(innerWidth,innerHeight);});
