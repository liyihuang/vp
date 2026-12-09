/**
 * PianoAudioEngine
 * Pure frontend Web Audio API engine with:
 * 1) Open-source Salamander Grand Piano multi-samples (loaded asynchronously)
 * 2) Built-in zero-latency Web Audio harmonic piano synthesizer (instant fallback)
 * 3) Natural sustain pedal / damper simulation + subtle stereo room reverb
 */
class PianoAudioEngine {
  constructor(onStatusChange) {
    this.ctx = null;
    this.masterGain = null;
    this.dryGain = null;
    this.wetGain = null;
    this.compressor = null;

    this.volume = 0.8;
    this.soundMode = "grand"; // "grand" | "synth"
    this.sustainToggle = false; // UI sustain switch (default OFF)
    this.pedalHeld = false; // Spacebar or MIDI CC64

    this.samples = new Map(); // midi -> AudioBuffer
    this.samplesLoadedCount = 0;
    this.samplesReady = false;
    this.isLoadingSamples = false;
    this.onStatusChange = onStatusChange || (() => {});

    // Track active voices: midi -> Set<Voice>
    this.activeVoices = new Map();
    // Notes physically held down (by mouse/touch/keyboard/MIDI)
    this.heldNotes = new Set();

    // Sparse Salamander Grand Piano sample map (30 samples cover all 88 keys cleanly)
    this.sampleBaseUrl = "https://tonejs.github.io/audio/salamander/";
    this.sampleDefs = [
      { midi: 21, file: "A0.mp3" },
      { midi: 24, file: "C1.mp3" },
      { midi: 27, file: "Ds1.mp3" },
      { midi: 30, file: "Fs1.mp3" },
      { midi: 33, file: "A1.mp3" },
      { midi: 36, file: "C2.mp3" },
      { midi: 39, file: "Ds2.mp3" },
      { midi: 42, file: "Fs2.mp3" },
      { midi: 45, file: "A2.mp3" },
      { midi: 48, file: "C3.mp3" },
      { midi: 51, file: "Ds3.mp3" },
      { midi: 54, file: "Fs3.mp3" },
      { midi: 57, file: "A3.mp3" },
      { midi: 60, file: "C4.mp3" },
      { midi: 63, file: "Ds4.mp3" },
      { midi: 66, file: "Fs4.mp3" },
      { midi: 69, file: "A4.mp3" },
      { midi: 72, file: "C5.mp3" },
      { midi: 75, file: "Ds5.mp3" },
      { midi: 78, file: "Fs5.mp3" },
      { midi: 81, file: "A5.mp3" },
      { midi: 84, file: "C6.mp3" },
      { midi: 87, file: "Ds6.mp3" },
      { midi: 90, file: "Fs6.mp3" },
      { midi: 93, file: "A6.mp3" },
      { midi: 96, file: "C7.mp3" },
      { midi: 99, file: "Ds7.mp3" },
      { midi: 102, file: "Fs7.mp3" },
      { midi: 105, file: "A7.mp3" },
      { midi: 108, file: "C8.mp3" },
    ];
  }

  ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();

      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -14;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = 4;
      this.compressor.attack.value = 0.003;
      this.compressor.release.value = 0.2;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.volume;

      this.dryGain = this.ctx.createGain();
      this.dryGain.gain.value = 0.88;

      this.wetGain = this.ctx.createGain();
      this.wetGain.gain.value = 0.18;

      const reverb = this._createReverb(1.4, 2.8);

