const $ = id => document.getElementById(id);
// 拖谱视唱：alphaTab 负责排版与播放，这里处理载入、逐节循环和音准
const NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const KEYS = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const midiName = m => NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const mod12 = n => ((n % 12) + 12) % 12;

let api, song = null, ready = false, bar = 0, active = false, gapTimer = null;
let target = null, targetBeat = null, targetSince = 0;
let startTick = 0, synced = false; // synced：播放器已报告到起始小节
const results = new Map(); // beat.id → { beat, bar, cents[] }

const transpose = () => +$('transpose').value;
const status = text => { $('status').textContent = text; };
for (let i = -7; i <= 7; i++) $('transpose').add(new Option(i ? (i > 0 ? '+' : '') + i + ' 半音' : '原调', i, i === 0, i === 0));

// ---------- alphaTab ----------
function createApi() {
  api = new alphaTab.AlphaTabApi($('at'), {
    core: { fontDirectory: new URL('vendor/alphatab/font/', location.href).href, enableLazyLoading: false },
    display: { scale: 1.1 },
    // 调号由页面自己显示，这样移调时简谱数字保持首调唱名
    notation: { elements: { effectNumberedNotationKeySignature: false, effectTempo: false, scoreTitle: false, scoreSubTitle: false, scoreArtist: false, scoreAlbum: false, scoreWords: false, scoreMusic: false, scoreWordsAndMusic: false, trackNames: false } },
    player: {
      playerMode: alphaTab.PlayerMode.EnabledSynthesizer,
      soundFont: new URL('vendor/alphatab/soundfont/sonivox.sf3', location.href).href,
      scrollElement: document.scrollingElement, scrollOffsetY: -170, enableUserInteraction: false,
    },
  });
  api.scoreLoaded.on(score => {
    for (const t of score.tracks) for (const s of t.staves) Object.assign(s, { showNumbered: true, showStandardNotation: false, showTablature: false, showSlash: false });
  });
  api.playerReady.on(() => { ready = true; applySound(); refresh(); });
  api.postRenderFinished.on(() => paintMarks());
  api.error.on(e => status('曲谱处理失败：' + (e?.message || e)));
  api.beatMouseDown.on(beat => playFrom(beat.voice.bar.index));
  api.playedBeatChanged.on(beat => {
    if (!active) return;
    // 跳转后播放器可能先报一次旧位置；单节模式下也忽略相邻小节
    if (beat.voice.bar.index !== bar && (!synced || $('mode').value !== 'all')) return;
    synced = true;
    if (beat.voice.bar.index !== bar) { bar = beat.voice.bar.index; refresh(); }
    setTarget(beat);
  });
  api.playerFinished.on(() => {
    if (!active) return;
    if ($('mode').value === 'loop' && $('gap').checked) {
      setTarget(null);
      gapTimer = setTimeout(() => { if (active) startPlayback(false); }, 60000 / +$('tempo').value);
    } else if ($('mode').value !== 'loop') stop();
  });
}

const bars = () => api.score?.masterBars.length || 0;
const barBeats = i => api.tracks[0].staves[0].bars[i].voices[0].beats;

function setTarget(beat) {
  const note = beat?.notes[0];
  target = note ? note.realValue + transpose() : null;
  targetBeat = note ? beat : null;
  targetSince = performance.now();
  $('target').textContent = target === null ? '—' : midiName(target);
}

function refresh() {
  if (!song || !api.score) return;
  const fifths = api.tracks[0].staves[0].bars[bar].keySignature;
  $('keyLabel').textContent = `1 = ${KEYS[mod12(fifths * 7 + transpose())]}　${bars()} 小节`;
  $('barStatus').textContent = `${bar + 1} / ${bars()} 节`;
  $('prev').disabled = bar === 0;
  $('next').disabled = bar >= bars() - 1;
  $('play').disabled = !ready;
  $('play').textContent = active ? '■ 停止' : '▶ 播放';
  if (!active) {
    setTarget(barBeats(bar).find(b => b.notes.length));
    targetBeat = null; // 未播放时只显示目标音，不记录
  }
}

function applySound() {
  if (!ready || !api.score) return;
  api.changeTrackTranspositionPitch(api.score.tracks, transpose());
  api.changeTrackMute(api.score.tracks, true);
  if (!$('silent').checked) api.changeTrackMute([...api.tracks], false);
  api.metronomeVolume = $('metronome').checked ? 1 : 0;
  api.playbackSpeed = clamp(+$('tempo').value || 70, 30, 200) / api.score.tempo;
}

