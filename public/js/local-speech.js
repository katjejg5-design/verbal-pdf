/**
 * LocalSpeechRecognizer: 100% offline/local browser speech-to-text controller.
 * Captures microphone audio via Web Audio / MediaRecorder with automatic
 * end-of-speech silence detection, resamples to 16 kHz mono PCM locally,
 * and transcribes using a local Whisper WASM Web Worker (zero network needed).
 */
export class LocalSpeechRecognizer {
  constructor({ onStatus, onVolume } = {}) {
    this.onStatus = onStatus || (() => {});
    this.onVolume = onVolume || (() => {});
    this.worker = null;
    this.workerReady = false;
    this.pendingJobs = new Map();
    this.jobSeq = 0;

    this.recording = false;
    this.mediaStream = null;
    this.mediaRecorder = null;
    this.audioCtx = null;
    this.rafId = null;
    this.maxTimer = null;
    this.chunks = [];
    this._stopResolver = null;
  }

  _ensureWorker() {
    if (this.worker) return this.worker;
    this.worker = new Worker("./js/speech-worker.js", { type: "module" });
    this.worker.addEventListener("message", (e) => {
      const msg = e.data || {};
      if (msg.type === "ready") {
        this.workerReady = true;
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
    cancelAnimationFrame(this.rafId);
    clearTimeout(this.maxTimer);
    try {
      if (this.mediaRecorder && this.mediaRecorder.state !== "inactive") {
        this.mediaRecorder.stop();
      }
    } catch {}
  }

  _cleanupAudio() {
    cancelAnimationFrame(this.rafId);
    clearTimeout(this.maxTimer);
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((t) => t.stop());
      this.mediaStream = null;
    }
    if (this.audioCtx) {
      this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    this.mediaRecorder = null;
  }

  async transcribeFloat32Samples(samples16k) {
    const worker = this._ensureWorker();
    const peak = samples16k.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    if (peak < 0.004) {
      return "";
    }
    // Normalize quiet microphone input for better Whisper recognition
    const normalized = new Float32Array(samples16k.length);
    const gain = peak < 0.65 ? Math.min(12, 0.78 / peak) : 1;
    for (let i = 0; i < samples16k.length; i++) {
      normalized[i] = Math.max(-1, Math.min(1, samples16k[i] * gain));
    }

    const id = `job_${++this.jobSeq}`;
    const rawText = await new Promise((resolve, reject) => {
      this.pendingJobs.set(id, { resolve, reject });
      worker.postMessage({ type: "transcribe", id, audio: normalized }, [normalized.buffer]);
    });

    return LocalSpeechRecognizer.cleanWhisperTranscript(rawText);
  }

  static cleanWhisperTranscript(raw) {
    return String(raw || "")
      .replace(/\[[^\]]*\]|\([^)]*\)/g, " ") // remove [BLANK_AUDIO], (music), (clicking)
      .replace(/\s+/g, " ")
      .trim();
  }

  async listenOnce({ silenceMs = 1150, maxDurationMs = 12000, noSpeechTimeoutMs = 6000 } = {}) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("Microphone access is not available in this browser context.");
    }

    // Warm up the local model worker in parallel while capturing mic audio
    this.preload();

    this.chunks = [];
    this.mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });

    this.recording = true;
    this.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const source = this.audioCtx.createMediaStreamSource(this.mediaStream);
    const analyser = this.audioCtx.createAnalyser();
    analyser.fftSize = 1024;
    source.connect(analyser);

    const timeData = new Float32Array(analyser.fftSize);
    let heardSpeech = false;
    let speechFrames = 0;
    let lastVoiceAt = performance.now();
    const startedAt = lastVoiceAt;

    const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
      ? "audio/webm;codecs=opus"
      : MediaRecorder.isTypeSupported("audio/webm")
      ? "audio/webm"
      : "";

    this.mediaRecorder = mimeType
      ? new MediaRecorder(this.mediaStream, { mimeType })
      : new MediaRecorder(this.mediaStream);

    this.mediaRecorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) this.chunks.push(ev.data);
    };

    const blobPromise = new Promise((resolve, reject) => {
      this.mediaRecorder.onstop = () => {
        const blob = new Blob(this.chunks, { type: this.mediaRecorder?.mimeType || "audio/webm" });
        resolve({ blob, heardSpeech });
      };
      this.mediaRecorder.onerror = (e) => reject(e.error || new Error("Audio recorder error"));
    });

    this.mediaRecorder.start(100);
    this.onStatus("listening", "Listening locally... speak your command (click again when done).");

    const monitor = () => {
      if (!this.recording) return;
      analyser.getFloatTimeDomainData(timeData);
      let sumSq = 0;
      for (let i = 0; i < timeData.length; i++) sumSq += timeData[i] * timeData[i];
      const rms = Math.sqrt(sumSq / timeData.length);
      this.onVolume(rms);

      const now = performance.now();
      if (rms > 0.016) {
        speechFrames += 1;
        if (speechFrames >= 3) heardSpeech = true;
        lastVoiceAt = now;
      } else if (heardSpeech && now - lastVoiceAt >= silenceMs) {
        this.stopRecording();
        return;
      } else if (!heardSpeech && now - startedAt >= noSpeechTimeoutMs) {
        this.stopRecording();
        return;
      }
      this.rafId = requestAnimationFrame(monitor);
    };
    this.rafId = requestAnimationFrame(monitor);

    this.maxTimer = setTimeout(() => {
      if (this.recording) this.stopRecording();
    }, maxDurationMs);

    let recorded;
    try {
      recorded = await blobPromise;
    } finally {
      this._cleanupAudio();
    }

    if (!recorded.blob || recorded.blob.size < 200) {
      return "";
    }

    this.onStatus("decoding", "Processing audio locally...");
    const arrayBuf = await recorded.blob.arrayBuffer();
    const decodeCtx = new (window.AudioContext || window.webkitAudioContext)();
    let audioBuffer;
    try {
      audioBuffer = await decodeCtx.decodeAudioData(arrayBuf);
    } finally {
      decodeCtx.close().catch(() => {});
    }

    const targetRate = 16000;
    const frameCount = Math.max(1, Math.ceil(audioBuffer.duration * targetRate));
    const offlineCtx = new OfflineAudioContext(1, frameCount, targetRate);
    const bufSrc = offlineCtx.createBufferSource();
    bufSrc.buffer = audioBuffer;
    bufSrc.connect(offlineCtx.destination);
    bufSrc.start(0);
    const rendered = await offlineCtx.startRendering();
    const pcm16k = rendered.getChannelData(0);

    return await this.transcribeFloat32Samples(pcm16k);
  }
}
