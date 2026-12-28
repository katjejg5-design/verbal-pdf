import { pipeline, env } from "../vendor/local-speech/transformers.min.js";

const rootUrl = new URL("../", self.location.href).href;

// Force 100% offline/local execution — zero remote requests
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.useBrowserCache = false;
env.localModelPath = new URL("vendor/local-speech/models/", rootUrl).pathname;
env.backends.onnx.wasm.wasmPaths = new URL("vendor/local-speech/wasm/", rootUrl).pathname;
env.backends.onnx.wasm.numThreads = 1;
env.backends.onnx.wasm.proxy = false;

let transcriberPromise = null;

async function getTranscriber() {
  if (!transcriberPromise) {
    self.postMessage({ type: "status", stage: "loading", message: "Loading local offline speech model..." });
    transcriberPromise = pipeline("automatic-speech-recognition", "whisper-tiny.en", {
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
    }).catch((err) => {
      transcriberPromise = null;
      throw err;
    });
  }
  return transcriberPromise;
}

self.addEventListener("message", async (event) => {
  const { type, id, audio } = event.data || {};

  if (type === "preload") {
    try {
      await getTranscriber();
      self.postMessage({ type: "ready" });
    } catch (err) {
      self.postMessage({ type: "error", id, error: err?.message || String(err) });
    }
    return;
  }

  if (type === "transcribe") {
    try {
      const transcriber = await getTranscriber();
      self.postMessage({ type: "status", stage: "transcribing", message: "Transcribing speech locally..." });
      const samples = audio instanceof Float32Array ? audio : new Float32Array(audio);
      const output = await transcriber(samples, {
        chunk_length_s: 15,
        stride_length_s: 3,
        return_timestamps: false,
      });
      const rawText = (output?.text || "").trim();
      self.postMessage({ type: "result", id, text: rawText });
    } catch (err) {
      self.postMessage({ type: "error", id, error: err?.message || String(err) });
    }
  }
});
