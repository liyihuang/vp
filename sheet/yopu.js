// 有谱么“另存为”页面（已渲染的简谱 SVG）→ 旋律模型 → MusicXML。纯浏览器解析，不执行页面脚本。
(() => {
  const DIV = 24; // 每个四分音符的时值单位
  const SEMI = [0, 2, 4, 5, 7, 9, 11];
  const LETTERS = 'CDEFGAB';
  const FIFTHS = { C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, 'F#': 6, 'C#': 7, F: -1, Bb: -2, Eb: -3, Ab: -4, Db: -5, Gb: -6, Cb: -7, 'D#': -3, 'G#': -4, 'A#': -2 };
  const TYPES = [[96, 'whole'], [72, 'half', 1], [48, 'half'], [36, 'quarter', 1], [24, 'quarter'], [18, 'eighth', 1], [12, 'eighth'], [9, '16th', 1], [6, '16th'], [3, '32nd']];
  const pitchClass = fifths => ((fifths * 7) % 12 + 12) % 12;
  const midiOf = (n, tonic) => tonic + SEMI[n.d - 1] + 12 * n.oct + n.acc;
  const noteName = s => { const m = /^([A-G])([#b]?)(\d)$/.exec(s.replace('♯', '#').replace('♭', 'b')); return m && 12 * (+m[3] + 1) + SEMI[LETTERS.indexOf(m[1])] + ({ '#': 1, b: -1 }[m[2]] || 0); };

  // 一行谱（一个 svg）里的音符、增时线、小节线、歌词、连线
  function readSystem(svg) {
    const texts = [...svg.querySelectorAll('text')].map(e => ({ s: e.textContent.trim(), x: +e.getAttribute('x'), y: +e.getAttribute('y'), e, cls: e.closest('[class]')?.getAttribute('class') || '' }));
    let notes = texts.filter(t => /^b\d+($| )/.test(t.cls) && !t.cls.includes('lyrics') && /^[0-7]$/.test(t.s))
      .map(t => ({ x: t.x, y: t.y, d: +t.s, id: t.cls.split(' ')[0], size: parseFloat(t.e.style.fontSize) || 11.2 }));
    if (!notes.length) return null;
    // 按字号推算页面缩放比例，所有几何阈值都随之缩放
    const size = notes.map(n => n.size).sort((a, b) => a - b)[notes.length >> 1], k = size / 11.2;
    notes = notes.filter(n => n.size > size * .8); // 倚音是小号数字，练唱时忽略
    const lyrics = {}, marks = [], lines = [], octDots = [], barlines = [], thick = [], dashes = [], brackets = [], curves = [];
    for (const t of texts) {
      if (t.cls.includes('chord-name')) continue;
      if (t.cls.includes('lyrics')) (lyrics[t.cls.split(' ')[0]] ??= []).push(t);
      else if (/^(\d\.)+$/.test(t.s)) marks.push({ x: t.x, ending: t.s.match(/\d/g).map(Number) });
      else if (t.s === '(' || t.s === ')') marks.push({ x: t.x, paren: t.s });
      else if (t.s.startsWith('1=')) marks.push({ x: t.x, key: t.s.slice(2).replace('♯', '#').replace('♭', 'b') });
      else if (t.cls.includes('section')) marks.push({ x: t.x, section: t.s });
    }
    // 拍号：不属于音符的两个数字上下叠放
    const figures = texts.filter(t => !/^b\d+($| )/.test(t.cls) && /^\d+$/.test(t.s));
    for (const top of figures) {
      const under = figures.find(t => Math.abs(t.x - top.x) < k && t.y > top.y && t.y - top.y < 8 * k);
      if (under) marks.push({ x: top.x, meter: [+top.s, +under.s] });
    }
    const accidentals = texts.filter(t => ['\ue260', '\ue261', '\ue262'].includes(t.s));
    for (const e of svg.querySelectorAll('rect')) {
      const [x, w, h] = ['x', 'width', 'height'].map(a => +e.getAttribute(a));
      if (w < k && h > 10 * k) barlines.push(x);
      else if (w < 2 * k && h > 10 * k) { barlines.push(x); thick.push(x); }
      else if (w > 4 * k && w < 7 * k && h < 2 * k) dashes.push(x + w / 2);
    }
    for (const e of svg.querySelectorAll('path')) {
      const d = e.getAttribute('d') || '', cmd = d.replace(/[^A-Za-z]/g, ''), v = (d.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
      if (cmd === 'ML' && v[1] === v[3] && Math.abs(+e.getAttribute('stroke-width') / k - .3636) < .1) lines.push(v);
      else if (cmd === 'MAAZ') octDots.push({ x: v[0] + 1.09 * k, y: v[1] });
      // 三连音括号的竖钩很短；跳房子框线高得多，不能算进来
      else if (cmd === 'MLL' && Math.abs(Math.max(v[1], v[3], v[5]) - Math.min(v[1], v[3], v[5])) < 8 * k) brackets.push(v);
      else if (cmd === 'MQQZ') curves.push([v[0], v[4]]);
      else if (cmd === 'MQLQZ') curves.push([v[0], v.at(-4)]);
    }
    // 加粗小节线旁的一对圆点是反复记号：点在右侧为开始，在左侧为结束；它们不能当作附点
    const repeatDots = new Set();
    const repeats = thick.flatMap(x => [1, -1].flatMap(sign => {
      const pair = octDots.filter(p => (p.x - x) * sign > 2 * k && (p.x - x) * sign < 8 * k);
      if (pair.length < 2) return [];
      pair.forEach(p => repeatDots.add(p));
      return [sign > 0 ? { x, start: true } : { x, end: true }];
    }));
    notes.sort((a, b) => a.x - b.x);
    for (const n of notes) {
      const under = new Set(lines.filter(([a, y, b]) => a <= n.x + .2 * k && b > n.x + k && y > n.y && y - n.y < 6 * k).map(l => Math.round(l[1] * 10))).size;
      let dotted = 0; n.oct = 0; n.acc = 0;
      for (const p of octDots) {
        if (repeatDots.has(p)) continue;
        if (Math.abs(p.x - n.x) < 2 * k) n.oct += p.y > n.y - 4 * k ? -1 : 1;
        else if (p.x - n.x > 3 * k && p.x - n.x < 10 * k && Math.abs(p.y - (n.y - 4 * k)) < 4 * k) dotted++;
      }
      n.dur = DIV / 2 ** under * (2 - 1 / 2 ** dotted);
    }
    // 反复段会在同一个音下面印多行歌词（第一遍、第二遍……），按纵向位置分行
    const rows = Object.values(lyrics).flat().map(t => t.y).sort((a, b) => a - b).filter((y, i, all) => !i || y - all[i - 1] > 5 * k);
    for (const n of notes) {
      n.lines = [];
      for (const t of lyrics[n.id] || []) {
        const row = rows.findLastIndex(y => t.y > y - 5 * k);
        n.lines[row] = (n.lines[row] || '') + t.s;
      }
      n.rows = rows.length;
      n.lyric = n.lines.find(Boolean) || '';
    }
    // 有谱么把升降号画在数字右上角
    for (const a of accidentals) {
      const n = notes.filter(n => a.x > n.x && a.x - n.x < 8 * k).at(-1);
      if (n) n.acc = { '\ue260': -1, '\ue261': 0, '\ue262': 1 }[a.s];
    }
    brackets.sort((a, b) => a[0] - b[0]);
    for (let i = 0; i + 1 < brackets.length; i += 2)
      for (const n of notes) if (n.x >= brackets[i][0] - 4 * k && n.x <= brackets[i + 1].at(-2) + 4 * k) { n.dur *= 2 / 3; n.triplet = true; }
    const jumps = texts.some(t => /D\.\s?[SC]\.|\ue04[5-8]/.test(t.s));
    const width = +svg.getAttribute('width') || 825;
    const edges = [0, ...barlines.sort((a, b) => a - b)];
    if (width - edges.at(-1) > 15 * k) edges.push(width);
    const items = [...marks, ...notes.map(n => ({ x: n.x, note: n })), ...dashes.map(x => ({ x, dash: true }))].sort((a, b) => a.x - b.x);
    return { items, edges, curves, notes, repeats, jumps, width, k };
  }

  function parse(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const systems = [...doc.querySelectorAll('svg')].filter(s => s.querySelector('text')).map(readSystem).filter(Boolean);
    if (!systems.length) throw Error('没找到简谱内容。请在有谱么切到“简谱”样式，等曲谱完整显示后再“另存为”网页。');
    const bars = [];
    let section = '', fifths = null, meter = null, inParen = false, last = null;
    for (const sys of systems) {
      for (let i = 0; i + 1 < sys.edges.length; i++) {
        const [a, b] = [sys.edges[i], sys.edges[i + 1]];
        const events = [], mark = { ending: null };
        mark.repeatStart = sys.repeats.some(r => r.start && Math.abs(r.x - a) < 2 * sys.k);
        mark.repeatEnd = sys.repeats.some(r => r.end && Math.abs(r.x - b) < 2 * sys.k);
        for (const it of sys.items.filter(it => it.x >= a && it.x < b)) {
          if (it.meter) meter = it.meter;
          else if (it.ending) mark.ending = it.ending;
          else if (it.paren) inParen = it.paren === '(';
          else if (it.key !== undefined) fifths = FIFTHS[it.key] ?? fifths;
          else if (it.section) section = it.section;
          else if (it.note) {
            last = Object.assign(it.note, { instrumental: inParen && !it.note.lyric });
            events.push(last);
          } else if (events.length) events.at(-1).dur += DIV;
          else if (last) { // 小节开头的增时线：和上一个音相连
            if (last.d) last.tieNext = true;
            last = { ...last, dur: DIV, lyric: '', lines: [], triplet: false, tieNext: false, held: true };
            events.push(last);
          }
        }
        if (events.length) bars.push({ section, meter, fifths: fifths ?? 0, events, ...mark });
      }
    }
    // 两端同音高的弧线是延音线
    const same = (p, q) => p && q && p.d && p.d === q.d && p.oct === q.oct && p.acc === q.acc;
    systems.forEach((sys, si) => {
      for (const [a, b] of sys.curves) {
        const at = x => sys.notes.findIndex(n => Math.abs(n.x - x) < 3 * sys.k);
        const i = at(a);
        const to = b >= sys.width - sys.k ? systems[si + 1]?.notes[0] : sys.notes[at(b)];
        if (i >= 0 && same(sys.notes[i], to)) sys.notes[i].tieNext = true;
      }
    });

    const played = unroll(bars);

    const lengths = played.map(b => Math.round(b.events.reduce((s, n) => s + n.dur, 0)));
    const count = lengths.reduce((m, v) => m.set(v, (m.get(v) || 0) + 1), new Map());
    const common = [...count].sort((a, b) => b[1] - a[1])[0][0];
    // 页面没标拍号时，按最常见的小节时值推断
    for (const bar of played) bar.meter ||= [Math.max(1, Math.round(common / DIV)), 4];
    const warnings = [];
    const wrong = lengths.flatMap((v, i) => Math.abs(v - played[i].meter[0] * 4 / played[i].meter[1] * DIV) < 1 ? [] : [i + 1]);
    if (wrong.length) warnings.push(`第 ${wrong.slice(0, 8).join('、')} 小节时值与拍号不一致，请对照原谱`);
    if (systems.some(s => s.jumps)) warnings.push('谱里有 D.S./D.C./尾声跳转，暂未展开，请对照原谱');
    if (!/>1=/.test(html)) warnings.push('没读到调号，按 1=C 处理');

    // 用页面的“推荐音域”推断无点音符所在的八度
    const range = [...doc.querySelectorAll('.vocal-range button.pitch')].map(e => noteName(e.textContent.trim()));
    const pc = pitchClass(played[0].fifths);
    const sung = played.flatMap(bar => bar.events.filter(n => n.d && !n.instrumental).map(n => midiOf(n, pitchClass(bar.fifths))));
    let base = 48;
    if (range.length === 2 && range.every(Number.isFinite) && sung.length) {
      const lo = Math.min(...sung), hi = Math.max(...sung);
      const cost = o => Math.abs(lo + o - range[0]) + Math.abs(hi + o - range[1]);
      base = [24, 36, 48, 60, 72].sort((a, b) => cost(a) - cost(b))[0];
    } else warnings.push('没读到推荐音域，请核对八度');

    return {
      title: doc.title.replace(/ 吉他弹唱谱$/, '').trim() || '未命名曲谱',
      bpm: parseInt(doc.querySelector('button[name=tempo] .value')?.textContent, 10) || 70,
      tonic: base + pc, bars: played, warnings,
    };
  }

  // 按实际演唱顺序展开反复和跳房子，并为每一遍选取对应行的歌词
  function unroll(bars) {
    const out = [];
    let start = 0, pass = 1, ending = null, prev = null;
    for (let i = 0; i < bars.length; i++) {
      const bar = bars[i];
      if (bar.repeatStart && i !== start) { start = i; pass = 1; ending = null; }
      if (bar.ending) ending = bar.ending;
      if (ending && !ending.includes(pass)) { // 不属于这一遍的结尾：跳过
        if (bar.repeatEnd) ending = null;
        continue;
      }
      const events = bar.events.map(n => ({ ...n, lyric: n.lines?.[pass - 1] || (n.rows > 1 ? '' : n.lyric) }));
      for (const n of events) {
        // 小节开头的延长线接的是实际唱到的上一个音
        if (n.held && prev) { Object.assign(n, { d: prev.d, oct: prev.oct, acc: prev.acc }); if (n.d) prev.tieNext = true; }
        else if (prev?.tieNext && (n.d !== prev.d || n.oct !== prev.oct || n.acc !== prev.acc)) prev.tieNext = false;
        prev = n;
      }
      out.push({ ...bar, events });
      if (bar.repeatEnd) {
        const times = ending ? Math.max(...ending) + 1 : 2;
        ending = null;
        if (pass < times) { pass++; i = start - 1; }
        else start = i + 1;
      }
    }
    return out;
  }

  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  function toMusicXML(song, { instrumental = false, octave = 0 } = {}) {
    let out = `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="4.0"><work><work-title>${esc(song.title)}</work-title></work><part-list><score-part id="P1"><part-name>人声</part-name></score-part></part-list><part id="P1">`;
    const basePc = pitchClass(song.bars[0].fifths);
    let fifths = null, meter = '', tied = false;
    // 简谱八度点以中央 C 所在八度为基准；男声音域用八度谱号标记，切换八度时点数不变
    const clefShift = Math.floor((song.tonic + 12 * octave) / 12) - 5;
    song.bars.forEach((bar, i) => {
      out += `<measure number="${i + 1}">`;
      const key = bar.fifths !== fifths, time = String(bar.meter) !== meter;
      if (key || time) {
        fifths = bar.fifths; meter = String(bar.meter);
        out += `<attributes>${i ? '' : `<divisions>${DIV}</divisions>`}${key ? `<key><fifths>${fifths}</fifths></key>` : ''}${time ? `<time><beats>${bar.meter[0]}</beats><beat-type>${bar.meter[1]}</beat-type></time>` : ''}${i ? '' : `<clef><sign>G</sign><line>2</line>${clefShift ? `<clef-octave-change>${clefShift}</clef-octave-change>` : ''}</clef>`}</attributes>`;
      }
      if (!i) out += `<direction><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${song.bpm}</per-minute></metronome></direction-type><sound tempo="${song.bpm}"/></direction>`;
      // 转调时把新调的主音放在离原主音最近的位置
      const tonic = song.tonic + ((pitchClass(fifths) - basePc + 18) % 12) - 6 + 12 * octave;
      for (const n of bar.events) {
        const rest = !n.d || (n.instrumental && !instrumental);
        let real = Math.round(n.triplet ? n.dur * 1.5 : n.dur);
        const pieces = [];
        while (real >= 3) { const t = TYPES.find(t => t[0] <= real); pieces.push(t); real -= t[0]; }
        pieces.forEach(([value, type, dot], j) => {
          const stop = !rest && (j > 0 || tied), start = !rest && (j < pieces.length - 1 || n.tieNext);
          let pitch = '<rest/>';
          if (!rest) {
            const midi = midiOf(n, tonic);
            const tonicLetter = LETTERS.indexOf('CGDAEBF'[((fifths % 7) + 7) % 7]);
            const step = (tonicLetter + n.d - 1) % 7;
            const oct = Math.round((midi - SEMI[step]) / 12) - 1;
            const alter = midi - (12 * (oct + 1) + SEMI[step]);
            pitch = `<pitch><step>${LETTERS[step]}</step>${alter ? `<alter>${alter}</alter>` : ''}<octave>${oct}</octave></pitch>`;
          }
          out += `<note>${pitch}<duration>${n.triplet ? value * 2 / 3 : value}</duration>${stop ? '<tie type="stop"/>' : ''}${start ? '<tie type="start"/>' : ''}<type>${type}</type>${dot ? '<dot/>' : ''}`
            + (n.triplet ? '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>' : '')
            + (stop || start ? `<notations>${stop ? '<tied type="stop"/>' : ''}${start ? '<tied type="start"/>' : ''}</notations>` : '')
            + (!rest && j === 0 && n.lyric ? `<lyric><syllabic>single</syllabic><text>${esc(n.lyric)}</text></lyric>` : '')
            + '</note>';
        });
        tied = !rest && !!n.tieNext;
      }
      out += '</measure>';
    });
    return out + '</part></score-partwise>';
  }

  window.Yopu = { parse, toMusicXML };
})();
