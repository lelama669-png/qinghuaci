'use strict';
(()=>{
const $=id=>document.getElementById(id), cfg=window.kilnPack, canvas=$('canvas');
const chapters=['青墨初落','素胚','隔江','捞月','瓷中花','雨巷','初霁','天青','落款'];
const at=[0,18.46,53.71,74.52,89.87,107.36,142.6,178.78,214.32], end=10555268/44100;
const portrait=matchMedia('(max-aspect-ratio:6/5)'), mobile=matchMedia('(pointer:coarse)').matches;
const scenes=['home','countdown','running','paused','lost','finish','intro','loading','error'];
const get=(k,o)=>{try{return localStorage.getItem('kiln2.'+k)??o}catch{return o}};
const set=(k,v)=>{try{localStorage.setItem('kiln2.'+k,v)}catch{}};
const icon=(id,name,label)=>{const el=$(id);el.querySelector('use').setAttribute('href','#i-'+name);el.title=label;el.setAttribute('aria-label',label)};
const beat=60/108;
let audio, buffer, source, volume, epoch=0, entry=0, anchor=0, taps=[], queued='', safeAt=0;
let game,ready=false,warmed=false,fatal=false,mode=0,scene='home',automatic=false,loop=false;
let panel='',timer,fallback,old=-1,part=-1,prevFocus, audioReady=false;
let offset=Number(get('shift',0)), muted=get('mute','0')==='1',lyrics=Number(get('lyrics',0)),lite=get('lite',mobile?'1':'0')==='1';
const stamp=t=>Math.floor(t/60)+':'+String(Math.floor(t%60)).padStart(2,'0');
const home=()=>scene==='home', active=()=>mode===1||mode===2||mode===6;
function unlock(){
 if(audio&&audio.state!=='running')audio.resume().catch(()=>{});
}
function silence(){
 if(source){try{source.stop()}catch{}source.disconnect();source=null}
 taps.length=0;
}
function sound(){
 if(volume)volume.gain.value=muted?0:1;
 icon('sound',muted?'mute':'audio',muted?'打开声音':'静音');
 if($('audioChoice'))$('audioChoice').textContent=muted?'已静音':'开启';
}
function toggleSound(){unlock();muted=!muted;set('mute',+muted);sound()}
$('sound').onclick=toggleSound;sound();
function fail(s){
 if(fatal)return;fatal=true;clearTimeout(fallback);clearTimeout(timer);silence();closePanel();
 $('rotate').hidden=true;$('hud').hidden=true;$('cover').hidden=false;$('actions').hidden=false;
 $('goLabel').textContent='重新载入';$('go').disabled=false;$('go').onclick=()=>location.reload();
 $('watch').disabled=$('practice').disabled=true;$('progress').textContent=s;
}
function watch(){clearTimeout(fallback);fallback=setTimeout(()=>fail('加载时间过长，请检查网络后重试。'),180000)}
function progress(v){
 if(fatal||ready)return;
 watch();
 const n=Math.max(old,Math.round(Math.min(98,v*99)));
 if(old===n)return;
 old=n;$('fill').style.width=n+'%';$('goLabel').textContent='正在研墨　'+n+'%';
 $('progress').textContent=n<85?'首次加载约 24 MB':'首次绘制山水，可能需要半分钟';
}
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function partBytes([file,size,sha]){
 let error;
 for(let i=0;i<3;i++){
  const abort=new AbortController(), timeout=setTimeout(()=>abort.abort(),55000);
  try{
    const res=await fetch(file,{credentials:'same-origin',signal:abort.signal,cache:i?'reload':'default'});
    if(!res.ok)throw Error('HTTP '+res.status);
    const data=new Uint8Array(await res.arrayBuffer());
    if(data.length!==size)throw Error('下载不完整');
    if(crypto.subtle){
      const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),n=>n.toString(16).padStart(2,'0')).join('');
      if(hash!==sha)throw Error('数据错误');
    }
    return data;
  }catch(e){error=e;await delay((i+1)*450)}finally{clearTimeout(timeout)}
 }
 throw error;
}
async function soloFetch(url,options){
 const total=cfg.chunks.reduce((v,c)=>v+c[1],0);
 let loaded=0;
 function emit(type){options.onProgress({type,total,loaded,lengthComputable:true})}
 try{
   const pieces=await Promise.all(cfg.chunks.map(async p=>{const data=await partBytes(p);loaded+=data.length;emit('progress');return data}));
   const zip=new Blob(pieces);
   const native=typeof DecompressionStream==='function';
   const raw=native?await new Response(zip.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer():await zip.arrayBuffer();
   if(native&&raw.byteLength!==cfg.raw)throw Error('展开失败');
   emit('load');return {parsedBody:new Uint8Array(raw)};
 }catch(e){fail('关卡资源未完整载入，请检查网络。');throw e}
}
function command(action){
 if(!game||fatal)return;
 try{game.SendMessage('Kiln','WebPlay',action)}
 catch(e){console.error(e);fail('场景启动失败，请重试。')}
}
function onReady(){
 if(ready||!game||!warmed||!audioReady||fatal)return;
 clearTimeout(fallback);ready=true;
 $('fill').hidden=true;$('goLabel').textContent='开始游戏';
 $('go').disabled=$('watch').disabled=false;$('progress').hidden=true;
 command('lyrics'+lyrics);
 if(queued)launch(queued);
}
function setMode(m,t,turns,flowers,retries,hit){
 if(fatal)return;
 mode=m;scene=scenes[m];document.body.dataset.scene=scene;
 clearTimeout(timer);if(m!==0||warmed)closePanel();
 $('cover').hidden=$('actions').hidden=!home();
 $('hud').hidden=!active();
 $('skip').hidden=m!==6;$('count').hidden=m!==1;
 $('tally').hidden=automatic||m===6;
 $('line').parentElement.hidden=automatic;
 $('transport').hidden=false;
 if(m===0){
   silence();$('rotate').hidden=!queued||!portrait.matches;automatic=loop=false;
   warmed=true;queueMicrotask(onReady);return;
 }
 if(!active())silence();
 if(m===3)settings();
 if(m===4){
   safeAt=performance.now()+300;
   timer=setTimeout(()=>{
     openPanel('lost',hit<0?'落水':'碰壁','<p class="msg">'+chapters[part]+'　·　'+stamp(t)+'　·　已过 '+turns+' 转</p>'+mainButton('retry',loop?'本段重练':'从存档点继续')+alt('new','从头开始')+alt('home','回到首页'));
   },440);
 }
 if(m===5){
   safeAt=performance.now()+3600;
   timer=setTimeout(()=>openPanel('end',automatic?'观赏完毕':'一卷写尽',
     '<p class="msg">'+turns+' 转　·　留印 '+flowers+' / 9'+(automatic?'':'　·　续关 '+retries+' 次')+'</p>'+mainButton('new','再玩一次')+alt('home','回到首页')),3670);
 }
 if(active())setTimeout(()=>{if(active()&&(document.hidden||portrait.matches))pause()},0)
}
function report(m,t,turns,flowers,retries,hit){
 if(fatal)return;
 if(!warmed||m!==mode)setMode(m,t,turns,flowers,retries,hit);
 if(m!==1&&m!==2&&m!==4)return;
 if(automatic)return;
 const ch=at.reduce((p,tm,i)=>t>=tm?i:p,0);
 if(part!==ch){part=ch;$('part').textContent=chapters[ch]}
 const pos=loop?'练习':Math.floor(t*100/end)+'%';
 if($('position').textContent!==pos)$('position').textContent=pos;
 $('line').style.width=100*t/end+'%';
 if($('petals').dataset.n!==String(flowers)){
   $('petals').dataset.n=flowers;
   $('petals').innerHTML=Array.from({length:9},(_,i)=>'<i class="'+(i<flowers?'pressed':'')+'"></i>').join('');
 }
}
function schedule(cue,from,next,demo){
 silence();unlock();
 entry=from;anchor=next;automatic=!!demo;
 const delaySec=automatic?0:offset/1000;
 const start=audio.currentTime+.07;
 epoch=start-cue;
 const sample=cue+delaySec;
 source=audio.createBufferSource();source.buffer=buffer;source.connect(volume);
 source.start(start+Math.max(0,-sample),Math.max(0,sample));
}
function time(){return audio.currentTime-epoch}
function countFrame(){
 if(mode!==1)return;
 const left=Math.min(4,Math.max(1,Math.ceil((anchor-time())/beat-.03)));
 const txt=chapters[part]+'　'+left;
 if($('count').textContent!==txt)$('count').textContent=txt;
 requestAnimationFrame(countFrame);
}
window.kiln={get lite(){return lite},schedule,report(m,...args){
 const prior=mode;report(m,...args);
 if(m===1&&prior!==1)requestAnimationFrame(countFrame)
},time,press(until){return taps.length&&taps[0]<=until?taps.shift():-1}};
function setTurn(e){
 if(panel||!ready||fatal||portrait.matches||document.hidden)return;
 if(mode===6){command('skip');return}
 if(mode===4&&performance.now()>safeAt){command('retry');return}
 if(mode===5&&performance.now()>safeAt){command('home');return}
 if((mode!==2&&mode!==1)||automatic)return;
 const now=time();
 const lag=performance.now()-e.timeStamp;
 const t=now-(lag>0&&lag<750?lag/1000:0);
 if(t>=entry&&taps.length<128)taps.push(t);
}
canvas.addEventListener('pointerdown',e=>{if(e.button===0){e.preventDefault();setTurn(e)}});
canvas.oncontextmenu=e=>e.preventDefault();
function pause(){if(active())command('pause')}
function launch(action){
 if(fatal)return;
 unlock();closePanel();
 if(!ready||portrait.matches){
   queued=action;
   if(portrait.matches){$('rotate').hidden=false;$('rotate').title='轻触取消'}
   else {$('progress').textContent='准备好后将自动开始'}
   return
 }
 queued='';$('rotate').hidden=true;
 automatic=action.startsWith('demo:');loop=action.startsWith('loop:');
 part=-1;
 $('cover').hidden=$('actions').hidden=true;
 canvas.focus({preventScroll:true});command(action)
}
$('go').onclick=()=>launch('play:0');$('watch').onclick=()=>launch('demo:0');$('pause').onclick=pause;
function orient(){
 if(portrait.matches){
    if(active()){pause();$('rotate').hidden=false}
    else if(!home()&&!panel)$('rotate').hidden=false;
 }else{
    $('rotate').hidden=true;
    if(queued&&ready)launch(queued);
 }
}
$('rotate').onclick=()=>{queued='';$('rotate').hidden=true};
portrait.addEventListener?.('change',orient);
document.addEventListener('visibilitychange',()=>{if(document.hidden)pause()});
window.addEventListener('pagehide',pause);
const mainButton=(action,text)=>'<button class="primary" data-act="'+action+'">'+text+'</button>';
const alt=(action,text)=>'<button class="alt" data-act="'+action+'">'+text+'</button>';
function openPanel(kind,heading,markup){
 if(!panel)prevFocus=document.activeElement;
 panel=kind;$('overlay').hidden=false;$('subject').textContent=heading;$('details').innerHTML=markup;
 $('cover').inert=$('actions').inert=$('hud').inert=true;
 $('back').hidden=kind==='lost'||kind==='end';
 ($('details').querySelector('button.selected,button.primary')||$('back')).focus({preventScroll:true})
}
function closePanel(){
 if(!panel)return;
 panel='';$('overlay').hidden=true;$('cover').inert=$('actions').inert=$('hud').inert=false;
 (home()?prevFocus:canvas)?.focus({preventScroll:true})
}
function back(){
 if(mode===3){if(!portrait.matches){unlock();command('resume')}else $('rotate').hidden=false}
 else if(mode===4||mode===5)command('home');else closePanel()
}
$('back').onclick=back;
function guide(){
 openPanel('guide','玩法说明','<div class="guide"><p>线速降低 30%，音乐和转弯节奏不变。跟着音乐轻点画面，或按空格、Z、X。在哪里按下，线就在哪里转弯。</p><p>落水或碰壁后可以从存档点继续。选择「章节练习」可循环练一段，也能从选定章节开始观赏。</p><p>点右上角暂停，或按 P 键，可调整歌词、画质和音频偏移。</p></div>'+mainButton('back','知道了'))
}
$('help').onclick=guide;
let choice=0;
function practice(){
 openPanel('sections','章节练习','<div class="grid">'+chapters.map((n,i)=>'<button data-act="section" data-num="'+i+'" class="'+(choice===i?'selected':'')+'" aria-pressed="'+(choice===i)+'">'+n+'<small>'+stamp(at[i])+'</small></button>').join('')+'</div>'+mainButton('loop','循环练习')+alt('demo','从此处观赏'));
}
$('practice').onclick=practice;
function settings(){
 const row=(title,action,id,text)=>'<div class="setting">'+title+'<button id="'+id+'" data-act="'+action+'">'+text+'</button></div>';
 openPanel('pause','搁笔',row('声音','sound','audioChoice',muted?'已静音':'开启')+row('歌词','lyrics','subChoice',['落墨','逐字','关闭'][lyrics])+row('画质','lite','qualityChoice',lite?'流畅':'倒影')+
 '<div class="setting">音频偏移<span><button data-act="minus" aria-label="减少五毫秒">−</button><span id="shift">'+offset+' ms</span><button data-act="plus" aria-label="增加五毫秒">＋</button></span></div>'+mainButton('resume','继续')+alt('restart','重新开始')+alt('home','回到首页'))
}
function captions(){lyrics=(lyrics+1)%3;set('lyrics',lyrics);command('lyrics'+lyrics);if($('subChoice'))$('subChoice').textContent=['落墨','逐字','关闭'][lyrics]}
function quality(){lite=!lite;set('lite',+lite);command('quality');if($('qualityChoice'))$('qualityChoice').textContent=lite?'流畅':'倒影'}
$('details').onclick=e=>{
 const trg=e.target.closest('button');if(!trg)return;
 const action=trg.dataset.act;
 if(action==='section'){
   choice=Number(trg.dataset.num);
   for(const button of $('details').querySelectorAll('.grid button')){
      button.classList.toggle('selected',button===trg);button.setAttribute('aria-pressed',button===trg)
   }
 }else if(action==='back'||action==='resume')back();
 else if(action==='loop'||action==='demo')launch(action+':'+choice);
 else if(action==='home')command('home');
 else if(action==='new')launch('play:0');
 else if(action==='sound')toggleSound();
 else if(action==='lyrics')captions();
 else if(action==='lite')quality();
 else if(action==='minus'||action==='plus'){
    offset=Math.max(-250,Math.min(350,offset+(action==='plus'?5:-5)));
    set('shift',offset);$('shift').textContent=offset+' ms';
 }else if(action==='retry'||action==='restart'){unlock();command(action)}
};
$('overlay').onclick=e=>{if(e.target===$('overlay')&&home())closePanel()};
const root=document.documentElement;
const full=root.requestFullscreen||root.webkitRequestFullscreen;
if(full&&(document.fullscreenEnabled||document.webkitFullscreenEnabled)){
 $('wide').hidden=false;
 $('wide').onclick=async()=>{
    try{if(document.fullscreenElement||document.webkitFullscreenElement)await(document.exitFullscreen||document.webkitExitFullscreen).call(document);else await full.call(root)}
    catch(e){console.warn(e)}
 };
 function iconFull(){const yes=document.fullscreenElement||document.webkitFullscreenElement;icon('wide',yes?'small':'screen',yes?'退出全屏':'全屏')}
 document.addEventListener('fullscreenchange',iconFull);document.addEventListener('webkitfullscreenchange',iconFull)
}
window.addEventListener('keydown',e=>{
 if(e.repeat||e.altKey||e.ctrlKey||e.metaKey)return;
 const k=e.code;
 if(k==='Escape'&&!$('rotate').hidden){$('rotate').click();return}
 if(panel){
    if((mode===4||mode===5)&&k==='KeyR'){e.preventDefault();launch('play:0');return}
    if(k==='Escape'||k==='KeyP'&&mode===3){e.preventDefault();back()}
    else if(k==='Tab'){
       const targets=[...$('paper').querySelectorAll('button:not([hidden])')];
       const i=targets.indexOf(document.activeElement);
       e.preventDefault();targets[(i+(e.shiftKey?-1:1)+targets.length)%targets.length].focus();
    }
    return
 }
 if(home()){
   if(k==='KeyA'&&ready)launch('demo:0');
   else if((k==='Space'||k==='Enter')&&ready&&!e.target.closest('button')){e.preventDefault();launch('play:0')}
   return;
 }
 if(k==='Escape'||k==='KeyP')pause();
 else if(['Space','KeyZ','KeyX','Enter'].includes(k)){e.preventDefault();setTurn(e)}
 else if(k==='KeyL')captions();
 else if(k==='KeyR'){unlock();command('restart')}
 else if(k==='Home')command('home');
 else if(k==='KeyH')$('hud').hidden=!$('hud').hidden;
 else if(automatic&&mode===2&&['ArrowLeft','ArrowRight'].includes(k)){
    const i=at.reduce((p,t,j)=>time()>=t?j:p,0);
    launch('demo:'+Math.min(8,Math.max(0,i+(k==='ArrowRight'?1:-1))));
 }
});
async function start(){
 try{
    if(!cfg||!window.WebAssembly||!(window.AudioContext||window.webkitAudioContext))return fail('请使用支持 WebGL 2 与网页音频的浏览器。');
    const test=document.createElement('canvas').getContext('webgl2');
    if(!test)return fail('请打开浏览器硬件加速，或用支持 WebGL 2 的浏览器。');
    test.getExtension('WEBGL_lose_context')?.loseContext();
    audio=new (window.AudioContext||window.webkitAudioContext)({latencyHint:'interactive'});
    volume=audio.createGain();volume.connect(audio.destination);sound();
    audio.onstatechange=()=>{if((audio.state==='interrupted'||audio.state==='suspended')&&active())pause()};
    progress(.01);
    const music=(async()=>{
       const response=await fetch('../river.mp3',{credentials:'same-origin'});
       if(!response.ok)throw Error('音乐加载失败');
       buffer=await audio.decodeAudioData(await response.arrayBuffer());
       if(Math.abs(buffer.duration-end)>.13)throw Error('音轨长度不匹配');
       audioReady=true;onReady()
    })();
    const player=(async()=>{
       await new Promise((ok,err)=>{const s=document.createElement('script');s.src=cfg.loader;s.onload=ok;s.onerror=err;document.head.appendChild(s)});
       const area=Math.max(1,innerWidth*innerHeight), cap=mobile?690000:1710000;
       const ratio=Math.min(devicePixelRatio||1,mobile?1.55:2,Math.sqrt(cap/area));
       game=await createUnityInstance(canvas,{
         companyName:'Kiln',productName:'Celadon',productVersion:'1.0',
         dataUrl:cfg.data,frameworkUrl:cfg.framework,codeUrl:cfg.code,
         streamingAssetsUrl:'StreamingAssets',devicePixelRatio:ratio,soloFetch,
         showBanner(txt,type){if(type==='error'){console.error(txt);fail('场景初始化失败，请重试。')}else console.warn(txt)}
       },v=>progress(.02+v*.97));
       onReady();
    })();
    await Promise.all([music,player]);
 }catch(err){console.error(err);fail('载入失败，请检查网络并重试。')}
}
canvas.addEventListener('webglcontextlost',()=>fail('浏览器释放了图形资源，请重新载入。'));
start();
})();