function startPlayback(countIn) {
  const mode = $('mode').value;
  const masterBar = api.score.masterBars[bar];
  const start = api.tickCache.getMasterBarStart(masterBar);
  startTick = start;
  synced = false;
  api.playbackRange = mode === 'all' ? null : { startTick: start, endTick: start + masterBar.calculateDuration() };
  api.isLooping = mode === 'loop' && !$('gap').checked;
  api.countInVolume = countIn && $('countIn').checked ? 1 : 0;
  api.tickPosition = start;
  setTarget(barBeats(bar).find(b => b.playbackStart === 0));
  api.play();
}

function stop() {
  active = false;
  clearTimeout(gapTimer);
  api.stop();
  refresh();
}

function playFrom(i) {
  if (!ready || !song) return;
  if (active) stop();
  bar = clamp(i, 0, bars() - 1);
  unlockIOS();
  active = true;
  applySound();
  refresh();
  startPlayback(true);
}

// ---------- 载入 ----------
// 练唱用的简化：去掉“数字对照”歌词行（简谱本身就是数字）、倚音和波音记号
function simplify(score) {
  const digits = /^[0-7#♯b♭·.•'’,\-–—\s\u0307\u0323\u0308\u0324]*$/;
  for (const track of score.tracks) for (const staff of track.staves) {
    const beats = staff.bars.flatMap(b => b.voices.flatMap(v => v.beats));
    const lines = Math.max(0, ...beats.map(b => b.lyrics?.length || 0));
    const keep = [...Array(lines).keys()].filter(i => !beats.every(b => digits.test(b.lyrics?.[i] || '')));
    for (const b of beats) {
      if (b.lyrics) b.lyrics = keep.some(i => b.lyrics[i]) ? keep.map(i => b.lyrics[i] || '') : null;
      for (const n of b.notes) n.ornament = alphaTab.model.NoteOrnament.None;
    }
    for (const bar of staff.bars) for (const v of bar.voices) {
      if (!v.beats.some(b => b.graceType)) continue;
      v.beats = v.beats.filter(b => !b.graceType);
      v.beats.forEach((b, i) => { b.index = i; b.graceGroup = null; });
    }
  }
  score.finish(api.settings);
}
async function openFile(file) {
  if (!file) return;
  try {
    if (file.size > 30e6) throw Error('文件过大');
    if (/\.html?$/i.test(file.name)) {
      const parsed = Yopu.parse(await file.text());
      song = { type: 'yopu', title: parsed.title, parsed };
    } else song = { type: 'musicxml', title: file.name.replace(/\.[^.]+$/, ''), bytes: new Uint8Array(await file.arrayBuffer()) };
    $('transpose').value = 0;
    $('octave').value = 0;
    $('instrumental').checked = false;
    load(true);
  } catch (e) { status('打不开：' + e.message); }
}

// fresh：新文件；否则是同一首歌改了显示选项
function load(fresh) {
  if (!api) createApi(); else if (active) stop();
  results.clear();
  updateSummary();
  const yopu = song.type === 'yopu';
  const data = yopu ? new TextEncoder().encode(Yopu.toMusicXML(song.parsed, { instrumental: $('instrumental').checked, octave: +$('octave').value })) : song.bytes;
  let score;
  try { score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(data, api.settings); }
  catch { throw Error('不是可识别的 MusicXML 文件'); }
  simplify(score);
  // 多声部时默认取歌词最多的那一个
  const lyricCount = t => t.staves[0].bars.reduce((s, b) => s + b.voices[0].beats.filter(x => x.lyrics?.length).length, 0);
  const counts = score.tracks.map(lyricCount);
  const track = fresh ? counts.indexOf(Math.max(...counts)) : +$('track').value;
  if (fresh) {
    bar = 0;
    $('track').replaceChildren(...score.tracks.map((t, i) => new Option(t.name || `声部 ${i + 1}`, i)));
    $('track').value = track;
    $('tempo').value = score.tempo;
    status(yopu ? song.parsed.warnings.join('；') : '');
  }
  $('title').textContent = (!yopu && score.title) || song.title;
  $('empty').classList.add('hidden');
  $('instrumentalBox').classList.toggle('hidden', !yopu);
  $('octaveBox').classList.toggle('hidden', !yopu);
  $('trackBox').classList.toggle('hidden', score.tracks.length < 2);
  api.renderScore(score, [track]);
  setTimeout(() => { bar = clamp(bar, 0, bars() - 1); applySound(); refresh(); });
}

$('file').onchange = e => { openFile(e.target.files[0]); e.target.value = ''; };
addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('drag'); });
addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('drag'); });
addEventListener('drop', e => { e.preventDefault(); document.body.classList.remove('drag'); openFile(e.dataTransfer.files[0]); });
if (location.protocol === 'file:') status('请通过 http 打开本页（例如 localhost），直接双击无法载入音色。');

