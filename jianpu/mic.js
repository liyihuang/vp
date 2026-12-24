// 实时音准面板（麦克风）：目标音、你唱的音、偏差指针和本次练习统计
const showTarget = setTarget;
setTarget = function (m, ref = null) {
  showTarget(m, ref);
  $('target').textContent = m == null ? '—' : midiName(m);
  $('targetHz').textContent = m == null ? '' : freq(m).toFixed(1) + ' Hz';
};
let stream=null,analyser=null,micNode=null,micTimer=null,history=[],micBusy=false;
function estimatePitch(input,sr){
 // YIN cumulative mean normalized difference on a downsampled mono frame.
 let stride=Math.max(1,Math.floor(sr/12000)),rate=sr/stride,len=Math.floor(input.length/stride),x=new Float32Array(len),mean=0;for(let i=0;i<len;i++){let s=0;for(let j=0;j<stride;j++)s+=input[i*stride+j];x[i]=s/stride;mean+=x[i]}mean/=len;let energy=0;for(let i=0;i<len;i++){x[i]-=mean;energy+=x[i]*x[i]}if(Math.sqrt(energy/len)<.008)return null;
 const lo=Math.floor(rate/1050),hi=Math.min(Math.ceil(rate/65),Math.floor(len/2)),window=len-hi,cm=new Float32Array(hi+1);let run=0;cm[0]=1;
 for(let tau=1;tau<=hi;tau++){let d=0;for(let j=0;j<window;j++){let s=x[j]-x[j+tau];d+=s*s}run+=d;cm[tau]=run?d*tau/run:1}
 let best=0;for(let t=lo;t<hi;t++)if(cm[t]<.15){while(t+1<=hi&&cm[t+1]<cm[t])t++;best=t;break}
 if(!best){for(let t=lo;t<=hi;t++)if(!best||cm[t]<cm[best])best=t;if(cm[best]>.23)return null}
 let a=cm[best-1],b=cm[best],c=cm[best+1],den=a-2*b+c,shift=Number.isFinite(den)&&Math.abs(den)>1e-10?clamp((a-c)/(2*den),-.5,.5):0;
 return {hz:rate/(best+shift),confidence:1-b};
}
function median(a){let b=[...a].sort((a,b)=>a-b);return b.length%2?b[(b.length-1)/2]:(b[b.length/2-1]+b[b.length/2])/2}
function paintResults(){for(let [key,arr] of Object.entries(results)){let [i,j]=key.split(':').map(Number);for(let r of cellRefs[i]?.[j]||[]){r.cell.classList.remove('good','bad');if(arr.length>=3)r.cell.classList.add(Math.abs(median(arr))<=35&&arr.filter(x=>Math.abs(x)<=35).length/arr.length>=.65?'good':'bad')}}}
function updateSummary(){let measured=Object.entries(results).filter(([k,a])=>a.length>=3);if(!measured.length){$('micSummary').textContent='尚无足够的有效音高样本。';return}let good=0,abs=0,details=[];for(let [k,a] of measured){let m=median(a);abs+=Math.abs(m);if(Math.abs(m)<=35&&a.filter(x=>Math.abs(x)<=35).length/a.length>=.65)good++;let [i,j]=k.split(':').map(Number);if(Math.abs(m)>35)details.push('第 '+(i+1)+' 节 '+midiName(noteMidi(song.bars[i].notes[j],root))+'  '+(m>0?'+':'')+Math.round(m)+'¢')}
 $('micSummary').textContent='已检测 '+measured.length+' 个音\n基本准确 '+good+' / '+measured.length+'\n平均绝对偏差 '+Math.round(abs/measured.length)+' 音分'+(details.length?'\n\n重点复练\n'+details.slice(-5).join('\n'):'');paintResults()}
