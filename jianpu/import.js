// 导入 MusicXML / MXL：由 alphaTab 读谱并展开反复，这里只换算成简谱练习室的数据。
const ScoreImport = (() => {
  const TPB = 24, AT = 960 / TPB; // 每个四分音符：本页 24 tick，alphaTab 960 tick
  const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  // 调内音，以及习惯写法的变化音：#1 b3 #4 #5 b7
  const DEGREES = [[1, 0], [1, 1], [2, 0], [3, -1], [3, 0], [4, 0], [4, 1], [5, 0], [5, 1], [6, 0], [7, -1], [7, 0]];
  const SECTION = /^(前奏|主歌|副歌|间奏|尾奏|尾声|桥段|过门|导歌|intro|verse|pre-?chorus|chorus|bridge|interlude|outro|coda)/i;
  const mod12 = n => ((n % 12) + 12) % 12;
  const name = m => NAMES[mod12(m)] + (Math.floor(m / 12) - 1);

  const loaded = {};
  const BASE = document.currentScript?.src || location.href; // 别的页面（interval）也能引用本文件
  const script = src => loaded[src] ??= new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = src; s.onload = ok;
    s.onerror = () => { delete loaded[src]; fail(Error('读谱组件加载失败，请通过网址打开本页')); };
    document.head.append(s);
  });

  const rests = (ticks, lyric = '') => {
    const out = [];
    for (; ticks > 0; ticks -= TPB) out.push({ degree: 0, beats: Math.min(TPB, ticks) / TPB });
    if (out.length && lyric) out[0].lyric = lyric;
    return out;
  };

  // 相邻的休止合并后按拍重写，不保留伴奏的细碎时值
  function tidyRests(bars) {
    for (const b of bars) {
      const out = [];
      let at = 0, from = null;
      const flush = () => {
        if (from === null) return;
        for (let t = from; t < at;) { const next = Math.min(at, (Math.floor(t / TPB) + 1) * TPB); out.push(...rests(next - t)); t = next; }
        from = null;
      };
      for (const n of b.notes) {
        const plain = !n.degree && !n.lyric && !n.tuplet;
        if (plain) from ??= at; else { flush(); out.push(n); }
        at += Math.round(n.beats * TPB);
      }
      flush();
      b.notes = out;
    }
  }

  // 去掉接不上的延音标记（例如反复跳转处），避免误报
  function matchTies(bars) {
    const all = bars.flatMap(b => b.notes.map(n => ({ n, midi: n.degree ? n.midi : null })));
    all.forEach(({ n, midi }, i) => {
      const next = all[i + 1], prev = all[i - 1];
      if (n.tieStart && !(next?.n.tieEnd && midi !== null && next.midi === midi)) delete n.tieStart;
      if (n.tieEnd && !(prev?.n.tieStart && midi !== null && prev.midi === midi)) delete n.tieEnd;
    });
    for (const { n } of all) delete n.midi;
  }

  // .mxl 是 zip：按目录取出主谱文件
  async function unzipScore(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), files = new Map();
    let end = bytes.length - 22;
    while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) return null;
    for (let i = 0, at = view.getUint32(end + 16, true); i < view.getUint16(end + 10, true); i++) {
      const [nameLen, extra, note] = [28, 30, 32].map(o => view.getUint16(at + o, true)), local = view.getUint32(at + 42, true);
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      files.set(new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLen)), { method: view.getUint16(at + 10, true), data: bytes.subarray(start, start + view.getUint32(at + 20, true)) });
      at += 46 + nameLen + extra + note;
    }
    const read = async f => f.method ? new Uint8Array(await new Response(new Blob([f.data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()) : f.data;
    const box = files.get('META-INF/container.xml');
    const root = box && /full-path="([^"]+)"/.exec(new TextDecoder().decode(await read(box)))?.[1];
    const main = files.get(root) || [...files].find(([n]) => /\.(musicxml|xml)$/i.test(n) && !n.startsWith('META-INF'))?.[1];
    return main ? read(main) : null;
  }

  // alphaTab 会忽略直接写在小节里的 <sound tempo>（中途变速常这么写），包进 <direction> 它才认
  async function exposeTempos(bytes) {
    try {
      const xml = bytes[0] === 0x50 && bytes[1] === 0x4b ? await unzipScore(bytes) : bytes;
      const encoding = xml[0] === 0xff && xml[1] === 0xfe ? 'utf-16le' : xml[0] === 0xfe && xml[1] === 0xff ? 'utf-16be' : 'utf-8';
      const doc = new DOMParser().parseFromString(new TextDecoder(encoding).decode(xml), 'application/xml');
      const bare = [...doc.querySelectorAll('measure > sound[tempo]')];
      if (!bare.length) return bytes;
      for (const sound of bare) {
        const direction = doc.createElement('direction');
        sound.replaceWith(direction);
        direction.append(sound);
      }
      return new TextEncoder().encode(new XMLSerializer().serializeToString(doc).replace(/^<\?xml[^>]*\?>/, ''));
    } catch { return bytes; } // 处理不了就原样交给 alphaTab
  }

  async function readScore(bytes) {
    await script(new URL('vendor/alphatab/alphaTab.min.js', BASE).href);
    const settings = new alphaTab.Settings();
    const data = await exposeTempos(bytes);
    let score;
    try { score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(data, settings); }
    catch { throw Error('不是可识别的 MusicXML / MXL 文件'); }
    // 实际演奏顺序（反复、跳房子、D.C./D.S.）直接采用 alphaTab 的结果
    const generator = new alphaTab.midi.MidiFileGenerator(score, settings, new alphaTab.midi.AlphaSynthMidiFileHandler(new alphaTab.midi.MidiFile()));
    generator.generate();
    const order = generator.tickLookup.masterBars.map(b => b.masterBar.index);
    const parts = score.tracks.flatMap(t => t.staves.map((staff, i) => {
      const beats = staff.bars.flatMap(b => b.voices.flatMap(v => v.beats));
      return { staff, name: (t.name || '声部 ' + (t.index + 1)) + (t.staves.length > 1 ? ' · 第 ' + (i + 1) + ' 行谱' : ''),
        lyrics: beats.filter(b => b.lyrics?.some(Boolean)).length, count: beats.filter(b => b.notes.length).length };
    })).filter(p => p.count && !p.staff.isPercussion);
    if (!parts.length) throw Error('文件里没有音符');
    const best = parts.reduce((a, b) => b.lyrics > a.lyrics ? b : a);
    return { score, order, parts, best: parts.indexOf(best) };
  }

  function fromPart({ score, order, parts }, index) {
    const { staff } = parts[index], issues = new Set(), seen = new Map();
    const all = staff.bars.flatMap(b => b.voices.flatMap(v => v.beats));
    // 有些谱把简谱数字当歌词印了一行，去掉
    const digits = /^[0-7#♯b♭·.•'’,\-–—\s\u0307\u0323\u0308\u0324]*$/;
    const lineCount = Math.max(0, ...all.map(b => b.lyrics?.length || 0));
    const lines = [...Array(lineCount).keys()].filter(i => !all.every(b => digits.test(b.lyrics?.[i] || '')));
    const top = b => b.notes.reduce((x, y) => y.realValue > x.realValue ? y : x);
    const pitches = all.filter(b => b.notes.length && !b.graceType).map(b => top(b).realValue);
    const basePc = mod12(staff.bars[0].keySignature * 7);
    // 选一个让高低音点最少的八度
    const root = [36, 48, 60, 72].map(o => o + basePc).map(r => [pitches.reduce((s, p) => s + Math.abs(Math.floor((p - r) / 12)), 0), r]).sort((a, b) => a[0] - b[0])[0][1];
    if (all.some(b => b.graceType)) issues.add('倚音已省略');
    if (all.some(b => b.notes.length > 1)) issues.add('和弦只取最高音');
    if (staff.bars.some(b => b.voices.filter(v => v.beats.some(x => x.notes.length)).length > 1)) issues.add('同一行谱有多个声部，只取第一个');

    const times = i => order.filter(x => x === i).length;
    // 前奏、间奏等人声整小节休止的地方，记下其他声部（钢琴）的音，只用来播放，不显示也不评分
    const others = parts.filter((p, n) => n !== index).map(p => p.staff);
    const held = new Map(); // 还在延音的伴奏音
    const backingFor = i => others.flatMap(s => s.bars[i].voices.flatMap(v => v.beats.filter(b => !b.graceType).flatMap(b => b.notes.map(note => {
      const at = b.displayStart / AT / TPB, beats = b.displayDuration / AT / TPB, midi = note.realValue;
      if (note.isTieDestination && held.has(midi)) { held.get(midi).beats += beats; return null; }
      const n = { at, beats, pitch: midi - root }; // 相对主音，跟着“1 =”一起移调
      held.set(midi, n);
      return n;
    })))).filter(Boolean);
    let maxPass = 1;
    // 中途变速：按演唱顺序记下每个小节的速度；小节后半段才变的，从下一小节算起
    let tempo = score.tempo;
    const tempos = order.map(i => {
      const marks = score.masterBars[i].tempoAutomations;
      for (const m of marks) if (m.ratioPosition < .5) tempo = m.value;
      const now = tempo;
      for (const m of marks) {
        if (m.ratioPosition > 0 && m.value !== now) issues.add('有小节中间变速，本页按整小节处理');
        tempo = m.value;
      }
      return Math.round(now * 10) / 10;
    });
    const bpm = Math.max(30, Math.min(180, tempos[0] || 60));
    const bars = order.map((i, k) => {
      const bar = staff.bars[i], master = score.masterBars[i], pass = seen.get(i) || 0;
      seen.set(i, pass + 1); maxPass = Math.max(maxPass, pass + 1);
      const shift = mod12(bar.keySignature * 7 - basePc + 6) - 6;
      const meter = [master.timeSignatureNumerator, master.timeSignatureDenominator];
      const out = { notes: [], meter, shift };
      if (tempos[k] !== bpm) out.bpm = tempos[k];
      // 段落名：排练记号，或写成普通文字的“前奏”“副歌”等
      const words = bar.voices.flatMap(v => v.beats).map(b => b.text?.trim()).find(t => SECTION.test(t || ''));
      if (master.section || words) out.section = master.section?.text || master.section?.marker || words;
      const voice = bar.voices.find(v => v.beats.some(b => b.notes.length)), beats = voice?.beats.filter(b => !b.graceType) || [];
      const odd = beats.some(b => b.hasTuplet && !(b.tupletNumerator === 3 && b.tupletDenominator === 2) && !(b.tupletNumerator === 6 && b.tupletDenominator === 4));
      // 本页最细到三十二分音符和三连音；更细或其他连音只能取近似
      const at = t => { const x = t / AT; return odd ? Math.round(x / 3) * 3 : Math.round(x); };
      let inexact = odd;
      for (const b of beats) {
        const start = at(b.displayStart), ticks = at(b.displayStart + b.displayDuration) - start;
        if (Math.abs(b.displayDuration / AT - ticks) > .01) inexact = true;
        if (ticks < 2) { inexact = true; continue; }
        const triplet = !odd && b.hasTuplet;
        // 反复的小节按遍数取歌词行；只唱一次的小节（如第二结尾）取有字的那行
        const lyric = (b.lyrics && (lines.length > 1 && times(i) > 1 ? b.lyrics[lines[pass]] : lines.map(l => b.lyrics[l]).find(Boolean))) || '';
        if (!b.notes.length) { out.notes.push(...(triplet ? [{ degree: 0, beats: ticks / TPB, tuplet: 3 }] : rests(ticks, lyric))); continue; }
        const note = top(b), diff = note.realValue - root - shift, [degree, accidental] = DEGREES[mod12(diff)];
        const n = { degree, accidental, octave: Math.floor(diff / 12), beats: ticks / TPB, lyric, midi: note.realValue };
        if (triplet) n.tuplet = 3;
        if (note.isTieOrigin) n.tieStart = true;
        if (note.isTieDestination) n.tieEnd = true;
        if (note.isSlurOrigin) n.slurStart = true;
        if (note.slurOrigin) n.slurEnd = true;
        out.notes.push(n);
      }
      if (!out.notes.length) out.notes = rests(Math.round(meter[0] * 4 / meter[1] * TPB));
      if (!voice) { const backing = backingFor(i); if (backing.length) out.backing = backing; }
      if (inexact) { out.check = true; issues.add('有本页不支持的连音或极短音符，节奏为近似值'); }
      return out;
    });
    if (lines.length > maxPass) issues.add(`有 ${lines.length} 行歌词，只用了前 ${maxPass} 行`);
    tidyRests(bars);
    matchTies(bars);
    return { data: { title: score.title?.trim() || '', tonic: name(root), bpm, meter: bars[0].meter, bars }, notes: [...issues] };
  }

  return { readScore, fromPart };
})();