      this.dryGain.connect(this.compressor);
      this.wetGain.connect(reverb);
      reverb.connect(this.compressor);
      this.compressor.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      this.loadSamples();
    }

    if (this.ctx.state === "suspended") {
      this.ctx.resume();
    }
  }

  _createReverb(durationSec, decay) {
    const convolver = this.ctx.createConvolver();
    const rate = this.ctx.sampleRate;
    const length = Math.floor(rate * durationSec);
    const impulse = this.ctx.createBuffer(2, length, rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = impulse.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        const env = Math.pow(1 - i / length, decay);
        data[i] = (Math.random() * 2 - 1) * env;
      }
    }
    convolver.buffer = impulse;
    return convolver;
  }

  async loadSamples() {
    if (this.isLoadingSamples || this.samplesReady) return;
    this.isLoadingSamples = true;

    // Load middle octaves first so the most played notes become ready fastest
    const prioritized = [...this.sampleDefs].sort(
      (a, b) => Math.abs(a.midi - 60) - Math.abs(b.midi - 60)
    );

    let failed = 0;
    const batchSize = 6;

    for (let i = 0; i < prioritized.length; i += batchSize) {
      const batch = prioritized.slice(i, i + batchSize);
      await Promise.all(
        batch.map(async (def) => {
          try {
            const res = await fetch(this.sampleBaseUrl + def.file);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const arrayBuf = await res.arrayBuffer();
            const audioBuf = await this.ctx.decodeAudioData(arrayBuf);
            this.samples.set(def.midi, audioBuf);
            this.samplesLoadedCount++;
          } catch {
            failed++;
          }
        })
      );

      if (this.samplesLoadedCount > 0 && !this.samplesReady) {
        this.onStatusChange(
          "loading",
          `大钢琴采样加载中 (${this.samplesLoadedCount}/${this.sampleDefs.length})…`
        );
      }
    }

    this.isLoadingSamples = false;
    if (this.samplesLoadedCount >= 8) {
      this.samplesReady = true;
      this.onStatusChange("ready", "Salamander 大钢琴采样已就绪");
    } else if (failed > 0) {
      this.onStatusChange("synth", "离线模式 · 使用内置合成钢琴音色");
    }
  }

  setVolume(v) {
    this.volume = Math.max(0, Math.min(1, v));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.015);
    }
  }

  setSoundMode(mode) {
    this.soundMode = mode;
  }

  isSustainActive() {
    return this.sustainToggle || this.pedalHeld;
  }

  setSustainToggle(enabled) {
    this.sustainToggle = enabled;
    if (!this.isSustainActive()) {
      this._releaseSustainedVoices();
    }
  }

  setPedalHeld(held) {
    this.pedalHeld = held;
    if (!this.isSustainActive()) {
      this._releaseSustainedVoices();
    }
  }

  _midiToFreq(midi) {
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  _findNearestSample(midi) {
    if (this.samples.size === 0) return null;
    let bestMidi = null;
    let bestDist = Infinity;
    for (const sampleMidi of this.samples.keys()) {
      const dist = Math.abs(sampleMidi - midi);
      if (dist < bestDist) {
        bestDist = dist;
        bestMidi = sampleMidi;
      }
    }
    return bestMidi !== null ? { midi: bestMidi, buffer: this.samples.get(bestMidi) } : null;
  }

  noteOn(midi, velocity = 0.85) {
    this.ensureContext();
    this.heldNotes.add(midi);

    const clampedVel = Math.max(0.1, Math.min(1, velocity));
    const useSample = this.soundMode === "grand" && this.samples.size > 0;
    const voice = useSample
      ? this._playSampleVoice(midi, clampedVel)
      : this._playSynthVoice(midi, clampedVel);

    if (!this.activeVoices.has(midi)) {
      this.activeVoices.set(midi, new Set());
    }
    this.activeVoices.get(midi).add(voice);
  }

  noteOff(midi) {
    this.heldNotes.delete(midi);
    if (this.isSustainActive()) {
      // Let voice decay naturally while sustain is active
      return;
    }
    this._dampNote(midi);
  }

  _dampNote(midi) {
    const voices = this.activeVoices.get(midi);
    if (!voices) return;
    for (const voice of voices) {
      voice.damp();
    }
    voices.clear();
  }

  _releaseSustainedVoices() {
    for (const [midi, voices] of this.activeVoices.entries()) {
      if (!this.heldNotes.has(midi)) {
        for (const voice of voices) {
          voice.damp();
        }
        voices.clear();
      }
    }
  }

  _createPanNode(midi) {
    // Subtle stereo spread from low (left) to high (right)
    if (typeof this.ctx.createStereoPanner === "function") {
      const panner = this.ctx.createStereoPanner();
      const norm = (midi - 60) / 48; // roughly -0.8 to +1
      panner.pan.value = Math.max(-0.55, Math.min(0.55, norm * 0.45));
      return panner;
    }
    return null;
  }

  _playSampleVoice(midi, velocity) {
    const nearest = this._findNearestSample(midi);
    if (!nearest) return this._playSynthVoice(midi, velocity);

    const now = this.ctx.currentTime;
    const source = this.ctx.createBufferSource();
    source.buffer = nearest.buffer;
    source.playbackRate.value = Math.pow(2, (midi - nearest.midi) / 12);

    const gain = this.ctx.createGain();
    const peak = 0.85 * Math.pow(velocity, 1.3);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.005);

    const panner = this._createPanNode(midi);
    if (panner) {
      source.connect(gain);
      gain.connect(panner);
      panner.connect(this.dryGain);
      panner.connect(this.wetGain);
    } else {
      source.connect(gain);
      gain.connect(this.dryGain);
      gain.connect(this.wetGain);
    }

    source.start(now);

    let damped = false;
    const voice = {
      damp: () => {
        if (damped) return;
        damped = true;
        const t = this.ctx.currentTime;
        gain.gain.cancelScheduledValues(t);
        gain.gain.setValueAtTime(Math.max(gain.gain.value, 0.0001), t);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
        try {
          source.stop(t + 0.32);
        } catch {
          // already stopped
        }
      },
    };

    source.onended = () => {
      const set = this.activeVoices.get(midi);
      if (set) set.delete(voice);
    };

    return voice;
  }

  _playSynthVoice(midi, velocity) {
    const now = this.ctx.currentTime;
    const freq = this._midiToFreq(midi);

    const voiceGain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.setValueAtTime(Math.min(12000, freq * 8), now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(500, freq * 2.2), now + 1.4);

    // 3 detuned harmonic oscillators for rich acoustic-ish piano tone
    const osc1 = this.ctx.createOscillator();
    osc1.type = "triangle";
    osc1.frequency.setValueAtTime(freq, now);

    const osc2 = this.ctx.createOscillator();
    osc2.type = "sine";
    osc2.frequency.setValueAtTime(freq * 2, now);

    const osc3 = this.ctx.createOscillator();
    osc3.type = "sine";
    osc3.frequency.setValueAtTime(freq * 3, now);

    const g1 = this.ctx.createGain();
    const g2 = this.ctx.createGain();
    const g3 = this.ctx.createGain();
    g1.gain.value = 0.65;
    g2.gain.value = 0.25;
    g3.gain.value = 0.1;

    osc1.connect(g1).connect(filter);
    osc2.connect(g2).connect(filter);
    osc3.connect(g3).connect(filter);

    const peak = 0.42 * velocity;
    const naturalDecay = Math.max(1.2, 4.2 - (midi - 21) * 0.032);
    voiceGain.gain.setValueAtTime(0.0001, now);
    voiceGain.gain.linearRampToValueAtTime(peak, now + 0.008);
    voiceGain.gain.exponentialRampToValueAtTime(0.0001, now + naturalDecay);

    filter.connect(voiceGain);
    const panner = this._createPanNode(midi);
    if (panner) {
      voiceGain.connect(panner);
      panner.connect(this.dryGain);
      panner.connect(this.wetGain);
    } else {
      voiceGain.connect(this.dryGain);
      voiceGain.connect(this.wetGain);
    }

    osc1.start(now);
    osc2.start(now);
    osc3.start(now);

    const stopTime = now + naturalDecay + 0.05;
    osc1.stop(stopTime);
    osc2.stop(stopTime);
    osc3.stop(stopTime);

    let damped = false;
    const voice = {
      damp: () => {
        if (damped) return;
        damped = true;
        const t = this.ctx.currentTime;
        voiceGain.gain.cancelScheduledValues(t);
        voiceGain.gain.setValueAtTime(Math.max(voiceGain.gain.value, 0.0001), t);
        voiceGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
        try {
          osc1.stop(t + 0.25);
          osc2.stop(t + 0.25);
          osc3.stop(t + 0.25);
        } catch {
          // ignore
        }
      },
    };

    osc1.onended = () => {
      const set = this.activeVoices.get(midi);
      if (set) set.delete(voice);
    };

    return voice;
  }
}

window.PianoAudioEngine = PianoAudioEngine;