$('play').onclick = () => active ? stop() : playFrom(bar);
function move(step) {
  if (!song) return;
  const to = clamp(bar + step, 0, bars() - 1);
  if (active) playFrom(to); else { bar = to; refresh(); api.tickPosition = api.tickCache?.getMasterBarStart(api.score.masterBars[bar]) ?? 0; }
}
$('prev').onclick = () => move(-1);
$('next').onclick = () => move(1);
addEventListener('keydown', e => {
  if (/INPUT|SELECT|BUTTON/.test(e.target.tagName) || !song) return;
  if (e.code === 'Space') { e.preventDefault(); $('play').click(); }
  if (e.code === 'ArrowLeft') move(-1);
  if (e.code === 'ArrowRight') move(1);
});
for (const id of ['mode', 'gap', 'countIn']) $(id).onchange = () => { if (active) playFrom(bar); };
for (const id of ['silent', 'metronome', 'tempo']) $(id).onchange = applySound;
$('transpose').onchange = () => {
  const was = active;
  if (was) stop();
  results.clear(); updateSummary(); paintMarks(); applySound(); refresh();
  if (was) playFrom(bar);
};
for (const id of ['instrumental', 'octave', 'track']) $(id).onchange = () => load(false);

// ---------- 音准 ----------
let audio, stream = null, analyser = null, micNode = null, micTimer = null, micBusy = false, trail = [];

// iOS：播放一段静音 <audio>，让 Web Audio 不受静音开关影响
function unlockIOS() {
  try { if (navigator.audioSession && !stream) navigator.audioSession.type = 'playback'; } catch {}
  if (unlockIOS.done) return;
  unlockIOS.done = true;
  const n = 800, b = new Uint8Array(44 + n), v = new DataView(b.buffer);
  const w = (o, s) => [...s].forEach((c, i) => b[o + i] = c.charCodeAt(0));
  w(0, 'RIFF'); v.setUint32(4, 36 + n, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); w(36, 'data'); v.setUint32(40, n, true); b.fill(128, 44);
  const a = new Audio(URL.createObjectURL(new Blob([b], { type: 'audio/wav' })));
  a.loop = true; a.setAttribute('playsinline', ''); a.play().catch(() => {});
}

// 降采样后用 YIN 估计基频（沿用简谱练习室的实现）
function estimatePitch(input, sr) {
  const stride = Math.max(1, Math.floor(sr / 12000)), rate = sr / stride, len = Math.floor(input.length / stride), x = new Float32Array(len);
  let mean = 0;
  for (let i = 0; i < len; i++) { let s = 0; for (let j = 0; j < stride; j++) s += input[i * stride + j]; x[i] = s / stride; mean += x[i]; }
  mean /= len;
  let energy = 0;
  for (let i = 0; i < len; i++) { x[i] -= mean; energy += x[i] * x[i]; }
  if (Math.sqrt(energy / len) < .008) return null;
  const lo = Math.floor(rate / 1050), hi = Math.min(Math.ceil(rate / 65), Math.floor(len / 2)), size = len - hi, cm = new Float32Array(hi + 1);
  let run = 0; cm[0] = 1;
  for (let tau = 1; tau <= hi; tau++) { let d = 0; for (let j = 0; j < size; j++) { const s = x[j] - x[j + tau]; d += s * s; } run += d; cm[tau] = run ? d * tau / run : 1; }
  let best = 0;
  for (let t = lo; t < hi; t++) if (cm[t] < .15) { while (t + 1 <= hi && cm[t + 1] < cm[t]) t++; best = t; break; }
  if (!best) { for (let t = lo; t <= hi; t++) if (!best || cm[t] < cm[best]) best = t; if (cm[best] > .23) return null; }
  const a = cm[best - 1], b = cm[best], c = cm[best + 1], den = a - 2 * b + c;
  const shift = Number.isFinite(den) && Math.abs(den) > 1e-10 ? clamp((a - c) / (2 * den), -.5, .5) : 0;
  return rate / (best + shift);
}

const median = a => { const b = [...a].sort((p, q) => p - q), h = b.length >> 1; return b.length % 2 ? b[h] : (b[h - 1] + b[h]) / 2; };
const isGood = c => Math.abs(median(c)) <= 35 && c.filter(x => Math.abs(x) <= 35).length / c.length >= .65;

function paintMarks() {
  const boxes = [];
  for (const { beat, cents } of results.values()) {
    const bounds = cents.length >= 3 && api.boundsLookup?.findBeat(beat)?.visualBounds;
    if (!bounds) continue;
    const el = document.createElement('div');
    el.className = isGood(cents) ? 'good' : 'bad';
    Object.assign(el.style, { left: bounds.x + 'px', top: bounds.y + 'px', width: Math.max(bounds.w, 10) + 'px', height: bounds.h + 'px' });
    boxes.push(el);
  }
  $('marks').replaceChildren(...boxes);
}

