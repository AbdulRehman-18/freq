/** FREQ physical instrument renderer. All meshes and material detail are
 * authored in code; no device photographs or baked UI textures are loaded.
 * One offscreen WebGL2 context draws the live models into DOM-sized canvases.
 * Actual buttons, inputs, LCD and accessible names remain native HTML. */
import * as T from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

type Kind = "radio" | "cassette" | "archive" | "settings" | "recorder";
type Model = {
  scene: T.Scene;
  camera: T.OrthographicCamera;
  knob?: T.Group;
  brush?: T.ShaderMaterial;
  reels?: T.Group[];
  record?: T.Group;
  play?: T.Group;
  led?: T.MeshBasicMaterial;
  key?: T.Group;
  dispose(): void;
};
type Entry = {
  element: HTMLElement;
  canvas: HTMLCanvasElement;
  kind: Kind;
  model?: Model;
  dimension?: string;
  angle: number;
  currentAngle: number;
  playing: boolean;
  time: () => number;
  recording: boolean;
  pressed: string;
  dirty: boolean;
  visible: boolean;
  lastFrame: number;
};
const radians = Math.PI / 180;
const material = (color: number, metalness = 0.25, roughness = 0.62) =>
  new T.MeshStandardMaterial({ color, metalness, roughness });
const metal = () => material(0x77716a, 0.78, 0.32);
const charcoal = () => material(0x191815, 0.28, 0.59);
const bronze = () => material(0x302820, 0.61, 0.49);
const rubber = () => material(0x080806, 0.025, 0.88);
const ink = (color: number) =>
  new T.MeshBasicMaterial({ color, toneMapped: false });
function microfinish<M extends T.Material>(m:M, mode:"paper"|"smoked"|"key"="paper") {
  // Live material finish: fine grain, soft localized studio reflections.
  m.onBeforeCompile = shader => {
    shader.vertexShader="varying vec2 vFreqGrain;\n"+shader.vertexShader.replace("#include <begin_vertex>","#include <begin_vertex>\nvFreqGrain=position.xy;");
    shader.fragmentShader=`varying vec2 vFreqGrain;
      float freqHash(vec2 q){return fract(sin(dot(q,vec2(127.1,311.7)))*43758.5453);}
      float freqNoise(vec2 q){vec2 j=floor(q),f=fract(q);f=f*f*(3.-2.*f);return mix(mix(freqHash(j),freqHash(j+vec2(1,0)),f.x),mix(freqHash(j+vec2(0,1)),freqHash(j+vec2(1,1)),f.x),f.y);}
      `+shader.fragmentShader.replace("#include <color_fragment>",`#include <color_fragment>
        float freqGrain=freqHash(floor(vFreqGrain*550.));
        float freqMottle=.55*freqNoise(vFreqGrain*2.1)+.3*freqNoise(vFreqGrain*5.3)+.15*freqNoise(vFreqGrain*17.);
        diffuseColor.rgb *= ${mode==="paper"?".96+.045*freqGrain+.025*freqMottle":mode==="smoked"?".56+.33*freqMottle+.10*freqGrain": ".79+.17*freqMottle+.05*freqGrain"};
      `);
    if(mode!=="paper")shader.fragmentShader=shader.fragmentShader.replace("#include <emissivemap_fragment>",`#include <emissivemap_fragment>
      ${mode==="smoked"?`float upperReflection=exp(-pow((vFreqGrain.y-1.55)*1.10,2.))*exp(-pow((vFreqGrain.x+1.4)*.28,2.));
      float sideReflection=exp(-pow((vFreqGrain.x+3.95)*2.2,2.))*exp(-pow(vFreqGrain.y*.65,2.));
      float footReflection=exp(-pow((vFreqGrain.y+1.88)*3.4,2.))*exp(-pow((vFreqGrain.x-2.)*.5,2.));
      totalEmissiveRadiance+=vec3(.019,.0155,.0115)*(upperReflection*.72+sideReflection*.54+footReflection*.34)*(0.65+.35*freqMottle);`:
      `float spec=exp(-pow((vFreqGrain.y-.29)*7.,2.))*exp(-pow((vFreqGrain.x+.35)*.62,2.));
      totalEmissiveRadiance+=vec3(.010,.008,.006)*spec;`}
      `);
  };m.customProgramCacheKey=()=>"freq-finish-r4-"+mode;return m;
}
function roundedShape(w: number, h: number, r: number) {
  r = Math.min(r, w / 2, h / 2);
  const x = -w / 2,
    y = -h / 2;
  const p = new T.Shape();
  p.moveTo(x + r, y);
  p.lineTo(x + w - r, y);
  p.quadraticCurveTo(x + w, y, x + w, y + r);
  p.lineTo(x + w, y + h - r);
  p.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  p.lineTo(x + r, y + h);
  p.quadraticCurveTo(x, y + h, x, y + h - r);
  p.lineTo(x, y + r);
  p.quadraticCurveTo(x, y, x + r, y);
  p.closePath();
  return p;
}
function plate(
  parent: T.Object3D,
  w: number,
  h: number,
  r: number,
  d: number,
  x: number,
  y: number,
  z: number,
  m: T.Material,
  bevel = 0.025,
) {
  const g = new T.ExtrudeGeometry(roundedShape(w, h, r), {
    depth: d,
    bevelEnabled: bevel > 0,
    bevelSize: bevel,
    bevelThickness: bevel,
    bevelSegments: 2,
    curveSegments: 8,
    steps: 1,
  });
  const mesh = new T.Mesh(g, m);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}
/** Smooth machined cross-section: one continuous manifold from sidewall through
 * a rolled bevel to the face, or an open ring for a deeply recessed opening. */
