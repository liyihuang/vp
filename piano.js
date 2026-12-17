(() => {
  // ==================== Music Constants ====================
  const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  // 简谱 (numbered notation), 1 = C. Sharps shown as a leading "#".
  const SOLFEGE_NAMES = ["Do", "Do#", "Re", "Re#", "Mi", "Fa", "Fa#", "Sol", "Sol#", "La", "La#", "Si"];
  const JIANPU_NAMES = ["1", "#1", "2", "#2", "3", "4", "#4", "5", "#5", "6", "#6", "7"];
  const BLACK_PITCH_CLASSES = new Set([1, 3, 6, 8, 10]);

  const MIN_MIDI = 21; // A0
  const MAX_MIDI = 108; // C8

  // Build full 88-key metadata
  const ALL_KEYS = [];
  for (let midi = MIN_MIDI; midi <= MAX_MIDI; midi++) {
    const pc = midi % 12;
    const octave = Math.floor(midi / 12) - 1;
    ALL_KEYS.push({
      midi,
      pc,
      octave,
      isBlack: BLACK_PITCH_CLASSES.has(pc),
      name: `${NOTE_NAMES[pc]}${octave}`,
      letter: NOTE_NAMES[pc],
    });
  }

  // Single-row home-row keyboard layout (A-' white keys, W/E/T/Y/U/O/P black keys)
  const KEYBOARD_MAP = [
    { code: "KeyA", label: "A", offset: 0 },
    { code: "KeyW", label: "W", offset: 1 },
    { code: "KeyS", label: "S", offset: 2 },
    { code: "KeyE", label: "E", offset: 3 },
    { code: "KeyD", label: "D", offset: 4 },
    { code: "KeyF", label: "F", offset: 5 },
    { code: "KeyT", label: "T", offset: 6 },
    { code: "KeyG", label: "G", offset: 7 },
    { code: "KeyY", label: "Y", offset: 8 },
    { code: "KeyH", label: "H", offset: 9 },
    { code: "KeyU", label: "U", offset: 10 },
    { code: "KeyJ", label: "J", offset: 11 },
    { code: "KeyK", label: "K", offset: 12 },
    { code: "KeyO", label: "O", offset: 13 },
    { code: "KeyL", label: "L", offset: 14 },
    { code: "KeyP", label: "P", offset: 15 },
    { code: "Semicolon", label: ";", offset: 16 },
    { code: "Quote", label: "'", offset: 17 },
  ];

  const CODE_TO_OFFSET = new Map(KEYBOARD_MAP.map((item) => [item.code, item.offset]));

  // Chord patterns (intervals from root pitch class)
  const CHORD_PATTERNS = [
    { intervals: [0, 4, 7], suffix: " Major" },
    { intervals: [0, 3, 7], suffix: "m" },
    { intervals: [0, 3, 6], suffix: "dim" },
    { intervals: [0, 4, 8], suffix: "aug" },
    { intervals: [0, 2, 7], suffix: "sus2" },
    { intervals: [0, 5, 7], suffix: "sus4" },
    { intervals: [0, 4, 7, 11], suffix: "maj7" },
    { intervals: [0, 4, 7, 10], suffix: "7" },
    { intervals: [0, 3, 7, 10], suffix: "m7" },
    { intervals: [0, 3, 6, 10], suffix: "m7♭5" },
    { intervals: [0, 3, 6, 9], suffix: "dim7" },
    { intervals: [0, 4, 7, 9], suffix: "6" },
    { intervals: [0, 3, 7, 9], suffix: "m6" },
    { intervals: [0, 2, 4, 7], suffix: "add9" },
  ];

  // ==================== App State ====================
  const state = {
    labels: { letter: true, jianpu: false, solfege: false }, // multi-select; all false = hidden
    showKeyAssist: true,
    sustain: false,
    transpose: 0, // -12 .. +12
    rangeMode: "3", // "2" | "3" | "4" | "5" | "full"
    startOctave: 3, // C3
    bpm: 120,
    beatsPerMeasure: 4,
    activeMidis: new Set(), // visual pressed keys (base midi before transpose)
    pointerMap: new Map(), // pointerId -> midi
    kbPressedCodes: new Map(), // code -> midi
  };

  // ==================== DOM References ====================
  const elKeyboard = document.getElementById("piano-keyboard");
  const elAudioStatus = document.getElementById("audio-status");
  const elActiveNotes = document.getElementById("active-notes");
  const elActiveChord = document.getElementById("active-chord");
  const elMinimap = document.getElementById("minimap");
  const elMinimapKeys = document.getElementById("minimap-keys");
  const elMinimapViewport = document.getElementById("minimap-viewport");

  const btnKeyAssist = document.getElementById("btn-key-assist");
  const btnSustain = document.getElementById("btn-sustain");
  const selectRange = document.getElementById("select-range");
  const btnTransposeDown = document.getElementById("btn-transpose-down");
  const btnTransposeUp = document.getElementById("btn-transpose-up");
  const elTransposeVal = document.getElementById("transpose-value");
  const btnOctDown = document.getElementById("btn-oct-down");
  const btnOctUp = document.getElementById("btn-oct-up");
  const elOctaveVal = document.getElementById("octave-value");
  const sliderVolume = document.getElementById("volume-slider");

  const btnMetronome = document.getElementById("btn-metronome");
  const btnBpmDown = document.getElementById("btn-bpm-down");
  const btnBpmUp = document.getElementById("btn-bpm-up");
  const inputBpm = document.getElementById("bpm-input");
  const sliderBpm = document.getElementById("bpm-slider");
  const selectTimeSig = document.getElementById("select-timesig");
  const btnTapTempo = document.getElementById("btn-tap-tempo");
  const sliderMetroVolume = document.getElementById("metro-volume-slider");
  const elBeatIndicators = document.getElementById("beat-indicators");

  // Maps midi -> DOM element
  const keyElements = new Map();
  const miniElements = new Map();

  // ==================== Audio Engine ====================
  const audio = new window.PianoAudioEngine((status, message) => {
    elAudioStatus.textContent = message;
    elAudioStatus.classList.remove("status-ready", "status-synth");
    elAudioStatus.classList.add(status === "ready" ? "status-ready" : "status-synth");
  });

  // ==================== Metronome ====================
  let beatDotEls = [];
  let singleDotPulseTimer = null;

  function renderBeatIndicators() {
    elBeatIndicators.innerHTML = "";
    beatDotEls = [];
    const count = state.beatsPerMeasure > 0 ? state.beatsPerMeasure : 1;
    for (let i = 0; i < count; i++) {
      const dot = document.createElement("span");
      dot.className = "beat-dot";
      if (state.beatsPerMeasure > 0 && i === 0) {
        dot.classList.add("beat-accent");
      } else if (state.beatsPerMeasure === 6 && i === 3) {
        dot.classList.add("beat-sub-accent");
      }
      elBeatIndicators.appendChild(dot);
      beatDotEls.push(dot);
    }
  }

  function handleMetronomeBeat(beatIndex) {
    if (singleDotPulseTimer !== null) {
      clearTimeout(singleDotPulseTimer);
      singleDotPulseTimer = null;
    }

    beatDotEls.forEach((dot) => dot.classList.remove("active"));
    if (beatIndex < 0) return;

    const targetIdx = state.beatsPerMeasure > 0 ? beatIndex : 0;
    const dot = beatDotEls[targetIdx];
    if (!dot) return;

    dot.classList.add("active");
    if (state.beatsPerMeasure === 0) {
      const pulseMs = Math.min(120, Math.floor((60000 / state.bpm) * 0.45));
      singleDotPulseTimer = setTimeout(() => {
        dot.classList.remove("active");
        singleDotPulseTimer = null;
      }, pulseMs);
    }
  }

  const metronome = new window.Metronome(audio, handleMetronomeBeat);

  function setBpm(val) {
    const clamped = Math.max(40, Math.min(240, Math.round(val)));
    state.bpm = clamped;
    metronome.setBpm(clamped);
    inputBpm.value = String(clamped);
    sliderBpm.value = String(clamped);
  }

  function toggleMetronome() {
    const running = metronome.toggle();
    btnMetronome.classList.toggle("active", running);
    btnMetronome.setAttribute("aria-pressed", String(running));
    btnMetronome.innerHTML = `<span class="dot"></span>${running ? "节拍开" : "节拍关"}`;
  }

  // ==================== Visible Range Calculation ====================
  function getVisibleRange() {
    if (state.rangeMode === "full") {
      return { startMidi: MIN_MIDI, endMidi: MAX_MIDI };
    }
    const octaves = parseInt(state.rangeMode, 10);
    // Clamp startOctave so we stay within 88-key range
    const maxStartOct = Math.max(1, 8 - octaves);
    if (state.startOctave > maxStartOct) state.startOctave = maxStartOct;
    if (state.startOctave < 1) state.startOctave = 1;

    const startMidi = (state.startOctave + 1) * 12; // C{startOctave}
    const endMidi = Math.min(MAX_MIDI, startMidi + octaves * 12); // inclusive top C
    return { startMidi, endMidi };
  }

  function getKeyboardBaseMidi() {
    // Anchor A-' mapping at the view start (default C2): A..' = C2..F3,
    // so F2 (a typical male low note) is the F key and nothing sits left of A.
    return (state.startOctave + 1) * 12;
  }

  // ==================== Render 88-Key Minimap ====================
  function renderMinimap() {
    elMinimapKeys.innerHTML = "";
    miniElements.clear();

    const whiteKeys = ALL_KEYS.filter((k) => !k.isBlack);
    const totalWhites = whiteKeys.length; // 52

    let whiteIndex = 0;
    ALL_KEYS.forEach((k) => {
      const div = document.createElement("div");
      if (!k.isBlack) {
        div.className = "mini-white";
        whiteIndex++;
      } else {
        div.className = "mini-black";
        const wPct = (1 / totalWhites) * 100;
        div.style.width = `${wPct * 0.65}%`;
        div.style.left = `${(whiteIndex / totalWhites) * 100 - wPct * 0.325}%`;
      }
      elMinimapKeys.appendChild(div);
      miniElements.set(k.midi, div);
    });

    updateMinimapViewport();
  }

  function updateMinimapViewport() {
    const { startMidi, endMidi } = getVisibleRange();
    const totalWhites = 52;
    let startWhiteIdx = 0;
    let endWhiteIdx = 0;

    let wCount = 0;
    for (const k of ALL_KEYS) {
      if (!k.isBlack) {
        if (k.midi < startMidi) startWhiteIdx = wCount + 1;
        if (k.midi <= endMidi) endWhiteIdx = wCount + 1;
        wCount++;
      }
    }

    const leftPct = (startWhiteIdx / totalWhites) * 100;
    const widthPct = Math.max(4, ((endWhiteIdx - startWhiteIdx) / totalWhites) * 100);
    elMinimapViewport.style.left = `${leftPct}%`;
    elMinimapViewport.style.width = `${widthPct}%`;
  }

  // ==================== Render Main Keyboard ====================
  function renderKeyboard() {
    const { startMidi, endMidi } = getVisibleRange();
    const visibleKeys = ALL_KEYS.filter((k) => k.midi >= startMidi && k.midi <= endMidi);
    const whiteKeys = visibleKeys.filter((k) => !k.isBlack);
    const whiteCount = whiteKeys.length;

    elKeyboard.innerHTML = "";
    keyElements.clear();

    // If full 88 keys, ensure comfortable minimum key width so it scrolls cleanly
    if (state.rangeMode === "full") {
      elKeyboard.style.minWidth = `${whiteCount * 32}px`;
    } else {
      elKeyboard.style.minWidth = `${Math.max(whiteCount * 36, 300)}px`;
    }

    const kbBaseMidi = getKeyboardBaseMidi();
    const midiToKbLabel = new Map();
    KEYBOARD_MAP.forEach((item) => {
      midiToKbLabel.set(kbBaseMidi + item.offset, item.label);
    });

    let whiteIdx = 0;
    visibleKeys.forEach((k) => {
      const keyEl = document.createElement("div");
      keyEl.dataset.midi = String(k.midi);
      keyEl.dataset.note = k.name;

      if (!k.isBlack) {
        keyEl.className = "key-white";
        whiteIdx++;
      } else {
        keyEl.className = "key-black";
        const whiteWidthPct = 100 / whiteCount;
        const blackWidthPct = whiteWidthPct * 0.62;
        keyEl.style.width = `${blackWidthPct}%`;
        keyEl.style.left = `${whiteIdx * whiteWidthPct - blackWidthPct / 2}%`;
      }

      // Keyboard shortcut badge
      const kbLabel = midiToKbLabel.get(k.midi);
      if (kbLabel) {
        const kbSpan = document.createElement("span");
        kbSpan.className = "key-kb-hint";
        kbSpan.textContent = kbLabel;
        keyEl.appendChild(kbSpan);
      }

      // Note label
      const noteSpan = document.createElement("span");
      noteSpan.className = "key-note-label";
      fillNoteLabel(noteSpan, k);
      keyEl.appendChild(noteSpan);

      if (state.activeMidis.has(k.midi)) {
        keyEl.classList.add("active");
      }

      elKeyboard.appendChild(keyEl);
      keyElements.set(k.midi, keyEl);
    });

    elKeyboard.classList.toggle("hide-labels", !anyLabelOn());
    elKeyboard.classList.toggle("hide-kb-hints", !state.showKeyAssist);
    elOctaveVal.textContent = `C${state.startOctave}`;
    updateMinimapViewport();
  }

  // Fill a label element with any combination of: note name (C4), 简谱 number, Do Re Mi.
  // - Note name shows the SOUNDING pitch (key + transpose).
  // - 简谱 / Do Re Mi are movable-do (首调): they depend only on the key position,
  //   so the key at C is always 1/Do = tonic of the current key, even when transposed.
  // 简谱 octave dots: above = higher, below = lower (C4 key = middle 1, no dot).
  function fillNoteLabel(el, keyInfo) {
    el.textContent = "";
    const mk = (cls, text) => {
      const span = document.createElement("span");
      span.className = cls;
      span.textContent = text;
      return span;
    };
    if (state.labels.letter) {
      const sounded = keyInfo.midi + state.transpose;
      const spc = ((sounded % 12) + 12) % 12;
      const soct = Math.floor(sounded / 12) - 1;
      const letter = NOTE_NAMES[spc];
      el.appendChild(mk("lb-letter", keyInfo.isBlack ? letter : `${letter}${soct}`));
    }
    if (state.labels.jianpu) {
      const dots = keyInfo.octave - 4; // >0 high, <0 low
      el.appendChild(mk("jp-dots", dots > 0 ? "•".repeat(dots) : ""));
      el.appendChild(mk("jp-num", JIANPU_NAMES[keyInfo.pc]));
      el.appendChild(mk("jp-dots", dots < 0 ? "•".repeat(-dots) : ""));
    }
    if (state.labels.solfege) {
      el.appendChild(mk("jp-solfege", SOLFEGE_NAMES[keyInfo.pc]));
    }
  }

  function anyLabelOn() {
    return state.labels.letter || state.labels.jianpu || state.labels.solfege;
  }

  function refreshLabelsOnly() {
    elKeyboard.classList.toggle("hide-labels", !anyLabelOn());
    elKeyboard.classList.toggle("hide-kb-hints", !state.showKeyAssist);
    keyElements.forEach((el, midi) => {
      const info = ALL_KEYS[midi - MIN_MIDI];
      const labelEl = el.querySelector(".key-note-label");
      if (labelEl && info) {
        fillNoteLabel(labelEl, info);
      }
    });
  }

  // ==================== Note Triggering & Visual Feedback ====================
  function pressNote(midi, velocity = 0.85) {
    if (midi < MIN_MIDI || midi > MAX_MIDI) return;
    const soundedMidi = Math.max(MIN_MIDI, Math.min(MAX_MIDI, midi + state.transpose));

    audio.noteOn(soundedMidi, velocity);
    state.activeMidis.add(midi);

    const el = keyElements.get(midi);
    if (el) el.classList.add("active");
    const mini = miniElements.get(midi);
    if (mini) mini.classList.add("active");

    updateDisplayScreen();
  }

  function releaseNote(midi) {
    if (midi < MIN_MIDI || midi > MAX_MIDI) return;
    const soundedMidi = Math.max(MIN_MIDI, Math.min(MAX_MIDI, midi + state.transpose));

    audio.noteOff(soundedMidi);
    state.activeMidis.delete(midi);

    const el = keyElements.get(midi);
    if (el) el.classList.remove("active");
    const mini = miniElements.get(midi);
    if (mini) mini.classList.remove("active");

    updateDisplayScreen();
  }

  function updateDisplayScreen() {
    if (state.activeMidis.size === 0) {
      elActiveNotes.textContent = "—";
      elActiveChord.textContent = "—";
      return;
    }

    const sorted = [...state.activeMidis].sort((a, b) => a - b);
    const names = sorted.map((m) => {
      const sounded = Math.max(MIN_MIDI, Math.min(MAX_MIDI, m + state.transpose));
      const info = ALL_KEYS[sounded - MIN_MIDI];
      return info ? info.name : "";
    });
    elActiveNotes.textContent = names.join(" ");
    elActiveChord.textContent = detectChord(
      sorted.map((m) => Math.max(MIN_MIDI, Math.min(MAX_MIDI, m + state.transpose)))
    );
  }

  function detectChord(midis) {
    if (midis.length < 3) return "—";
    const uniquePcs = [...new Set(midis.map((m) => m % 12))];
    if (uniquePcs.length < 3) return "—";

    const bassPc = midis[0] % 12;

    // Try every pitch class in the chord as candidate root (prefer bass note first)
    const candidates = [bassPc, ...uniquePcs.filter((pc) => pc !== bassPc)];
    for (const root of candidates) {
      const intervals = uniquePcs
        .map((pc) => (pc - root + 12) % 12)
        .sort((a, b) => a - b);

      for (const pat of CHORD_PATTERNS) {
        if (
          pat.intervals.length === intervals.length &&
          pat.intervals.every((v, idx) => v === intervals[idx])
        ) {
          const chordName = `${NOTE_NAMES[root]}${pat.suffix}`;
          return root === bassPc ? chordName : `${chordName}/${NOTE_NAMES[bassPc]}`;
        }
      }
    }
    return "—";
  }

  // ==================== Pointer / Touch / Glissando Events ====================
  function getMidiFromPoint(x, y) {
    const el = document.elementFromPoint(x, y);
    if (!el) return null;
    const keyEl = el.closest("[data-midi]");
    return keyEl ? parseInt(keyEl.dataset.midi, 10) : null;
  }

  elKeyboard.addEventListener("pointerdown", (e) => {
    const keyEl = e.target.closest("[data-midi]");
    if (!keyEl) return;
    e.preventDefault();
    const midi = parseInt(keyEl.dataset.midi, 10);
    state.pointerMap.set(e.pointerId, midi);
    pressNote(midi, 0.85);
  });

  elKeyboard.addEventListener("pointermove", (e) => {
    if (!state.pointerMap.has(e.pointerId)) return;
    const prevMidi = state.pointerMap.get(e.pointerId);
    const nextMidi = getMidiFromPoint(e.clientX, e.clientY);

    if (nextMidi !== prevMidi) {
      if (prevMidi !== null) releaseNote(prevMidi);
      if (nextMidi !== null) {
        state.pointerMap.set(e.pointerId, nextMidi);
        pressNote(nextMidi, 0.8);
      } else {
        state.pointerMap.set(e.pointerId, null);
      }
    }
  });

  function endPointer(e) {
    if (!state.pointerMap.has(e.pointerId)) return;
    const midi = state.pointerMap.get(e.pointerId);
    state.pointerMap.delete(e.pointerId);
    if (midi !== null) releaseNote(midi);
  }

  window.addEventListener("pointerup", endPointer);
  window.addEventListener("pointercancel", endPointer);

  // ==================== Computer Keyboard Events ====================
  window.addEventListener("keydown", (e) => {
    if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT") return;

    if (e.code === "Space") {
      e.preventDefault();
      if (!e.repeat) audio.setPedalHeld(true);
      return;
    }

    if (e.code === "ArrowLeft" || e.code === "KeyZ") {
      e.preventDefault();
      shiftOctave(-1);
      return;
    }

    if (e.code === "ArrowRight" || e.code === "KeyX") {
      e.preventDefault();
      shiftOctave(1);
      return;
    }

    if (e.code === "ArrowDown" || e.code === "KeyC") {
      e.preventDefault();
      stepTranspose(-1);
      return;
    }

    if (e.code === "ArrowUp" || e.code === "KeyV") {
      e.preventDefault();
      stepTranspose(1);
      return;
    }

    if (e.code === "Digit0" && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      setTranspose(0);
      return;
    }

    if (e.code === "KeyM" && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      toggleMetronome();
      return;
    }

    if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;

    const offset = CODE_TO_OFFSET.get(e.code);
    if (offset !== undefined) {
      e.preventDefault();
      const midi = getKeyboardBaseMidi() + offset;
      if (midi >= MIN_MIDI && midi <= MAX_MIDI) {
        state.kbPressedCodes.set(e.code, midi);
        pressNote(midi, 0.85);
      }
    }
  });

  window.addEventListener("keyup", (e) => {
    if (e.code === "Space") {
      audio.setPedalHeld(false);
      return;
    }

    if (state.kbPressedCodes.has(e.code)) {
      const midi = state.kbPressedCodes.get(e.code);
      state.kbPressedCodes.delete(e.code);
      releaseNote(midi);
    }
  });

  window.addEventListener("blur", () => {
    // Release any stuck keys when switching tabs
    for (const midi of [...state.activeMidis]) {
      releaseNote(midi);
    }
    state.kbPressedCodes.clear();
    state.pointerMap.clear();
    audio.setPedalHeld(false);
  });

  // ==================== Toolbar Controls ====================
  document.querySelectorAll("[data-label]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const k = btn.dataset.label;
      state.labels[k] = !state.labels[k];
      btn.classList.toggle("active", state.labels[k]);
      btn.setAttribute("aria-pressed", String(state.labels[k]));
      refreshLabelsOnly();
    });
  });

  btnKeyAssist.addEventListener("click", () => {
    state.showKeyAssist = !state.showKeyAssist;
    btnKeyAssist.classList.toggle("active", state.showKeyAssist);
    btnKeyAssist.setAttribute("aria-pressed", String(state.showKeyAssist));
    refreshLabelsOnly();
  });

  btnSustain.addEventListener("click", () => {
    state.sustain = !state.sustain;
    btnSustain.classList.toggle("active", state.sustain);
    btnSustain.setAttribute("aria-pressed", String(state.sustain));
    btnSustain.innerHTML = `<span class="dot"></span>${state.sustain ? "延音开" : "延音关"}`;
    audio.setSustainToggle(state.sustain);
  });

  selectRange.addEventListener("change", () => {
    state.rangeMode = selectRange.value;
    renderKeyboard();
  });

  // Transpose steps by one semitone (-12 .. +12).
  function stepTranspose(dir) {
    setTranspose(state.transpose + dir);
  }

  function setTranspose(val) {
    state.transpose = Math.max(-12, Math.min(12, val));
    elTransposeVal.textContent =
      state.transpose > 0 ? `+${state.transpose}` : String(state.transpose);
    refreshLabelsOnly();
  }

  btnTransposeDown.addEventListener("click", () => stepTranspose(-1));
  btnTransposeUp.addEventListener("click", () => stepTranspose(1));

  function shiftOctave(delta) {
    if (state.rangeMode === "full") {
      state.startOctave = Math.max(1, Math.min(6, state.startOctave + delta));
    } else {
      const octaves = parseInt(state.rangeMode, 10);
      const maxStart = Math.max(1, 8 - octaves);
      state.startOctave = Math.max(1, Math.min(maxStart, state.startOctave + delta));
    }
    renderKeyboard();
  }

  btnOctDown.addEventListener("click", () => shiftOctave(-1));
  btnOctUp.addEventListener("click", () => shiftOctave(1));

  sliderVolume.addEventListener("input", () => {
    audio.setVolume(parseInt(sliderVolume.value, 10) / 100);
  });

  // Metronome controls
  btnMetronome.addEventListener("click", () => {
    toggleMetronome();
  });

  btnBpmDown.addEventListener("click", (e) => {
    setBpm(state.bpm - (e.shiftKey ? 5 : 1));
  });

  btnBpmUp.addEventListener("click", (e) => {
    setBpm(state.bpm + (e.shiftKey ? 5 : 1));
  });

  inputBpm.addEventListener("input", () => {
    const parsed = parseInt(inputBpm.value, 10);
    if (!Number.isNaN(parsed) && parsed >= 40 && parsed <= 240) {
      state.bpm = parsed;
      metronome.setBpm(parsed);
      sliderBpm.value = String(parsed);
    }
  });

  inputBpm.addEventListener("change", () => {
    const parsed = parseInt(inputBpm.value, 10);
    setBpm(Number.isNaN(parsed) ? state.bpm : parsed);
  });

  inputBpm.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      inputBpm.blur();
    }
  });

  sliderBpm.addEventListener("input", () => {
    setBpm(parseInt(sliderBpm.value, 10));
  });

  selectTimeSig.addEventListener("change", () => {
    const beats = parseInt(selectTimeSig.value, 10);
    state.beatsPerMeasure = beats;
    metronome.setBeatsPerMeasure(beats);
    renderBeatIndicators();
  });

  sliderMetroVolume.addEventListener("input", () => {
    audio.setMetronomeVolume(parseInt(sliderMetroVolume.value, 10) / 100);
  });

  let tapTimes = [];
  let tapFlashTimer = null;
  btnTapTempo.addEventListener("click", () => {
    const now = performance.now();
    if (tapTimes.length > 0 && now - tapTimes[tapTimes.length - 1] > 2000) {
      tapTimes = [];
    }
    tapTimes.push(now);
    if (tapTimes.length > 6) {
      tapTimes.shift();
    }
    if (tapTimes.length >= 2) {
      let total = 0;
      for (let i = 1; i < tapTimes.length; i++) {
        total += tapTimes[i] - tapTimes[i - 1];
      }
      const avgMs = total / (tapTimes.length - 1);
      if (avgMs > 0) {
        setBpm(60000 / avgMs);
      }
    }
    btnTapTempo.classList.add("tapped");
    if (tapFlashTimer !== null) clearTimeout(tapFlashTimer);
    tapFlashTimer = setTimeout(() => {
      btnTapTempo.classList.remove("tapped");
      tapFlashTimer = null;
    }, 120);
  });

  // Minimap click-to-jump octave
  elMinimap.addEventListener("pointerdown", (e) => {
    if (state.rangeMode === "full") return;
    const rect = elMinimap.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const octaves = parseInt(state.rangeMode, 10);
    const maxStart = Math.max(1, 8 - octaves);
    const targetOct = Math.round(1 + ratio * (maxStart - 1));
    state.startOctave = Math.max(1, Math.min(maxStart, targetOct));
    renderKeyboard();
  });

  // ==================== Init ====================
  renderMinimap();
  renderKeyboard();
  renderBeatIndicators();
})();