function updateSummary() {
  const measured = [...results.values()].filter(r => r.cents.length >= 3);
  if (!measured.length) { $('micSummary').textContent = ''; return; }
  const off = measured.filter(r => Math.abs(median(r.cents)) > 35).slice(-5)
    .map(r => `第 ${r.bar + 1} 节 ${median(r.cents) > 0 ? '偏高' : '偏低'} ${Math.round(Math.abs(median(r.cents)))} 音分`);
  const mean = measured.reduce((s, r) => s + Math.abs(median(r.cents)), 0) / measured.length;
  $('micSummary').textContent = `已检测 ${measured.length} 个音\n基本准确 ${measured.filter(r => isGood(r.cents)).length} / ${measured.length}\n平均偏差 ${Math.round(mean)} 音分` + (off.length ? '\n\n重点复练\n' + off.join('\n') : '');
}

function drawTrace() {
  const canvas = $('trace'), ctx = canvas.getContext('2d'), { width: w, height: h } = canvas;
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#e2f1e4'; ctx.fillRect(0, h * .325, w, h * .35);
  ctx.strokeStyle = '#176c60'; ctx.lineWidth = 3; ctx.beginPath();
  let pen = false;
  trail.forEach((v, i) => {
    if (v === null) { pen = false; return; }
    const x = i / 119 * w, y = h / 2 - clamp(v, -100, 100) / 200 * h;
    pen ? ctx.lineTo(x, y) : ctx.moveTo(x, y); pen = true;
  });
  ctx.stroke();
}

function micTick() {
  if (!analyser) return;
  const input = new Float32Array(analyser.fftSize);
  analyser.getFloatTimeDomainData(input);
  const hz = estimatePitch(input, audio.sampleRate);
  let cents = null;
  if (!hz) { $('actual').textContent = '—'; $('pitchStatus').textContent = '等待稳定的人声'; $('needle').style.left = '50%'; }
  else {
    const midi = 69 + 12 * Math.log2(hz / 440);
    $('actual').textContent = midiName(Math.round(midi));
    if (target === null) { $('pitchStatus').textContent = '当前无目标音'; $('needle').style.left = '50%'; }
    else {
      cents = (midi - target) * 100;
      $('needle').style.left = 50 + clamp(cents, -100, 100) / 2 + '%';
      $('pitchStatus').textContent = Math.abs(cents) <= 35 ? `音准良好 · ${Math.round(cents)}¢` : `${cents > 0 ? '偏高' : '偏低'} ${Math.round(Math.abs(cents))}¢`;
      // 换音后的前 150ms 不计入
      // 预备拍期间播放位置停在起点，不记录
      if (active && targetBeat && api.tickPosition > startTick + 10 && performance.now() - targetSince > 150) {
        const r = results.get(targetBeat.id) || { beat: targetBeat, bar: targetBeat.voice.bar.index, cents: [] };
        r.cents.push(cents);
        if (r.cents.length > 300) r.cents.shift();
        results.set(targetBeat.id, r);
        updateSummary(); paintMarks();
      }
    }
  }
  trail.push(cents);
  if (trail.length > 120) trail.shift();
  drawTrace();
}

function stopMic() {
  clearInterval(micTimer); micNode?.disconnect(); stream?.getTracks().forEach(t => t.stop());
  stream = micNode = analyser = null;
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {}
  $('mic').textContent = '开启麦克风'; $('pitchStatus').textContent = '麦克风未开启'; $('actual').textContent = '—'; $('needle').style.left = '50%';
}

$('mic').onclick = async () => {
  if (micBusy) return;
  if (stream) { stopMic(); return; }
  micBusy = true;
  try {
    audio ??= new (window.AudioContext || window.webkitAudioContext)();
    await audio.resume();
    if (!navigator.mediaDevices?.getUserMedia) throw Error('浏览器未开放声音输入，请用 HTTPS 或 localhost 打开');
    try { if (navigator.audioSession) navigator.audioSession.type = 'play-and-record'; } catch {}
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false } });
    micNode = audio.createMediaStreamSource(stream);
    analyser = audio.createAnalyser(); analyser.fftSize = 4096; micNode.connect(analyser);
    $('mic').textContent = '关闭麦克风'; $('pitchStatus').textContent = '等待稳定的人声';
    micTimer = setInterval(micTick, 90);
  } catch (e) { stopMic(); status('麦克风：' + e.message); }
  finally { micBusy = false; }
};
$('reset').onclick = () => { results.clear(); trail = []; updateSummary(); paintMarks(); drawTrace(); };
addEventListener('pagehide', () => stream?.getTracks().forEach(t => t.stop()));
drawTrace();
