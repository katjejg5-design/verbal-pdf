/**
 * AudioWorkletProcessor for lossless raw Float32 PCM microphone capture.
 * Bypasses MediaRecorder Opus compression and preserves crisp speech onsets.
 */
class VerbalPcmCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._acc = new Float32Array(512);
    this._accLen = 0;
  }

  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0] || input[0].length === 0) {
      return true;
    }
    const ch0 = input[0];
    let offset = 0;
    while (offset < ch0.length) {
      const space = this._acc.length - this._accLen;
      const toCopy = Math.min(space, ch0.length - offset);
      this._acc.set(ch0.subarray(offset, offset + toCopy), this._accLen);
      this._accLen += toCopy;
      offset += toCopy;

      if (this._accLen === this._acc.length) {
        let sumSq = 0;
        const out = new Float32Array(this._acc.length);
        for (let i = 0; i < this._acc.length; i++) {
          const v = this._acc[i];
          out[i] = v;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / out.length);
        this.port.postMessage({ pcm: out, rms }, [out.buffer]);
        this._accLen = 0;
      }
    }
    return true;
  }
}

registerProcessor("verbal-pcm-capture", VerbalPcmCaptureProcessor);
