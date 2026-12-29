import { pipeline, env } from "../vendor/local-speech/transformers.min.js";

const rootUrl = new URL("../", self.location.href).href;

// Force 100% offline/local execution — zero remote requests
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.useBrowserCache = false;
env.localModelPath = new URL("vendor/local-speech/models/", rootUrl).pathname;
env.backends.onnx.wasm.wasmPaths = new URL("vendor/local-speech/wasm/", rootUrl).pathname;
env.backends.onnx.wasm.simd = true;
env.backends.onnx.wasm.proxy = false;

// Use multi-threaded SIMD WASM automatically when COOP/COEP SharedArrayBuffer is available,
// and gracefully fall back to 1 thread under plain non-isolated servers.
const canUseThreads =
  typeof SharedArrayBuffer !== "undefined" && Boolean(self.crossOriginIsolated);
const hwCores = self.navigator?.hardwareConcurrency || 4;
env.backends.onnx.wasm.numThreads = canUseThreads
  ? Math.min(4, Math.max(2, Math.floor(hwCores / 2)))
  : 1;

let transcriberPromise = null;
let loadedModelId = "whisper-base";

async function getTranscriber() {
  if (!transcriberPromise) {
    self.postMessage({
      type: "status",
      stage: "loading",
      message: "Loading local offline Whisper Base model...",
    });

    const loadModel = (modelName) =>
      pipeline("automatic-speech-recognition", modelName, {
        quantized: true,
        progress_callback: (prog) => {
          if (prog && prog.status === "progress" && typeof prog.progress === "number") {
            self.postMessage({
              type: "progress",
              file: prog.file || "",
              progress: Math.round(prog.progress),
            });
          }
        },
      });

    transcriberPromise = loadModel("whisper-base")
      .then((p) => {
        loadedModelId = "whisper-base";
        return p;
      })
      .catch(async (err) => {
        // Fallback to whisper-tiny.en only if whisper-base directory is absent
        try {
          const fallback = await loadModel("whisper-tiny.en");
          loadedModelId = "whisper-tiny.en";
          return fallback;
        } catch {
          transcriberPromise = null;
          throw err;
        }
      });
  }
  return transcriberPromise;
}

self.addEventListener("message", async (event) => {
  const { type, id, audio, language } = event.data || {};

  if (type === "preload") {
    try {
      await getTranscriber();
      self.postMessage({
        type: "ready",
        model: loadedModelId,
        threads: env.backends.onnx.wasm.numThreads,
      });
    } catch (err) {
      self.postMessage({ type: "error", id, error: err?.message || String(err) });
    }
    return;
  }

  if (type === "transcribe") {
    try {
      const transcriber = await getTranscriber();
      self.postMessage({
        type: "status",
        stage: "transcribing",
        message: "Transcribing speech locally (Whisper Base)...",
      });
      const samples = audio instanceof Float32Array ? audio : new Float32Array(audio);

      // Multilingual whisper-base supports language ("english", "chinese", or null for auto)
      // and task: "transcribe" (preventing Chinese speech from being translated to English).
      // Single-window decoding (chunk_length_s: 0 for <30s clips) avoids chunk-stride artifacts.
      const isMultilingual = !loadedModelId.endsWith(".en");
      const useChunking = samples.length > 16000 * 28;
      const options = {
        return_timestamps: false,
        chunk_length_s: useChunking ? 24 : 0,
      };
      if (useChunking) {
        options.stride_length_s = 4;
      }
      if (isMultilingual) {
        options.task = "transcribe";
        if (language && language !== "auto") {
          options.language = language;
        }
      }

      const output = await transcriber(samples, options);
      const rawText = (output?.text || "").trim();
      self.postMessage({ type: "result", id, text: rawText });
    } catch (err) {
      self.postMessage({ type: "error", id, error: err?.message || String(err) });
    }
  }
});
