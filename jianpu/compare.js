// 原谱对照：把导入时的原文件交给 alphaTab 直接排版，不经过本站的换算和绘制，用来检查本站有没有画错。
const Compare = (() => {
  const $ = id => document.getElementById(id);
  // 原文件比较大，存 IndexedDB；换算后的曲谱仍在 localStorage
  const db = () => new Promise((ok, fail) => {
    const r = indexedDB.open('sight-read-files', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files');
    r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error);
  });
  async function store(mode, run) {
    const d = await db();
    try { return await new Promise((ok, fail) => { const t = d.transaction('files', mode), q = run(t.objectStore('files')); t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => fail(t.error); }); }
    finally { d.close(); }
  }
  const memory = {}; // 浏览器不许存储时，本次打开期间仍可对照
  async function save(id, bytes, part) { memory[id] = { bytes, part }; try { await store('readwrite', s => s.put({ bytes, part }, id)); } catch {} if (open) show(id); }
  let fallback = async () => null; // 曲库里的歌直接读文件
  const load = async id => memory[id] || await fallback(id).catch(() => null) || await store('readonly', s => s.get(id)).catch(() => null);

  let api, order = [], open = false, shown = null, wanted = null, current = 0, jump = () => {};
  const message = text => { $('compareInfo').textContent = text; };

  function apply() {
    const numbered = $('compareStyle').value === 'numbered';
    for (const t of api.score.tracks) for (const s of t.staves) Object.assign(s, { showNumbered: numbered, showStandardNotation: !numbered, showTablature: false, showSlash: false });
  }
  function create() {
    api = new alphaTab.AlphaTabApi($('compareScore'), {
      core: { fontDirectory: new URL('vendor/alphatab/font/', location.href).href, enableLazyLoading: false, useWorkers: false },
      display: { scale: .95 }, player: { playerMode: alphaTab.PlayerMode.Disabled },
    });
    api.postRenderFinished.on(() => highlight(current));
    api.error.on(e => message('原谱排版失败：' + (e?.message || e)));
    // 点原谱的小节，左边跳到对应小节；有反复时取离当前最近的一遍
    $('compareScore').addEventListener('click', e => {
      const box = $('compareScore').getBoundingClientRect(), beat = api.boundsLookup?.getBeatAtPos(e.clientX - box.left, e.clientY - box.top);
      if (!beat) return;
      const hits = order.flatMap((x, i) => x === beat.voice.bar.index ? [i] : []);
      if (hits.length) jump(hits.reduce((a, b) => Math.abs(b - current) < Math.abs(a - current) ? b : a));
    });
  }

  async function show(id) {
    wanted = id;
    if (!open) return;
    const mark = $('compareMark'); mark.style.display = 'none';
    const file = await load(id);
    if (wanted !== id || !open) return;
    if (!file) { shown = null; $('compareScore').style.display = 'none'; message('这首歌没有保存原文件。重新导入一次 MusicXML 就能对照。'); return; }
    message('正在排版…'); $('compareScore').style.display = '';
    try {
      const read = await ScoreImport.readScore(file.bytes);
      if (wanted !== id || !open) return;
      if (!api) create();
      order = read.order;
      const part = read.parts[file.part] || read.parts[read.best], track = part.staff.track;
      shown = id; api.score = null;
      for (const t of read.score.tracks) for (const s of t.staves) Object.assign(s, { showNumbered: $('compareStyle').value === 'numbered', showStandardNotation: $('compareStyle').value !== 'numbered', showTablature: false, showSlash: false });
      api.renderScore(read.score, [track.index]);
    } catch (e) { message('原谱打不开：' + e.message); }
  }

  function highlight(i) {
    current = i;
    if (!open || !shown || shown !== wanted) return;
    const bar = order[i], bounds = api?.boundsLookup?.findMasterBarByIndex(bar)?.visualBounds, mark = $('compareMark');
    if (!bounds) return;
    message(`第 ${i + 1} 小节 = 原谱第 ${bar + 1} 小节`);
    Object.assign(mark.style, { display: 'block', left: bounds.x + 'px', top: bounds.y + 'px', width: bounds.w + 'px', height: bounds.h + 'px' });
    const box = $('compareScroll'), top = bounds.y + bounds.h / 2 - box.clientHeight / 2;
    if (Math.abs(top - box.scrollTop) > 8) box.scrollTo({ top, behavior: 'smooth' });
  }

  function toggle(on = !open) {
    open = on;
    document.body.classList.toggle('comparing', open);
    $('compare').textContent = open ? '关闭对照' : '原谱对照';
    $('compare').setAttribute('aria-pressed', open);
    if (open && wanted) show(wanted);
  }
  $('compare').onclick = () => toggle();
  $('compareStyle').onchange = () => { if (api?.score && shown) { apply(); api.render(); } };

  return { save, show, highlight, fallback: f => { fallback = f; }, onJump: f => { jump = f; } };
})();
