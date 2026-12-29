/**
 * LocalSpeechRecognizer: 100% offline/local browser speech-to-text controller.
 * - Captures lossless raw Float32 PCM via AudioWorklet (bypassing lossy Opus MediaRecorder
 *   and aggressive browser noiseSuppression that clips initial command consonants)
 * - Keeps a 350 ms rolling pre-speech ring buffer so the first syllable ("Replace", "把")
 *   is never truncated
 * - Uses adaptive ambient noise-floor VAD + 75 Hz high-pass rumble removal + 16 kHz resampling
 * - Transcribes locally in speech-worker.js using quantized multilingual whisper-base
 */
export class LocalSpeechRecognizer {
  constructor({ onStatus, onVolume, onReady } = {}) {
    this.onStatus = onStatus || (() => {});
    this.onVolume = onVolume || (() => {});
    this.onReady = onReady || (() => {});
    this.worker = null;
    this.workerReady = false;
    this.pendingJobs = new Map();
    this.jobSeq = 0;

    this.recording = false;
    this.mediaStream = null;
    this.audioCtx = null;
    this.workletNode = null;
    this.scriptNode = null;
    this.silentGain = null;
    this.maxTimer = null;
    this._finishCapture = null;
  }

  _ensureWorker() {
    if (this.worker) return this.worker;
    this.worker = new Worker("./js/speech-worker.js", { type: "module" });
    this.worker.addEventListener("message", (e) => {
      const msg = e.data || {};
      if (msg.type === "ready") {
        this.workerReady = true;
        this.onReady({ model: msg.model || "whisper-base", threads: msg.threads || 1 });
      } else if (msg.type === "status") {
        this.onStatus(msg.stage, msg.message);
      } else if (msg.type === "progress") {
        this.onStatus("loading", `Loading local speech model (${msg.progress}%)...`);
      } else if (msg.type === "result") {
        const job = this.pendingJobs.get(msg.id);
        if (job) {
          this.pendingJobs.delete(msg.id);
          job.resolve(msg.text);
        }
      } else if (msg.type === "error") {
        if (msg.id && this.pendingJobs.has(msg.id)) {
          const job = this.pendingJobs.get(msg.id);
          this.pendingJobs.delete(msg.id);
          job.reject(new Error(msg.error));
        } else {
          this.onStatus("error", msg.error);
        }
      }
    });
    return this.worker;
  }

  preload() {
    const w = this._ensureWorker();
    w.postMessage({ type: "preload" });
  }

  isRecording() {
    return this.recording;
  }

  stopRecording() {
    if (!this.recording) return;
    this.recording = false;
    if (this._finishCapture) {
      const fn = this._finishCapture;
      this._finishCapture = null;
      fn();
    }
  }

  _cleanupAudio() {
    clearTimeout(this.maxTimer);
    this.maxTimer = null;
    try {
      if (this.workletNode) {
        this.workletNode.port.onmessage = null;
        this.workletNode.disconnect();
      }
    } catch {}
    try {
      if (this.scriptNode) {
        this.scriptNode.onaudioprocess = null;
        this.scriptNode.disconnect();
      }
    } catch {}
    try {
      if (this.silentGain) this.silentGain.disconnect();
    } catch {}
    this.workletNode = null;
    this.scriptNode = null;
    this.silentGain = null;

    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((t) => t.stop());
      this.mediaStream = null;
    }
    if (this.audioCtx) {
      this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
  }

  /**
   * Gentle 1st-order 75 Hz high-pass filter to strip DC offset and low-frequency
   * desk/fan rumble without distorting speech consonants (100 Hz - 8000 Hz).
   */
  static applyHighPass75Hz(samples, sampleRate = 16000) {
    if (!samples || samples.length < 2) return samples;
    const rc = 1 / (2 * Math.PI * 75);
    const dt = 1 / sampleRate;
    const alpha = rc / (rc + dt);
    const out = new Float32Array(samples.length);
    out[0] = samples[0];
    let prevIn = samples[0];
    let prevOut = samples[0];
    for (let i = 1; i < samples.length; i++) {
      const curIn = samples[i];
      prevOut = alpha * (prevOut + curIn - prevIn);
      prevIn = curIn;
      out[i] = prevOut;
    }
    return out;
  }

