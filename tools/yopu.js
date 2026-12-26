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

  // 一个 svg 可能上下并排几个声部（对唱、合唱），按小节线的纵向位置分开读取
  function readSystem(svg) {
    const tall = [...svg.querySelectorAll('rect')].map(e => ['y', 'width', 'height'].map(a => +e.getAttribute(a))).filter(([, w, h]) => w < 3 && h > 10);
    const height = Math.min(...tall.map(t => t[2]));
    const tops = [...new Set(tall.filter(t => t[2] < height * 1.5).map(t => Math.round(t[0])))].sort((a, b) => a - b).filter((y, i, all) => !i || y - all[i - 1] > height);
    const middle = tops.map(y => y + height / 2);
    const staves = (middle.length ? middle : [0]).map((_, i) => readStaff(svg, y => i === middle.reduce((best, m, j) => Math.abs(m - y) < Math.abs(middle[best] - y) ? j : best, 0)));
    if (!staves.some(s => s.notes.length)) return null;
    // 段落名和跳房子只画在最上面，各声部共用
    for (const s of staves.slice(1)) s.items = [...staves[0].items.filter(it => it.section || it.ending), ...s.items.filter(it => !it.section && !it.ending)].sort((a, b) => a.x - b.x);
    return staves;
  }

  // 一个声部的音符、增时线、小节线、歌词、连线
  function readStaff(svg, mine) {
    // 图形所属的音符：最近一层 class 为 b+数字 的分组
    const owner = e => { for (let g = e.closest('g'); g; g = g.parentElement?.closest('g')) { const m = /^b\d+/.exec(g.getAttribute('class') || ''); if (m) return m[0]; } return ''; };
    const texts = [...svg.querySelectorAll('text')].map(e => ({ s: e.textContent.trim(), x: +e.getAttribute('x'), y: +e.getAttribute('y'), e, cls: e.closest('[class]')?.getAttribute('class') || '' }));
    const raw = texts.filter(t => /^b\d+($| )/.test(t.cls) && !t.cls.includes('lyrics') && /^[0-7]$/.test(t.s) && mine(t.y))
      .map(t => ({ x: t.x, y: t.y, d: +t.s, id: t.cls.split(' ')[0], size: parseFloat(t.e.style.fontSize) || 11.2 }));
    // 同一个 b+数字 分组里有多个上下叠放的数字时是钢琴和弦，取最上面的主旋律音
    const groups = new Map();
    for (const n of raw) (groups.get(n.id) || groups.set(n.id, []).get(n.id)).push(n);
    const singles = [...groups.values()].filter(g => g.length === 1).map(g => g[0]);
    // 按单音字号推算页面缩放比例，避免和弦小号数字拉偏基准
    // 整行只有和弦时按和弦字号折算（和弦数字是单音的 11/16）
    const median = list => list.map(n => n.size).sort((a, b) => a - b)[list.length >> 1];
    const size = singles.length ? median(singles) : median(raw) * 16 / 11 || 11.2, k = size / 11.2;
    let notes = [];
    for (const g of groups.values()) {
      if (g.length > 1) {
        g.sort((a, b) => a.y - b.y);
        const top = g[0];
        top.baseY = g.at(-1).y;
        top.ys = g.map(n => n.y);
        notes.push(top);
      } else if (g[0].size > size * .8) { // 倚音是单独的小号数字，练唱时忽略
        notes.push(g[0]);
      }
    }
    const ids = new Set(notes.map(n => n.id));
    const lyrics = {}, marks = [], lines = [], octDots = [], barlines = [], thick = [], dashes = [], brackets = [], curves = [];
    for (const t of texts) {
      if (t.cls.includes('chord-name')) continue;
      if (t.cls.includes('lyrics')) ids.has(t.cls.split(' ')[0]) && (lyrics[t.cls.split(' ')[0]] ??= []).push(t);
      else if (/^(\d\.)+$/.test(t.s)) marks.push({ x: t.x, ending: t.s.match(/\d/g).map(Number) });
      else if (t.s === '(' || t.s === ')') mine(t.y) && marks.push({ x: t.x, paren: t.s });
      else if (t.s.startsWith('1=')) {
        // 调号的升降号有时是文字后面单独画的图形
        const drawn = /chord-acc-(flat|sharp)/.exec(t.e.nextElementSibling?.getAttribute('class') || '')?.[1];
        const key = t.s.slice(2).replace('♯', '#').replace('♭', 'b') + (drawn === 'flat' ? 'b' : drawn === 'sharp' ? '#' : '');
        mine(t.y + 20 * k) && marks.push({ x: t.x, key });
      }
      else if (t.cls.includes('section')) marks.push({ x: t.x, section: t.s });
    }
    // 拍号：不属于音符的两个数字上下叠放
    const figures = texts.filter(t => !t.cls.includes('chord-name') && !/^b\d+($| )/.test(t.cls) && /^\d+$/.test(t.s) && mine(t.y));
    for (const top of figures) {
      const under = figures.find(t => Math.abs(t.x - top.x) < k && t.y > top.y && t.y - top.y < 8 * k);
      if (under) marks.push({ x: top.x, meter: [+top.s, +under.s] });
    }
    // 行首的小节号：靠左、没有上下叠放的数字
    const number = +figures.find(t => t.x < 12 * k && !figures.some(o => o !== t && Math.abs(o.x - t.x) < k))?.s || null;
    const accidentals = texts.filter(t => ['\ue260', '\ue261', '\ue262'].includes(t.s));
    for (const e of svg.querySelectorAll('rect')) {
      const [x, y, w, h] = ['x', 'y', 'width', 'height'].map(a => +e.getAttribute(a));
      if (!mine(y + h / 2)) continue;
      if (w < k && h > 10 * k) barlines.push(x);
      else if (w < 2 * k && h > 10 * k) { barlines.push(x); thick.push(x); }
      else if (w > 4 * k && w < 7 * k && h < 2 * k) dashes.push({ x: x + w / 2, dash: true });
    }
    for (const e of svg.querySelectorAll('path')) {
      const d = e.getAttribute('d') || '', cmd = d.replace(/[^A-Za-z]/g, ''), v = (d.match(/-?\d+(?:\.\d+)?/g) || []).map(Number);
      if (v.length > 1 && !mine(v[1])) continue;
      if (cmd === 'ML' && v[1] === v[3] && Math.abs(+e.getAttribute('stroke-width') / k - .3636) < .1) lines.push(v);
      else if (cmd === 'MAAZ') octDots.push({ x: v[0] + 1.09 * k, y: v[1], id: owner(e) });
      // 三连音括号的竖钩很短；跳房子框线高得多，不能算进来
      else if (cmd === 'MLL' && Math.abs(Math.max(v[1], v[3], v[5]) - Math.min(v[1], v[3], v[5])) < 8 * k) brackets.push(v);
      else if (cmd === 'MQQZ') curves.push([v[0], v[4]]);
      else if (cmd === 'MQLQZ') curves.push([v[0], v[4]]); // 跨行弧线：第一段曲线的终点在行边缘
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
      const baseY = n.baseY ?? n.y;
      const under = new Set(lines.filter(([a, y, b]) => a <= n.x + .2 * k && b > n.x + k && y > baseY && y - baseY < 9 * k).map(l => Math.round(l[1] * 10))).size;
      let dotted = 0; n.oct = 0; n.acc = 0;
      if (n.ys) {
        // 上下两个数字之间的点：从上面的数字往下紧挨着排的是它的低音点，其余是下面数字的高音点
        const between = octDots.filter(p => p.id === n.id && Math.abs(p.x - n.x) < 2 * k && p.y > n.y && p.y < n.ys[1]).map(p => p.y).sort((a, b) => a - b);
        n.oct -= between.filter((y, i) => Math.abs(y - n.y - 2.23 * k * (i + 1)) < .5 * k).length;
      }
      for (const p of octDots) {
        if (repeatDots.has(p) || p.id !== n.id) continue; // 点画在所属音符的分组里，倚音的点不会混进来
        if (Math.abs(p.x - n.x) < 2 * k) {
          if (n.ys) {
            if (p.y < n.y) n.oct += 1;
          } else {
            n.oct += p.y > n.y - 4 * k ? -1 : 1;
          }
        }
        else if (p.x - n.x > 3 * k && p.x - n.x < 10 * k && Math.abs(p.y - (baseY - 4 * k)) < 4 * k) dotted++;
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
    for (const a of accidentals) {
      const n = notes.find(n => n.id === owner(a.e));
      // 和弦里升降号画在所属数字的右上方，只取最上面那个音的
      const gap = y => Math.abs(y - 6.4 * k - a.y);
      if (n && (!n.ys || n.ys.every(y => gap(n.y) <= gap(y)))) n.acc = { '\ue260': -1, '\ue261': 0, '\ue262': 1 }[a.s];
    }
    brackets.sort((a, b) => a[0] - b[0]);
    for (let i = 0; i + 1 < brackets.length; i += 2) {
      const [a, b] = [brackets[i][0], brackets[i + 1].at(-2)];
      const group = notes.filter(n => n.x >= a - 4 * k && n.x <= b + 4 * k);
      const count = +texts.find(t => /^\d+$/.test(t.s) && Math.abs(t.x - (a + b) / 2) < 3 * k && Math.abs(t.y - brackets[i][3]) < 4 * k)?.s || 3;
      if (count !== 5 && count !== 7) { for (const n of group) { n.dur *= 2 / 3; n.triplet = true; } continue; }
      // 五连音、七连音：练唱页面放不下，按三十二分音符取近似，总时值不变
      let at = 0, done = 0;
      for (const n of group) { at += n.dur * 4 / count; n.dur = Math.round(at / 3) * 3 - done; done += n.dur; }
    }
    for (let i = 0; i + 1 < brackets.length; i += 2)
      for (const d of dashes) if (d.x >= brackets[i][0] - 4 * k && d.x <= brackets[i + 1].at(-2) + 4 * k) d.triplet = true;
    const jumps = texts.some(t => /D\.\s?[SC]\.|\ue04[5-8]/.test(t.s));
    const width = +svg.getAttribute('width') || 825;
    const edges = [0, ...barlines.sort((a, b) => a - b)];
    if (width - edges.at(-1) > 15 * k) edges.push(width);
    const items = [...marks, ...notes.map(n => ({ x: n.x, note: n })), ...dashes].sort((a, b) => a.x - b.x);
    return { items, edges, curves, notes, repeats, jumps, width, k, number };
  }

  // 一个声部的所有小节（空小节保留，便于各声部对齐）
  function readBars(systems) {
    const bars = [];
    let section = '', fifths = null, meter = null, inParen = false, last = null;
    for (const sys of systems) {
      for (let i = 0; i + 1 < sys.edges.length; i++) {
        const [a, b] = [sys.edges[i], sys.edges[i + 1]];
        if (b - a < 6 * sys.k) continue; // 双线、反复记号的两条线之间
        const events = [], mark = { ending: null };
        mark.repeatStart = sys.repeats.some(r => r.start && Math.abs(r.x - a) < 6 * sys.k);
        mark.repeatEnd = sys.repeats.some(r => r.end && Math.abs(r.x - b) < 6 * sys.k);
        for (const it of sys.items.filter(it => it.x >= a && it.x < b)) {
          if (it.meter) meter = it.meter;
          else if (it.ending) mark.ending = it.ending;
          else if (it.paren) inParen = it.paren === '(';
          else if (it.key !== undefined) fifths = FIFTHS[it.key] ?? fifths;
          else if (it.section) section = it.section;
          else if (it.note) {
            last = Object.assign(it.note, { instrumental: inParen && !it.note.lyric });
            events.push(last);
          } else if (events.length) events.at(-1).dur += it.triplet ? DIV * 2 / 3 : DIV;
          else if (last) { // 小节开头的增时线：和上一个音相连
            if (last.d) last.tieNext = true;
            last = { ...last, dur: DIV, lyric: '', lines: [], triplet: false, tieNext: false, held: true };
            events.push(last);
          }
        }
        bars.push({ section, meter, fifths: fifths ?? 0, events, sys, ...mark });
      }
    }
    // 相邻且同音高的弧线是延音线，其余是圆滑线
    const same = (p, q) => p && q && p.d && p.d === q.d && p.oct === q.oct && p.acc === q.acc;
    systems.forEach((sys, si) => {
      for (const [a, b] of sys.curves) {
        const at = x => sys.notes.findIndex(n => Math.abs(n.x - x) < 3 * sys.k);
        const i = at(a), j = b >= sys.width - sys.k ? sys.notes.length : at(b);
        const from = sys.notes[i], to = j === sys.notes.length ? systems[si + 1]?.notes[0] : sys.notes[j];
        if (!from || !to) continue;
        if (j === i + 1 && same(from, to)) from.tieNext = true;
        else if (from !== to) { from.slurStart = true; to.slurEnd = true; }
      }
    });
    // 括号里没有歌词的音按伴奏处理，但唱着的音用连线拖过去的部分仍是人声
    let singing = false, slur = false;
    for (const n of bars.flatMap(b => b.events)) {
      if (singing && n.d) n.instrumental = false;
      if (n.slurEnd) slur = false;
      if (n.slurStart && n.d && !n.instrumental) slur = true;
      singing = !!n.d && !n.instrumental && (!!n.tieNext || slur);
    }
    return bars;
  }

  // 原谱每行开头印着小节号，用来核对有没有漏读或多读小节
  function checkBarNumbers(systems, bars) {
    const first = bars[0]?.sys, base = first?.number;
    return systems.map(s => s[0]).filter(s => s.number && base && bars.findIndex(b => b.sys === s) + base !== s.number).map(s => s.number);
  }

  function parse(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const systems = [...doc.querySelectorAll('svg')].filter(s => s.querySelector('text')).map(readSystem).filter(Boolean);
    if (!systems.length) throw Error('没找到简谱内容。请在有谱么切到“简谱”样式，等曲谱完整显示后再“另存为”网页。');
    const count = Math.max(...systems.map(s => s.length));
    const parts = Array.from({ length: count }, (_, i) => readBars(systems.map(s => s[i] || s[0])));
    // 对唱、合唱：每小节取唱词较多的声部，相同则取上面的
    const words = bar => bar.events.reduce((s, n) => s + n.lyric.length, 0);
    const bars = parts[0].map((_, i) => parts.map(p => p[i]).reduce((a, b) => words(b) > words(a) || (!a.events.length && b.events.length) ? b : a)).filter(b => b.events.length);

    const missing = checkBarNumbers(systems, parts[0]);
    const played = unroll(bars);

    const lengths = played.map(b => Math.round(b.events.reduce((s, n) => s + n.dur, 0)));
    const tally = lengths.reduce((m, v) => m.set(v, (m.get(v) || 0) + 1), new Map());
    const common = [...tally].sort((a, b) => b[1] - a[1])[0][0];
    // 页面没标拍号时，按最常见的小节时值推断
    for (const bar of played) bar.meter ||= [Math.max(1, Math.round(common / DIV)), 4];
    const warnings = [];
    const wrong = lengths.flatMap((v, i) => (!i && v < played[0].meter[0] * 4 / played[0].meter[1] * DIV) || Math.abs(v - played[i].meter[0] * 4 / played[i].meter[1] * DIV) < 1 ? [] : [i + 1]);
    if (missing.length) warnings.push(`第 ${missing[0]} 小节之前的小节数与原谱不符，请对照原谱`);
    if (wrong.length) warnings.push(`第 ${wrong.slice(0, 8).join('、')} 小节时值与拍号不一致，请对照原谱`);
    if (systems.some(s => s[0].jumps)) warnings.push('谱里有 D.S./D.C./尾声跳转，暂未展开，请对照原谱');
    if (count > 1) warnings.push(`有 ${count} 个声部，每小节取唱词较多的一个`);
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
      title: doc.title.replace(/ (?:吉他弹唱谱|钢琴独奏谱|尤克里里弹唱谱)$/, '').trim() || '未命名曲谱',
      // 按钮上是弹唱谱的速度；旁边带“原64”时那是原曲速度，优先用它
      bpm: +(/原\s*(\d+(?:\.\d+)?)/.exec(doc.querySelector('button[name=tempo]')?.textContent)?.[1]
        || parseFloat(doc.querySelector('button[name=tempo] .value')?.textContent)) || 70,
      tonic: base + pc, bars: played, warnings,
    };
  }

  // 按实际演唱顺序展开反复和跳房子，并为每一遍选取对应行的歌词
  function unroll(bars) {
    const out = [], sources = [];
    let start = 0, pass = 1, ending = null, prev = null;
    for (let i = 0; i < bars.length; i++) {
      const bar = bars[i];
      if (bar.repeatStart && i !== start) { start = i; pass = 1; ending = null; }
      if (bar.ending) ending = bar.ending;
      if (ending && !ending.includes(pass)) { // 不属于这一遍的结尾：跳过
        if (bar.repeatEnd) ending = null;
        continue;
      }
      const events = bar.events.map(n => ({ ...n }));
      for (const n of events) {
        // 小节开头的延长线接的是实际唱到的上一个音
        if (n.held && prev) { Object.assign(n, { d: prev.d, oct: prev.oct, acc: prev.acc }); if (n.d) prev.tieNext = true; }
        else if (prev?.tieNext && (n.d !== prev.d || n.oct !== prev.oct || n.acc !== prev.acc)) prev.tieNext = false;
        prev = n;
      }
      out.push({ ...bar, events });
      sources.push([i, pass]);
      if (bar.repeatEnd) {
        const times = ending ? Math.max(...ending) + 1 : 2;
        ending = null;
        if (pass < times) { pass++; i = start - 1; }
        else start = i + 1;
      }
    }
    // 休止符隔开的一句里只印了第一行歌词：各遍共用这一行
    const shared = new Set();
    let phrase = [];
    for (const n of [...bars.flatMap(bar => bar.events), { d: 0 }]) {
      if (n.d) { phrase.push(n); continue; }
      if (!phrase.some(m => m.lines?.slice(1).some(Boolean))) phrase.forEach(m => shared.add(m));
      phrase = [];
    }
    // 唱多遍的小节按遍数取歌词行；只唱一次的（第二结尾、反复段之外）取它有的那行
    const visits = sources.reduce((m, [i]) => m.set(i, (m.get(i) || 0) + 1), new Map());
    out.forEach((bar, k) => {
      const [i, pass] = sources[k];
      if (visits.get(i) > 1) bar.events.forEach((n, j) => { n.lyric = n.lines?.[pass - 1] || (n.rows > 1 && !shared.has(bars[i].events[j]) ? '' : n.lyric); });
    });
    // 跳过某个结尾后，连到那里的连线没有终点：去掉
    let open = null;
    for (const n of out.flatMap(bar => bar.events)) {
      if (open && (!n.d || n.slurStart && !n.slurEnd)) { open.slurStart = false; open = null; }
      if (n.slurEnd) open = null;
      if (n.slurStart) open = n;
    }
    if (open) open.slurStart = false;
    return out;
  }

  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  function toMusicXML(song, { instrumental = false, octave = 0 } = {}) {
    let out = `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="4.0"><work><work-title>${esc(song.title)}</work-title></work><part-list><score-part id="P1"><part-name>人声</part-name></score-part>`;
    // 整小节没人唱、但有伴奏音的小节（前奏、间奏、尾声），另放一个钢琴声部
    const solo = bar => !instrumental && bar.events.some(n => n.d) && bar.events.every(n => !n.d || n.instrumental);
    const piano = song.bars.some(solo);
    out += `${piano ? '<score-part id="P2"><part-name>钢琴</part-name></score-part>' : ''}</part-list>`;
    const basePc = pitchClass(song.bars[0].fifths);
    const write = (id, backing) => {
    let fifths = null, meter = '', tied = false, open = false;
    out += `<part id="${id}">`;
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
      if (bar.section && bar.section !== song.bars[i - 1]?.section) out += `<direction placement="above"><direction-type><rehearsal>${esc(bar.section)}</rehearsal></direction-type></direction>`;
      // 转调时把新调的主音放在离原主音最近的位置
      const tonic = song.tonic + ((pitchClass(fifths) - basePc + 18) % 12) - 6 + 12 * octave;
      // 不唱的音连成一段时合并成一个休止，避免伴奏的细碎时值
      const merged = [];
      const play = backing ? solo(bar) : instrumental;
      for (const n of backing && !play ? bar.events.map(n => ({ ...n, d: 0 })) : bar.events) {
        const silent = !n.d || (n.instrumental && !play), prev = merged.at(-1);
        if (silent && prev?.run) { prev.run.push(n); prev.dur += n.dur; }
        else merged.push(silent ? { ...n, d: 0, triplet: false, run: [n] } : n);
      }
      const events = merged.flatMap(n => n.run && (n.run.length === 1 || Math.abs(n.dur / 3 - Math.round(n.dur / 3)) > .01) ? n.run : [n]);
      for (const n of events) {
        const rest = !n.d || (n.instrumental && !play);
        let real = Math.round(n.triplet ? n.dur * 1.5 : n.dur);
        const pieces = [];
        while (real >= 3) { const t = TYPES.find(t => t[0] <= real); pieces.push(t); real -= t[0]; }
        pieces.forEach(([value, type, dot], j) => {
          const stop = !rest && (j > 0 || tied), start = !rest && (j < pieces.length - 1 || n.tieNext);
          const slurStop = open && n.slurEnd && j === pieces.length - 1, slurStart = !rest && n.slurStart && !j;
          if (slurStop) open = false;
          if (slurStart) open = true;
          const marks = (stop ? '<tied type="stop"/>' : '') + (start ? '<tied type="start"/>' : '') + (slurStop && !rest ? '<slur type="stop" number="1"/>' : '') + (slurStart ? '<slur type="start" number="1"/>' : '');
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
            + (marks ? `<notations>${marks}</notations>` : '')
            + (!rest && j === 0 && n.lyric ? `<lyric><syllabic>single</syllabic><text>${esc(n.lyric)}</text></lyric>` : '')
            + '</note>';
        });
        tied = !rest && !!n.tieNext;
      }
      out += '</measure>';
    });
    out += '</part>';
    };
    write('P1', false);
    if (piano) write('P2', true);
    return out + '</score-partwise>';
  }

  window.Yopu = { parse, toMusicXML };
})();