function profiled(parent:T.Object3D,w:number,h:number,r:number,profile:readonly [number,number][],x:number,y:number,m:T.Material,cap=true){
  const positions:number[]=[],indices:number[]=[],steps=12,perimeter=4*(steps+1);
  for(const [inset,z] of profile){const a=w/2-inset,b=h/2-inset,rad=Math.max(.008,Math.min(r-inset,a,b));
    for(let corner=0;corner<4;corner++){const start=corner*Math.PI/2;const cx=(corner===0||corner===3?1:-1)*(a-rad);const cy=(corner<2?1:-1)*(b-rad);
      for(let j=0;j<=steps;j++){const angle=start+j*Math.PI/(2*steps);positions.push(cx+rad*Math.cos(angle),cy+rad*Math.sin(angle),z);}}
  }
  for(let layer=0;layer<profile.length-1;layer++)for(let j=0;j<perimeter;j++){let a=layer*perimeter+j,b=layer*perimeter+(j+1)%perimeter,c=a+perimeter,d=b+perimeter;indices.push(a,b,c,b,d,c);}
  if(cap){const end=(profile.length-1)*perimeter,center=positions.length/3;positions.push(0,0,profile[profile.length-1][1]);for(let j=0;j<perimeter;j++)indices.push(end+j,end+(j+1)%perimeter,center);}
  const g=new T.BufferGeometry();g.setAttribute('position',new T.Float32BufferAttribute(positions,3));g.setIndex(indices);g.computeVertexNormals();const mesh=new T.Mesh(g,m);mesh.position.set(x,y,0);parent.add(mesh);return mesh;
}
function cylinder(
  parent: T.Object3D,
  r: number,
  d: number,
  x: number,
  y: number,
  z: number,
  m: T.Material | T.Material[],
  segments = 64,
) {
  const mesh = new T.Mesh(
    new T.CylinderGeometry(r, r, d, segments, 1, false),
    m,
  );
  mesh.rotation.x = Math.PI / 2;
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}
function ring(
  parent: T.Object3D,
  r: number,
  t: number,
  x: number,
  y: number,
  z: number,
  m: T.Material,
) {
  const mesh = new T.Mesh(new T.TorusGeometry(r, t, 6, 72), m);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  return mesh;
}
function xyz(
  w: number,
  h: number,
  l: number,
  t: number,
  bw: number,
  bh: number,
) {
  return {
    x: (l + bw / 2) * w - w / 2,
    y: h / 2 - (t + bh / 2) * h,
    w: bw * w,
    h: bh * h,
  };
}
function screw(scene: T.Object3D, x: number, y: number, scale = 1, angle = 0) {
  const g = new T.Group();
  g.position.set(x, y, 0.25);
  g.scale.setScalar(scale);
  g.rotation.z = angle;
  scene.add(g);
  cylinder(g, 0.155, 0.045, 0, 0, 0, rubber(), 32);
  cylinder(g, 0.122, 0.045, 0, 0, 0.034, bronze(), 32);
  ring(g, 0.112, 0.012, 0, 0, 0.064, metal());
  cylinder(g, 0.091, 0.021, 0, 0, 0.062, material(0x282724, 0.65, 0.42), 28);
  plate(g, 0.116, 0.027, 0.008, 0.006, 0, 0, 0.077, rubber(), 0.003);
  plate(g, 0.027, 0.116, 0.008, 0.006, 0, 0, 0.078, rubber(), 0.003);
}
function shell(scene:T.Object3D,w:number,h:number,r:number){
  const u=Math.min(1,w/9.53);
  // A dark underlying seam, then one continuous rounded cast-metal body with
  // a real broad radius instead of a stack of contrasting concentric outlined plates.
  plate(scene,w-.07*u,h-.07*u,r,.10,0,-.012*u,-.26,rubber(),.026*u);
  const body=profiled(scene,w,h,r,[[.075*u,-.20],[.027*u,-.14],[.020*u,-.07],[.038*u,.012],[.085*u,.090],[.145*u,.143],[.220*u,.174],[.32*u,.189],[.47*u,.194],[.65*u,.195]],0,0,microfinish(material(0x211b16,.69,.42),'smoked'));body.receiveShadow=true;
  const sx=w/2-Math.min(.47,w*.0493),sy=h/2-Math.min(.445,h*.0925),ss=Math.min(1,w/7.5);
  if(sy>.15){screw(scene,-sx,sy,ss,.24);screw(scene,sx,sy,ss,-.50);screw(scene,-sx,-sy,ss,-.45);screw(scene,sx,-sy,ss,.60);}
}
function contactShadow(parent:T.Object3D,x:number,y:number,rx:number,ry:number,z:number,opacity=.64){
  const m=new T.ShaderMaterial({transparent:true,depthWrite:false,toneMapped:false,uniforms:{strength:{value:opacity}},vertexShader:`varying vec2 q;void main(){q=uv*2.-1.;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,fragmentShader:`varying vec2 q;uniform float strength;void main(){float d=length(q);float shade=(1.-smoothstep(.54,1.,d))*strength;gl_FragColor=vec4(0.,0.,0.,shade);}`});
  const mesh=new T.Mesh(new T.PlaneGeometry(rx*2,ry*2),m);mesh.position.set(x,y,z);parent.add(mesh);
}
function insetLCD(scene:T.Object3D,p:ReturnType<typeof xyz>,radius:number){
  const u=Math.min(1,p.w/5.60);
  // Sloping, dark aperture with its optical surface below the surrounding rim.
  profiled(scene,p.w,p.h,radius,[[0,.200],[.025*u,.251],[.070*u,.304],[.109*u,.316],[.151*u,.285],[.199*u,.229],[.238*u,.213]],p.x,p.y,microfinish(material(0x1c1711,.53,.34),'smoked'),false);
  profiled(scene,p.w-.238*u,p.h-.238*u,radius-.103*u,[[0,.262],[.021*u,.246],[.054*u,.215]],p.x,p.y,rubber(),false);
  const glass=new T.MeshPhysicalMaterial({color:0x0a1001,metalness:.03,roughness:.22,clearcoat:.45,clearcoatRoughness:.24,emissive:0x050901,emissiveIntensity:.8});
  plate(scene,p.w-.31*u,p.h-.31*u,radius-.108*u,.009,p.x,p.y,.202,glass,.006*u);
}
/** Analytic concentric machining grain and radial brushed reflection. This
 * is a live material shader on the 3D cylindrical rotor, not a bitmap. */
function brushedMaterial(radius:number,localGrain=false){
  // Multiple soft angular lobes on a real metallic disc, fine randomized rings.
  return new T.ShaderMaterial({uniforms:{radius:{value:radius},rotation:{value:0},localGrain:{value:localGrain?1:0}},
    vertexShader:`varying vec2 vFace;void main(){vFace=position.xz;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec2 vFace;uniform float radius;uniform float rotation;uniform float localGrain;
      float grainHash(vec2 x){return fract(sin(dot(x,vec2(127.1,311.7)))*43758.5453);}
      void main(){vec2 p=vFace/radius;float r=length(p);float a=atan(p.y,p.x)+rotation;
      float key=pow(.5+.5*cos(2.*(a-.72)),1.70);float fill=pow(max(0.,cos(a-2.28)),5.);float softBox=pow(max(0.,cos(a+.85)),5.);
      float fine=r*730.+sin(r*209.)*.8+grainHash(vec2(floor(r*330.),.5))*.4;
      float medium=r*280.+sin(r*88.)*.9;
      float rings=sin(fine)*.012*(1.-smoothstep(1.,7.,fwidth(fine)))+sin(medium)*.009*(1.-smoothstep(1.,6.,fwidth(medium)));
      float grainAngle=a-rotation*localGrain;
      rings+=sin(grainAngle*173.+r*30.)*.007*(1.-smoothstep(1.,6.,fwidth(grainAngle*173.)));
      rings+=localGrain*sin(grainAngle*29.+r*104.)*.010*(1.-smoothstep(1.,6.,fwidth(grainAngle*29.)));
      rings*=mix(1.,.40,localGrain);
      float lum=.215+.43*key+.105*fill+.059*softBox+rings-.055*r+exp(-pow((r-.91)*14.,2.))*.045;
      vec3 c=vec3(lum*1.035,lum*1.007,lum*.955);c=mix(c,vec3(.78,.755,.70),smoothstep(.984,1.,r)*.40);
      c+=vec3(.09)*exp(-r*45.);gl_FragColor=vec4(clamp(c,0.,1.),1.);}`,
    toneMapped:false});
}
function knob(scene:T.Object3D,x:number,y:number,r:number){
  // Raised solid cylinder with broader, physically visible diamond-knurled side.
  contactShadow(scene,x-.025*r,y-.095*r,r*1.19,r*1.22,.225,.85);
  cylinder(scene,r*1.045,.034,x,y,.227,material(0x191612,.48,.55));
  cylinder(scene,r*1.008,.043,x,y,.249,rubber());
  const tilt=new T.Group();tilt.position.set(x-.064*r,y-.048*r,.335);tilt.rotation.set(-.22,.37,0);scene.add(tilt);
  const model=new T.Group();tilt.add(model);
  cylinder(model,r*.946,r*.443,0,0,r*.198,material(0x514b42,.86,.44),112);
  const rows=7,columns=156;const toothGeo=new T.OctahedronGeometry(r*.018,0);
  const teeth=new T.InstancedMesh(toothGeo,material(0xa69d8e,.82,.42),rows*columns);
  const o=new T.Object3D();for(let k=0;k<rows;k++)for(let i=0;i<columns;i++){
    const a=(i+(k%2)*.5)*2*Math.PI/columns;
    o.position.set(Math.cos(a)*r*.940,Math.sin(a)*r*.940,r*(.036+k*.055));
    o.rotation.set(.12,0,a+Math.PI/4);o.scale.set(1.02,1.13,1.38);o.updateMatrix();teeth.setMatrixAt(k*columns+i,o.matrix);
  }model.add(teeth);
  cylinder(model,r*.914,r*.072,0,0,r*.396,material(0x93877a,.88,.30),112);
  ring(model,r*.891,r*.013,0,0,r*.433,material(0xc1b8aa,.82,.33));
  const brush=brushedMaterial(r*.881);cylinder(model,r*.881,r*.014,0,0,r*.439,[metal(),brush,metal()],112);
  plate(model,r*.063,r*.277,r*.031,.009,0,r*.723,r*.452,ink(0xff8004),.009);
  return {model,brush};
}
/** Upper radio only. The spinning axis is exactly perpendicular to the
 * faceplate; a real conical knurled shoulder exposes its depth evenly at 360°.
 * The black collar is fixed; face, marker and knurl are one rotating assembly. */
function radioKnob(scene:T.Object3D,x:number,y:number,r:number){
  contactShadow(scene,x,y-.015*r,r*1.055,r*1.075,.217,.76);
  cylinder(scene,r*1.016,.027,x,y,.221,material(0x171410,.48,.52),128);
  ring(scene,r*.998,r*.012,x,y,.242,material(0x4b4237,.69,.40));
  cylinder(scene,r*.978,.032,x,y,.250,rubber(),128);
  const model=new T.Group();model.position.set(x,y,.272);scene.add(model);
  // Front-facing solid metal body; rounded dark outer wall and a visible
  // machined forty-degree conical shoulder, not a tilted flat disc.
  const section=[[.944,.015],[.953,.045],[.952,.102],[.937,.153],[.909,.201],[.880,.243],[.853,.272],[.840,.282],[.830,.287]];
  const lathe=new T.Mesh(new T.LatheGeometry(section.map(([a,z])=>new T.Vector2(a*r,z*r)),144),material(0x666664,.82,.45));lathe.rotation.x=Math.PI/2;model.add(lathe);
  cylinder(model,r*.943,r*.084,0,0,r*.052,material(0x4f463b,.72,.51),128);
  // Interleaved geometry follows the actual sloping surface of the shoulder.
  // Each tooth is small and physically rotates with the whole indexed rotor.
  const rows=5,columns=132,geo=new T.OctahedronGeometry(r*.014,0);
  const teeth=new T.InstancedMesh(geo,material(0x9b9a94,.81,.48),rows*columns),o=new T.Object3D();
  for(let j=0;j<rows;j++)for(let i=0;i<columns;i++){const a=(i+(j%2)*.5)*2*Math.PI/columns,rr=r*(.929-j*.018),z=r*(.169+j*.027);o.position.set(Math.cos(a)*rr,Math.sin(a)*rr,z);o.rotation.set(.22,0,a+Math.PI/4);o.scale.set(1.04,1.04,.94);o.updateMatrix();teeth.setMatrixAt(j*columns+i,o.matrix);}model.add(teeth);
  ring(model,r*.846,r*.012,0,0,r*.280,material(0xb4b2aa,.86,.35));
  const brush=brushedMaterial(r*.833,true);cylinder(model,r*.833,r*.019,0,0,r*.285,[metal(),brush,metal()],144);
  plate(model,r*.061,r*.253,r*.030,.009,0,r*.692,r*.308,ink(0xff8004),.007);
  return {model,brush};
}
/** Upper radio key assembly: fixed machining seat at the plate surface, thin
 * elastomer gap, one physical moving cap. The collar and cap never overlap the
 * rotor; record LED belongs to the plunger, not a separate floating control. */
function radioKey(scene:T.Object3D,p:ReturnType<typeof xyz>,isRecord:boolean){
  const sr=p.h*.465;
  profiled(scene,p.w,p.h,sr,[[0,.196],[.024,.217],[.052,.237],[.078,.226],[.106,.204]],p.x,p.y,material(0x29231c,.63,.48),false);
  plate(scene,p.w-.15,p.h-.15,sr-.072,.010,p.x,p.y,.202,rubber(),.004);
  const g=new T.Group();g.position.set(p.x,p.y,.28);scene.add(g);
  // Smooth low-rise cap, with a consistently thin compressible dark gasket.
  const profile:[number,number][]=[[.022,-.05],[.009,-.025],[.020,.015],[.043,.045],[.085,.074],[.135,.085]];
  profiled(g,p.w-.17,p.h-.14,sr-.061,profile,0,0,microfinish(material(0x080706,.36,.66),'key'));
  let led:T.MeshBasicMaterial|undefined;
  if(isRecord){const x=-p.w*.318,r=p.h*.292;cylinder(g,r*1.18,.018,x,0,.077,rubber(),64);ring(g,r*1.035,r*.038,x,0,.092,ink(0xff8103));cylinder(g,r*.91,.018,x,0,.091,material(0x12100b,.28,.50),64);led=ink(0xff7900);cylinder(g,r*.446,.020,x,0,.112,led,64);}
  return {g,led};
}
function key(scene:T.Object3D,p:ReturnType<typeof xyz>,isRecord:boolean,accent=false){
  contactShadow(scene,p.x,p.y-.07*p.h,(p.w+.10)/2,(p.h+.10)/2,.219,.73);
  plate(scene,p.w-.035,p.h-.022,p.h*.45,.025,p.x,p.y,.205,rubber(),.025);
  const g=new T.Group();g.position.set(p.x,p.y,.28);scene.add(g);
  // One rounded keycap, curved top and dark socket; press travel still uses the
  // existing .075-unit mechanical motion, driven only by real interaction.
  const ks=Math.min(1,p.h/1.02),kp:[[number,number],...[number,number][]]=[[.028*ks,-.045],[.014*ks,-.02],[.026*ks,.028],[.064*ks,.067],[.106*ks,.098],[.154*ks,.112],[.220*ks,.116]];
  profiled(g,p.w-.13,p.h-.11,p.h*.445,kp,0,0,accent?material(0xd96115,.18,.44):microfinish(material(0x080705,.43,.53),'key'));
  let led:T.MeshBasicMaterial|undefined;if(isRecord){const x=-p.w*.319,r=p.h*.335;
    cylinder(g,r*1.22,.024,x,0,.101,rubber(),64);ring(g,r*1.055,r*.041,x,0,.130,ink(0xff8103));
    cylinder(g,r*.90,.032,x,0,.119,material(0x100d09,.15,.55),64);
    led=ink(0xff7900);cylinder(g,r*.445,.032,x,0,.148,led,64);ring(g,r*.446,.006,x,0,.174,ink(0xf97904));
  }return {g,led};
}
function reel(parent:T.Object3D,x:number,y:number,r:number){
  const group=new T.Group();group.position.set(x,y,.24);parent.add(group);
  cylinder(group,r,.04,0,0,0,material(0x15100b,.26,.85),64);
  for(let n=0;n<7;n++)ring(group,r*(.79+n*.027),r*.009,0,0,.032,material(n%2?0x39291d:0x2b2017,.24,.65));
  cylinder(group,r*.80,.042,0,0,.043,material(0xa99b89,.55,.43),64);ring(group,r*.72,r*.038,0,0,.073,material(0xcfc1ac,.58,.41));
  cylinder(group,r*.535,.028,0,0,.080,material(0x51483d,.46,.61),48);ring(group,r*.46,r*.040,0,0,.1,material(0xd8cbb6,.49,.45));
  cylinder(group,r*.35,.026,0,0,.105,rubber(),40);const m=material(0x8f8070,.44,.54);
  for(let i=0;i<6;i++){const a=i*Math.PI/3;const t=plate(group,r*.11,r*.17,r*.018,.007,Math.cos(a)*r*.37,Math.sin(a)*r*.37,.127,m,.003);t.rotation.z=a-Math.PI/2;}
  return group;
}
function labelPlate(parent:T.Object3D,w:number,h:number,trim:number,x:number,y:number,z:number){
  const q=new T.Shape();q.moveTo(-w/2,-h/2);q.lineTo(w/2,-h/2);q.lineTo(w/2,h/2-trim);q.lineTo(w/2-trim,h/2);q.lineTo(-w/2+trim,h/2);q.lineTo(-w/2,h/2-trim);q.closePath();
  const mesh=new T.Mesh(new T.ExtrudeGeometry(q,{depth:.018,bevelEnabled:true,bevelSize:.006,bevelThickness:.006,bevelSegments:1,curveSegments:3,steps:1}),microfinish(ink(0xd1c0a5)));mesh.position.set(x,y,z);parent.add(mesh);
}
function cassette(scene:T.Scene,w:number,h:number){
  const d=(v:number)=>v*w/4.11;
  plate(scene,w-.04,h-.06,d(.11),d(.050),0,0,.01,material(0x302a24,.56,.64),d(.024));
  plate(scene,w-.09,h-.105,d(.095),d(.052),0,0,.064,material(0x3d352c,.63,.49),d(.013));
  plate(scene,w-.15,h-.165,d(.073),d(.064),0,0,.108,microfinish(material(0x0d0b09,.14,.79),"smoked"),d(.013));
  const lab=xyz(w,h,.063,.102,.87,.326);labelPlate(scene,lab.w,lab.h,d(.09),lab.x,lab.y,.205);
  for(let i=0;i<3;i++){const m=plate(scene,d(.065),lab.h*.72,d(.002),d(.005),lab.x+lab.w*.38+d(i*.104),lab.y,.235,ink(0xe65c13),0);m.rotation.z=-.43;}
  const win=xyz(w,h,.067,.447,.597,.454);plate(scene,win.w,win.h,d(.032),d(.017),win.x,win.y,.18,material(0x29231d,.33,.55),d(.012));
  plate(scene,win.w-.026,win.h-.026,d(.020),.012,win.x,win.y,.210,rubber(),.006);
  plate(scene,win.w*.78,win.h*.69,d(.018),.010,win.x,win.y,.228,microfinish(material(0x211207,.14,.80)),.006);
  const r=win.h*.50;const reels=[reel(scene,win.x-win.w*.278,win.y,r),reel(scene,win.x+win.w*.278,win.y,r)];
  // Physical window trim, visible larger silver hubs and tape winding.
  plate(scene,win.w,.016,.003,.015,win.x,win.y+win.h*.48,.38,material(0x46413a,.48,.53),.003);
  plate(scene,win.w,.018,.003,.014,win.x,win.y-win.h*.48,.38,material(0x1a1612,.33,.67),.003);
  const play=xyz(w,h,.841,.466,.103,.371);cylinder(scene,Math.min(play.w,play.h)*.43,.034,play.x,play.y,.21,rubber(),40);
  cylinder(scene,Math.min(play.w,play.h)*.35,.026,play.x,play.y,.243,material(0x28241f,.29,.69),40);
  for(const [x,y] of [[-.463,.389],[.463,.389],[-.463,-.389],[.463,-.389]])screw(scene,w*x,h*y,d(.37),x*y);
  return reels;
}
/** A complete compact cassette for the Home instrument. Real stacked
 * geometry, winding hubs, spokes, tape path and head access recess. The
 * original archive tile format and upper radio assembly are unchanged. */
function homeCassette(scene:T.Scene,w:number,h:number){
  const body=material(0x1d1b18,.25,.68),edge=material(0x4b453d,.48,.46);
  // Molded plastic two-piece shell with broad rolled corners.
  profiled(scene,w*.975,h*.965,.115,[[0,.025],[.016,.078],[.041,.114],[.073,.126]],0,0,edge);
  profiled(scene,w*.946,h*.920,.105,[[0,.10],[.021,.137],[.049,.167],[.073,.181]],0,0,microfinish(body,"smoked"));
  // Fine molding seam slightly inset; paper print itself has beveled edges.
  profiled(scene,w*.916,h*.866,.085,[[0,.177],[.010,.184],[.020,.177]],0,0,material(0x141310,.24,.68),false);
  const print=xyz(w,h,.079,.106,.842,.260);
  labelPlate(scene,print.w,print.h,.10,print.x,print.y,.208);
  const stripe=ink(0xd45c17);
  for(let i=0;i<3;i++){
    const m=plate(scene,.054,print.h*.73,.002,.004,print.x+print.w*.35+i*.095,print.y,.238,stripe,0);
    m.rotation.z=-.42;
  }
  // Deep smoke-tinted tape window, chamfered from a molded front rim toward
  // the exposed moving reel assemblies; a dark-brown winding bridge.
  const win=xyz(w,h,.139,.386,.722,.301);
  profiled(scene,win.w+.048,win.h+.055,.085,[[0,.187],[.019,.226],[.043,.247],[.073,.201]],win.x,win.y,material(0x37332e,.38,.55),false);
  plate(scene,win.w-.075,win.h-.084,.041,.015,win.x,win.y,.194,rubber(),.004);
  plate(scene,win.w*.75,win.h*.70,.023,.014,win.x,win.y,.213,microfinish(material(0x302117,.23,.77)),.007);
  const r=Math.min(win.h*.43,win.w*.23),sep=win.w*.267;
  // Tape run with slit and tiny guide rails near the lower edge.
  plate(scene,win.w*.68,.035,.008,.012,win.x,win.y-win.h*.294,.245,material(0x634228,.22,.64),.004);
  const reels=[reel(scene,win.x-sep,win.y,r),reel(scene,win.x+sep,win.y,r)];
  plate(scene,win.w*.84,.012,.003,.007,win.x,win.y+win.h*.426,.357,material(0x8b8175,.39,.48),.001);
  // Head access / pinch roller opening is a shaped molded lower part,
  // not another decorative rectangle on the UI.
  const q=new T.Shape(),bw=w*.665,hh=h*.203,top=bw*.77;
  q.moveTo(-bw/2,-hh/2);q.lineTo(bw/2,-hh/2);q.lineTo(top/2,hh/2);q.lineTo(-top/2,hh/2);q.closePath();
  const lower=new T.Mesh(new T.ExtrudeGeometry(q,{depth:.04,bevelEnabled:true,bevelSize:.023,bevelThickness:.018,bevelSegments:2,steps:1,curveSegments:3}),microfinish(material(0x28251f,.28,.64),"key"));
  lower.position.set(0,-h*.365,.175);scene.add(lower);
  for(let i=0;i<2;i++){
    const x=(i===0?-1:1)*w*.243,y=-h*.392;
    cylinder(scene,.079,.014,x,y,.254,rubber(),32);
    ring(scene,.066,.008,x,y,.269,material(0x454139,.39,.5));
    const guideX=(i===0?-1:1)*w*.159;
    cylinder(scene,.048,.015,guideX,-h*.429,.254,rubber(),32);
  }
  plate(scene,w*.155,h*.062,.016,.011,0,-h*.422,.253,rubber(),.004);
  plate(scene,w*.065,.026,.006,.008,0,-h*.422,.268,material(0x94816a,.55,.52),.001);
  // Four optical fasteners plus molded grip ribbing at the lower corners.
  for(const [x,y] of [[-.444,.397],[.444,.397],[-.444,-.391],[.444,-.391]])screw(scene,w*x,h*y,.43,x*y);
  for(const sign of [-1,1])for(let i=0;i<4;i++)plate(scene,.024,h*.095,.002,.006,sign*(w*.423-i*.043),-h*.25,.205,material(0x383530,.22,.72),.002);
  return reels;
}
function makeModel(
  kind: Kind,
  element: HTMLElement,
  environment: T.Texture,
): Model {
  const scene = new T.Scene();
  scene.environment = environment;
  scene.environmentIntensity = 0.47;
  scene.add(new T.AmbientLight(0xfff3e1, 0.09));
  const keyLight = new T.DirectionalLight(0xfff1dc, 1.35);
  keyLight.position.set(-4, 6, 9);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(512, 512);
  Object.assign(keyLight.shadow.camera, {left:-7,right:7,top:5,bottom:-5,near:.1,far:25});
  keyLight.shadow.normalBias = .018;
  keyLight.shadow.bias = -.0003;
  keyLight.shadow.radius = 3;
  scene.add(keyLight);
  const fill = new T.DirectionalLight(0xc7d0d7, 0.4);
  fill.position.set(7, -4, 5);
  scene.add(fill);
  const rim = new T.DirectionalLight(0xffd5a5, 0.23);
  rim.position.set(0, 8, 2);
  scene.add(rim);
  let w = 9.53,
    h = 4.5;
  if (kind === "settings") {
    w = 4.26;
    h = 1.5;
  } else if (kind === "cassette" || kind === "archive") {
    w = 4.11;
    h = kind === "cassette" ? 2.53 : 1.12;
  } else if (kind === "recorder") {
    w = 4.26;
    h = (w * element.clientHeight) / Math.max(1, element.clientWidth);
  }
  const camera = new T.OrthographicCamera(
    -w / 2,
    w / 2,
    h / 2,
    -h / 2,
    0.1,
    40,
  );
  camera.position.set(0, 0, 16);
  camera.lookAt(0, 0, 0);
  const model: Model = {
    scene,
    camera,
    dispose() {
      const geometry = new Set<T.BufferGeometry>(),
        materials = new Set<T.Material>();
      scene.traverse((o) => {
        if (o instanceof T.Mesh) {
          geometry.add(o.geometry);
          for (const m of Array.isArray(o.material) ? o.material : [o.material])
            materials.add(m);
        }
      });
      geometry.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
  if (kind === "radio") {
    shell(scene, w, h, 0.62);
    insetLCD(scene, xyz(w, h, 0.04827, 0.08667, 0.58762, 0.60444), 0.35);
    const p = xyz(w, h, 0.64113, 0.08444, 0.32319, 0.61500),
      k = radioKnob(scene, p.x, p.y, Math.min(p.w, p.h) * 0.492);
    model.knob = k.model;
    model.brush = k.brush;
    const record = radioKey(
      scene,
      xyz(w, h, 0.131, 0.737, 0.297, 0.201),
      true,
    );
    model.record = record.g;
    model.led = record.led;
    model.play = radioKey(
      scene,
      xyz(w, h, 0.529, 0.737, 0.297, 0.201),
      false,
    ).g;
    plate(
      scene,
      0.015,
      0.68,
      0.006,
      0.012,
      0,
      -1.46,
      0.226,
      material(0x5b5044, 0.46, 0.5),
      0.004,
    );
  } else if (kind === "settings") {
    shell(scene, w, h, 0.23);
    insetLCD(scene, xyz(w, h, 0.061, 0.165, 0.573, 0.661), 0.16);
    const k = knob(scene, w * 0.308, 0, h * 0.407);
    model.knob = k.model;
    model.brush = k.brush;
  } else if (kind === "recorder") {
    shell(scene, w, h, 0.23);
    const rect = element.getBoundingClientRect(),
      bezel = element
        .querySelector<HTMLElement>(".recorder-bezel")
        ?.getBoundingClientRect();
    if (bezel && rect.width)
      insetLCD(
        scene,
        xyz(
          w,
          h,
          (bezel.left - rect.left) / rect.width,
          (bezel.top - rect.top) / rect.height,
          bezel.width / rect.width,
          bezel.height / rect.height,
        ),
        0.12,
      );
    const control = element
      .querySelector<HTMLElement>(".mechanical-key")
      ?.getBoundingClientRect();
    if (control && rect.width) {
      const p = xyz(
        w,
        h,
        (control.left - rect.left) / rect.width,
        (control.top - rect.top) / rect.height,
        control.width / rect.width,
        control.height / rect.height,
      );
      model.key = key(scene, p, false, true).g;
    }
  } else model.reels = kind==="cassette"?homeCassette(scene,w,h):cassette(scene,w,h);
  if(kind==="radio"||kind==="settings"||kind==="recorder"){for(const group of [model.knob,model.record,model.play,model.key])group?.traverse(o=>{if(o instanceof T.Mesh)o.castShadow=true;});}else keyLight.castShadow=false;
  return model;
}

class Hardware {
  private entries = new Map<HTMLElement, Entry>();
  private renderer?: T.WebGLRenderer;
  private environment?: T.WebGLRenderTarget;
  private failed = false;
  private raf = 0;
  private reduce = matchMedia("(prefers-reduced-motion: reduce)");
  private lastTick = 0;
  private resize = new ResizeObserver((records) => {
    for (const r of records) {
      const e = this.entries.get(r.target as HTMLElement);
      if (e) e.dirty = true;
    }
    this.request();
  });
  private intersection = new IntersectionObserver((records) => {
    for (const r of records) {
      const e = this.entries.get(r.target as HTMLElement);
      if (e) {
        e.visible = r.isIntersecting;
        e.dirty = true;
        if (!e.visible && e.kind === "archive") { e.model?.dispose(); e.model = undefined; }
      }
    }
    this.request();
  });
  constructor() {
    this.reduce.addEventListener("change", () => {
      for (const e of this.entries.values()) e.dirty = true;
      this.request();
    });
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) {
        for (const e of this.entries.values()) e.dirty = true;
        this.request();
      }
    });
  }
  private start() {
    if (this.renderer || this.failed) return;
    try {
      const canvas = document.createElement("canvas");
      const gl = canvas.getContext("webgl2", {
        alpha: true,
        antialias: true,
        powerPreference: "low-power",
        depth: true,
      });
      if (!gl) throw Error("No WebGL2");
      this.renderer = new T.WebGLRenderer({
        canvas,
        context: gl,
        alpha: true,
        antialias: true,
        powerPreference: "low-power",
      });
      this.renderer.setClearColor(0, 0);
      this.renderer.outputColorSpace = T.SRGBColorSpace;
      this.renderer.toneMapping = T.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 0.98;
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = T.PCFShadowMap;
      const pmrem = new T.PMREMGenerator(this.renderer);
      const room = new RoomEnvironment();
      this.environment = pmrem.fromScene(room, 0.04);
      room.dispose();
      pmrem.dispose();
      canvas.addEventListener("webglcontextlost", (ev) => {
        ev.preventDefault();
        this.fallback();
      });
    } catch {
      this.fallback();
    }
  }
  private fallback() {
    this.failed = true;
    for (const e of this.entries.values()) {
      e.element.dataset.hardwareRenderer = "css";
      e.canvas.hidden = true;
      e.model?.dispose();
      e.model = undefined;
    }
    this.environment?.dispose();
    this.renderer?.dispose();
    this.renderer = undefined;
    this.resize.disconnect(); this.intersection.disconnect(); this.entries.clear();
  }
  attach(element: HTMLElement, kind: Kind) {
    if (this.entries.has(element)) return;
    this.start();
    if (this.failed) { element.dataset.hardwareRenderer = "css"; return; }
    const canvas = document.createElement("canvas");
    canvas.className = "hardware-canvas";
    canvas.setAttribute("aria-hidden", "true");
    canvas.hidden = true;
    element.prepend(canvas);
    element.dataset.hardwareRenderer = "css";
    const e: Entry = {
      element,
      canvas,
      kind,
      angle: 0,
      currentAngle: 0,
      playing: false,
      time: () => 0,
      recording: false,
      pressed: "",
      dirty: true,
      visible: false,
      lastFrame: 0,
    };
    this.entries.set(element, e);
    this.resize.observe(element);
    this.intersection.observe(element);
    this.request();
    return e;
  }
  angle(element: HTMLElement, angle: number) {
    const e = this.entries.get(element);
    if (e) {
      e.angle = angle * radians;
      e.dirty = true;
      this.request();
    }
  }
  playing(element: HTMLElement, active: boolean, time?: () => number) {
    const e = this.entries.get(element);
    if (e) {
      e.playing = active;
      if (time) e.time = time;
      e.dirty = true;
      this.request();
    }
  }
  recording(element: HTMLElement, active: boolean) {
    const e = this.entries.get(element);
    if (e) {
      e.recording = active;
      e.dirty = true;
      this.request();
    }
  }
  press(element: HTMLElement, key: string) {
    const e = this.entries.get(element);
    if (e) {
      e.pressed = key;
      e.dirty = true;
      this.request();
    }
  }
  release(element: HTMLElement, key: string) {
    // A previously focused key can blur after another key's pointerdown.
    // Release only the matching plunger so focus transitions cannot cancel it.
    if (this.entries.get(element)?.pressed === key) this.press(element, "");
  }
  private request() {
    if (!this.raf && !this.failed && !document.hidden)
      this.raf = requestAnimationFrame((t) => this.frame(t));
  }
  private frame(time: number) {
    this.raf = 0;
    if (this.failed || !this.renderer || !this.environment || document.hidden)
      return;
    if (time - this.lastTick < 29) {
      this.request();
      return;
    }
    const dt = Math.max(0.001, Math.min(0.08, (time - this.lastTick) / 1000));
    this.lastTick = time;
    let again = false;
    for (const [element, e] of this.entries) {
      if (!element.isConnected) {
        e.model?.dispose();
        this.resize.unobserve(element);
        this.intersection.unobserve(element);
        this.entries.delete(element);
        continue;
      }
      if (!e.visible) continue;
      const w = element.clientWidth,
        h = element.clientHeight;
      if (!w || !h) continue;
      const spinning =
        e.playing && !this.reduce.matches && e.kind === "cassette";
      const moving = Math.abs(e.angle - e.currentAngle) > 0.001;
      if (!e.dirty && !spinning && !moving) continue;
      const dimension = e.kind === "recorder" ? `${w}:${h}` : e.kind;
      try {
        if (!e.model || e.dimension !== dimension) {
          e.model?.dispose();
          e.model = makeModel(e.kind, element, this.environment.texture);
          e.dimension = dimension;
          e.currentAngle = e.angle;
        }
        if (this.reduce.matches || Math.abs(e.angle - e.currentAngle) < 0.002)
          e.currentAngle = e.angle;
        else
          e.currentAngle += (e.angle - e.currentAngle) * Math.min(1, dt * 15);
        const m = e.model;
        if (m.knob) m.knob.rotation.z = -e.currentAngle;
        if (m.brush) m.brush.uniforms.rotation.value = e.currentAngle;
        if (m.reels) {
          const t = e.time();
          m.reels[0].rotation.z = this.reduce.matches ? 0 : -t * 1.85;
          m.reels[1].rotation.z = this.reduce.matches ? 0 : -t * 2.15;
        }
        // The front view stays orthographic so HTML controls align exactly.
        // A small real inset makes the recessed plunger visible from head-on.
        if (m.record) {
          const pressed = e.pressed === "record";
          m.record.position.z = .28 - (pressed ? .075 : 0);
          m.record.scale.set(1, 1, 1);
        }
        if (m.play) {
          const pressed = e.pressed === "play" || e.playing;
          m.play.position.z = .28 - (pressed ? .075 : 0);
          m.play.scale.set(1, 1, 1);
        }
        if (m.key) {
          const pressed = e.pressed === "key";
          m.key.position.z = .28 - (pressed ? .075 : 0);
          m.key.scale.set(pressed ? .973 : 1, pressed ? .94 : 1, 1);
        }
        if (m.led) m.led.color.setHex(e.recording ? 0xffb42a : 0xff7900);
        const ratio = Math.min(
          2,
          window.devicePixelRatio || 1,
          Math.sqrt(650000 / (w * h)),
        );
        const pw = Math.max(1, Math.ceil(w * ratio)),
          ph = Math.max(1, Math.ceil(h * ratio));
        if (e.canvas.width !== pw || e.canvas.height !== ph) {
          e.canvas.width = pw;
          e.canvas.height = ph;
        }
        this.renderer.setSize(pw, ph, false);
        this.renderer.render(m.scene, m.camera);
        const ctx = e.canvas.getContext("2d");
        if (!ctx) throw Error("No display canvas");
        ctx.clearRect(0, 0, pw, ph);
        ctx.drawImage(this.renderer.domElement, 0, 0);
        e.canvas.hidden = false;
        element.dataset.hardwareRenderer = "webgl";
        e.canvas.dataset.triangles = String(
          this.renderer.info.render.triangles,
        );
        e.canvas.dataset.drawCalls = String(this.renderer.info.render.calls);
        e.canvas.dataset.angle = String(
          Math.round((e.currentAngle / radians) * 10) / 10,
        );
        e.canvas.dataset.reel = String(Math.round(e.time() * 100) / 100);
        e.canvas.dataset.frame = String(++e.lastFrame);
        e.canvas.dataset.keyDepth = String((m.record?.position.z ?? .28).toFixed(3));
        e.canvas.dataset.playDepth = String((m.play?.position.z ?? .28).toFixed(3));
        e.canvas.dataset.led = String(e.recording);
        e.dirty = false;
        if (spinning || Math.abs(e.angle - e.currentAngle) > 0.002)
          again = true;
      } catch {
        this.fallback();
        return;
      }
    }
    if (again) this.request();
  }
}
export const hardware3D = new Hardware();
export function physicalKey(
  host: HTMLElement,
  button: HTMLElement,
  name: string,
) {
  const down = () => hardware3D.press(host, name),
    up = () => hardware3D.release(host, name);
  button.addEventListener("pointerdown", down);
  for (const event of ["pointerup", "pointercancel", "pointerleave", "blur"])
    button.addEventListener(event, up);
  button.addEventListener("keydown", (e) => {
    if (e.key === " " || e.key === "Enter") down();
  });
  button.addEventListener("keyup", up);
}