  async transcribeFloat32Samples(samples16k, { language = "english" } = {}) {
    const worker = this._ensureWorker();
    const filtered = LocalSpeechRecognizer.applyHighPass75Hz(samples16k, 16000);

    let peak = 0;
    for (let i = 0; i < filtered.length; i++) {
      const a = Math.abs(filtered[i]);
      if (a > peak) peak = a;
    }
    if (peak < 0.0035) {
      return "";
    }

    // Add 160 ms of clean leading and trailing silence padding (2,560 samples @ 16 kHz)
    // so Whisper's 30s Mel-spectrogram attention never clips boundary tokens, and normalize peak to 0.82.
    const padSamples = 2560;
    const gain = peak < 0.72 ? Math.min(14, 0.82 / peak) : 0.88 / peak;
    const padded = new Float32Array(filtered.length + padSamples * 2);
    for (let i = 0; i < filtered.length; i++) {
      padded[padSamples + i] = Math.max(-1, Math.min(1, filtered[i] * gain));
    }

    const langParam = !language || language === "auto" ? null : language;
    const id = `job_${++this.jobSeq}`;
    const rawText = await new Promise((resolve, reject) => {
      this.pendingJobs.set(id, { resolve, reject });
      worker.postMessage(
        { type: "transcribe", id, audio: padded, language: langParam },
        [padded.buffer]
      );
    });

    return LocalSpeechRecognizer.cleanWhisperTranscript(rawText);
  }