function drawTrace(){let canvas=$('trace'),ctx=canvas.getContext('2d'),w=canvas.width,h=canvas.height;ctx.clearRect(0,0,w,h);ctx.fillStyle='#e2f1e4';ctx.fillRect(0,h*.325,w,h*.35);ctx.strokeStyle='#91b1a0';ctx.beginPath();ctx.moveTo(0,h/2);ctx.lineTo(w,h/2);ctx.stroke();ctx.strokeStyle='#176c60';ctx.lineWidth=2;ctx.beginPath();let pen=false;history.forEach((v,i)=>{if(v==null){pen=false;return}let x=(i+216-history.length)*w/215,y=h/2-clamp(v,-100,100)*h/200;if(pen)ctx.lineTo(x,y);else ctx.moveTo(x,y);pen=true});ctx.stroke()}
function clearPitch(msg){$('actual').textContent='—';$('actualHz').textContent='';$('pitchStatus').textContent=msg;$('needle').style.left='50%'}
function micTick(){
 if(!analyser)return;let input=new Float32Array(analyser.fftSize);analyser.getFloatTimeDomainData(input);let pitch=estimatePitch(input,audio.sampleRate),cents=null;
 if(!pitch)clearPitch('等待稳定的人声');else{let h=pitch.hz,m=69+12*Math.log2(h/440);$('actual').textContent=midiName(Math.round(m));$('actualHz').textContent=h.toFixed(1)+' Hz';if(targetMidi==null){$('pitchStatus').textContent='当前无目标音';$('needle').style.left='50%'}else{cents=(m-targetMidi)*100;$('needle').style.left=(50+clamp(cents,-100,100)/2)+'%';$('pitchStatus').textContent=Math.abs(cents)<=35?'音准良好 · '+Math.round(cents)+'¢':(cents>0?'偏高 ':'偏低 ')+Math.round(Math.abs(cents))+'¢';if(playing&&targetRef&&audio.currentTime>targetRef.ready&&audio.currentTime<targetRef.until){let k=targetRef.i+':'+targetRef.j,a=results[k]??=[];a.push(cents);if(a.length>300)a.shift()}}}
 $('mobilePitch').textContent=$('target').textContent+' → '+$('actual').textContent+(cents==null?'':' · '+(cents>=0?'+':'')+Math.round(cents)+'¢');$('mobilePitch').classList.remove('hidden');history.push(cents);if(history.length>216)history.shift();drawTrace();updateSummary()
}
async function stopMic(){try{if(navigator.audioSession)navigator.audioSession.type='playback'}catch{}clearInterval(micTimer);micNode?.disconnect();stream?.getTracks().forEach(t=>t.stop());stream=micNode=analyser=null;$('mic').textContent='开启麦克风';clearPitch('麦克风未开启');$('mobilePitch').classList.add('hidden');updateSummary()}
$('mic').onclick=async()=>{if(micBusy)return;if(stream){stopMic();return}micBusy=true;$('mic').disabled=true;try{await getAudio();if(!navigator.mediaDevices?.getUserMedia)throw Error('浏览器未开放声音输入。请下载文件后用 Chrome 打开，或用 HTTPS / localhost。');try{if(navigator.audioSession)navigator.audioSession.type='play-and-record'}catch{}stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:!$('monitor').checked,noiseSuppression:false,autoGainControl:false},video:false});micNode=audio.createMediaStreamSource(stream);analyser=audio.createAnalyser();analyser.fftSize=4096;micNode.connect(analyser);$('mic').textContent='关闭麦克风';$('pitchStatus').textContent='等待稳定的人声';micTimer=setInterval(micTick,50)}catch(e){await stopMic();status('麦克风：'+e.message,true)}finally{micBusy=false;$('mic').disabled=false}};
$('resetResults').onclick=()=>{results={};els.forEach(el=>el.querySelectorAll('.good,.bad').forEach(c=>c.classList.remove('good','bad')));history=[];drawTrace();updateSummary()};
// 耳返：把麦克风的声音实时送回耳机。开着时关掉回声消除，声音更直接
let monitorGain = null;
const toggleMic = $('mic').onclick;
function routeMonitor() {
  monitorGain?.disconnect();
  monitorGain = null;
  if (!micNode) { $('monitor').checked = false; return; }
  if (!$('monitor').checked) return;
  monitorGain = audio.createGain();
  monitorGain.gain.value = +$('monitorVolume').value;
  micNode.connect(monitorGain).connect(audio.destination);
}
$('mic').onclick = async () => {
  if (micBusy) return;
  await toggleMic();
  routeMonitor();
};
$('monitor').onchange = async () => {
  if (micBusy) return;
  const wanted = $('monitor').checked;
  if (stream) await stopMic(); // 重新开麦，让回声消除的设置生效
  else if (!wanted) return;
  await toggleMic();
  routeMonitor();
};
$('monitorVolume').oninput = () => { if (monitorGain) monitorGain.gain.value = +$('monitorVolume').value; };
$('monitor').checked = false;

drawTrace();updateSummary();