  static cleanWhisperTranscript(raw) {
    return String(raw || "")
      .replace(/\[[^\]]*\]|\([^)]*\)|♪[^♪]*♪/g, " ") // remove [BLANK_AUDIO], (music), (clicking)
      .replace(/^(?:Thank you\.?|Thanks for watching\.?|Subtitles by .*|字幕.*)$/i, "")
      .replace(/\s+/g, " ")
      .trim();
  }

  async listenOnce({
    language = "english",
    silenceMs = 1250,
    preRollMs = 360,
    maxDurationMs = 14000,
    noSpeechTimeoutMs = 6500,
  } = {}) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("Microphone access is not available in this browser context.");
    }

    // Warm up the local model worker in parallel while capturing mic audio
    this.preload();

    // Disable browser noiseSuppression so initial plosives/fricatives ("replace", "sign", "check")
    // are not eaten by WebRTC voice gating; keep echoCancellation + autoGainControl enabled.
    this.mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: false,
        autoGainControl: true,
      },
    });

    this.recording = true;
    this.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (this.audioCtx.state === "suspended") {
      await this.audioCtx.resume().catch(() => {});
    }
    const nativeRate = this.audioCtx.sampleRate || 48000;
    const source = this.audioCtx.createMediaStreamSource(this.mediaStream);

    // Silent sink keeps the Web Audio graph pulling blocks without speaker feedback
    this.silentGain = this.audioCtx.createGain();
    this.silentGain.gain.value = 0;
    this.silentGain.connect(this.audioCtx.destination);

    const maxPreRollSamples = Math.ceil((nativeRate * preRollMs) / 1000);
    const preRollQueue = [];
    let preRollSampleCount = 0;

    const activeChunks = [];
    let activeSampleCount = 0;

    let heardSpeech = false;
    let consecutiveVoiceBlocks = 0;
    let noiseFloor = 0.005;
    let noiseBlocksSeen = 0;
    const startedAt = performance.now();
    let lastVoiceAt = startedAt;

    const capturePromise = new Promise((resolve) => {
      this._finishCapture = () => {
        resolve({ heardSpeech, activeChunks, activeSampleCount, preRollQueue, preRollSampleCount });
      };
    });

    const onPcmBlock = (pcmBlock, rms) => {
      if (!this.recording) return;
      this.onVolume(rms);

      const now = performance.now();

      // Adaptively track ambient room noise floor before speech starts
      if (!heardSpeech && noiseBlocksSeen < 35 && rms < 0.025) {
        noiseFloor = noiseBlocksSeen === 0 ? rms : noiseFloor * 0.85 + rms * 0.15;
        noiseBlocksSeen += 1;
      }

      const voiceThreshold = Math.max(0.012, Math.min(0.036, noiseFloor * 2.65));

      if (!heardSpeech) {
        // Keep rolling 360 ms pre-speech buffer so word onset is never clipped
        preRollQueue.push(pcmBlock);
        preRollSampleCount += pcmBlock.length;
        while (preRollSampleCount - preRollQueue[0].length >= maxPreRollSamples && preRollQueue.length > 1) {
          const dropped = preRollQueue.shift();
          preRollSampleCount -= dropped.length;
        }

        if (rms >= voiceThreshold) {
          consecutiveVoiceBlocks += 1;
          if (consecutiveVoiceBlocks >= 2) {
            heardSpeech = true;
            lastVoiceAt = now;
            // Flush entire 360 ms pre-roll into active recording!
            while (preRollQueue.length > 0) {
              const blk = preRollQueue.shift();
              activeChunks.push(blk);
              activeSampleCount += blk.length;
            }
            preRollSampleCount = 0;
          }
        } else {
          consecutiveVoiceBlocks = 0;
          if (now - startedAt >= noSpeechTimeoutMs) {
            this.stopRecording();
          }
        }
      } else {
        activeChunks.push(pcmBlock);
        activeSampleCount += pcmBlock.length;

        if (rms >= voiceThreshold * 0.82) {
          lastVoiceAt = now;
        } else if (now - lastVoiceAt >= silenceMs) {
          this.stopRecording();
        }
      }
    };

    // Prefer modern AudioWorklet; fall back cleanly to ScriptProcessorNode if blocked
    let attachedWorklet = false;
    if (this.audioCtx.audioWorklet) {
      try {
        await this.audioCtx.audioWorklet.addModule("./js/pcm-capture-worklet.js");
        this.workletNode = new AudioWorkletNode(this.audioCtx, "verbal-pcm-capture");
        this.workletNode.port.onmessage = (ev) => {
          const { pcm, rms } = ev.data || {};
          if (pcm) onPcmBlock(pcm instanceof Float32Array ? pcm : new Float32Array(pcm), rms || 0);
        };
        source.connect(this.workletNode);
        this.workletNode.connect(this.silentGain);
        attachedWorklet = true;
      } catch (err) {
        console.warn("AudioWorklet fallback to ScriptProcessorNode:", err);
      }
    }

    if (!attachedWorklet) {
      this.scriptNode = this.audioCtx.createScriptProcessor(1024, 1, 1);
      this.scriptNode.onaudioprocess = (ev) => {
        const input = ev.inputBuffer.getChannelData(0);
        const copy = new Float32Array(input.length);
        let sumSq = 0;
        for (let i = 0; i < input.length; i++) {
          copy[i] = input[i];
          sumSq += input[i] * input[i];
        }
        onPcmBlock(copy, Math.sqrt(sumSq / copy.length));
      };
      source.connect(this.scriptNode);
      this.scriptNode.connect(this.silentGain);
    }

    this.onStatus("listening", "Listening locally... speak your command, then pause ~1s (or click Stop).");

    this.maxTimer = setTimeout(() => {
      if (this.recording) this.stopRecording();
    }, maxDurationMs);

    let captured;
    try {
      captured = await capturePromise;
    } finally {
      this._cleanupAudio();
    }

    // If user clicked Stop manually before VAD crossed 2 blocks, still inspect pre-roll
    const chunksToUse =
      captured.activeSampleCount > 0 ? captured.activeChunks : captured.preRollQueue;
    const totalSamples =
      captured.activeSampleCount > 0 ? captured.activeSampleCount : captured.preRollSampleCount;

    if (!totalSamples || totalSamples < nativeRate * 0.18) {
      return "";
    }

    this.onStatus("decoding", "Processing raw audio locally...");
    const mergedNative = new Float32Array(totalSamples);
    let writePos = 0;
    for (const chunk of chunksToUse) {
      mergedNative.set(chunk, writePos);
      writePos += chunk.length;
    }

    // Resample cleanly from native microphone rate (e.g. 48 kHz) to 16 kHz mono PCM
    const targetRate = 16000;
    let pcm16k;
    if (nativeRate === targetRate) {
      pcm16k = mergedNative;
    } else {
      const durationSec = mergedNative.length / nativeRate;
      const frameCount = Math.max(1, Math.ceil(durationSec * targetRate));
      const offlineCtx = new OfflineAudioContext(1, frameCount, targetRate);
      const srcBuf = offlineCtx.createBuffer(1, mergedNative.length, nativeRate);
      srcBuf.copyToChannel(mergedNative, 0);
      const bufSrc = offlineCtx.createBufferSource();
      bufSrc.buffer = srcBuf;
      bufSrc.connect(offlineCtx.destination);
      bufSrc.start(0);
      const rendered = await offlineCtx.startRendering();
      pcm16k = rendered.getChannelData(0);
    }

    return await this.transcribeFloat32Samples(pcm16k, { language });
  }
}
