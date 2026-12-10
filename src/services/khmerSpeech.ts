import type { SpeakerGender, SpeakerSegment } from "../utils/speakerBridge";

export type { SpeakerGender, SpeakerSegment };

export type SpeechEngineMode = "browser" | "gemini-live";
export type SpeechLanguageMode = "km" | "auto" | "translate-km";

export interface TranscribeAudioResult {
  transcript: string;
  originalTranscript?: string;
  detectedLanguage?: string;
}

function toApiLanguageHint(mode: SpeechLanguageMode): string {
  if (mode === "translate-km") return "translate-km";
  if (mode === "auto") return "km-en";
  return "km";
}

interface BrowserSpeechRecognitionEvent extends Event {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      length: number;
      [index: number]: {
        transcript: string;
        confidence: number;
      };
    };
  };
}

interface BrowserSpeechRecognitionErrorEvent extends Event {
  error: string;
  message?: string;
}

interface BrowserSpeechRecognition extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

export function isBrowserSpeechSupported(): boolean {
  if (typeof window === "undefined") return false;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
}

function float32ToBase64Pcm16(float32: Float32Array): string {
  const int16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(int16.buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export interface SpeechSessionCallbacks {
  onInterim: (text: string) => void;
  onFinal: (text: string) => void;
  onStatusChange: (status: "connecting" | "listening" | "stopped") => void;
  onAudioLevel: (level: number) => void;
  onError: (message: string) => void;
}

export interface ActiveSpeechSession {
  stop: () => void;
}

export function startBrowserKhmerSpeech(
  langMode: SpeechLanguageMode,
  callbacks: SpeechSessionCallbacks
): ActiveSpeechSession {
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;

  if (!Ctor) {
    callbacks.onError(
      "កម្មវិធីរុករក (Browser) នេះមិនគាំទ្រ Web Speech API ទេ។ សូមប្តូរទៅប្រើ Gemini Live AI ជំនួសវិញ។"
    );
    callbacks.onStatusChange("stopped");
    return { stop: () => {} };
  }

  let shouldContinue = true;
  let recognition: BrowserSpeechRecognition | null = null;
  let restartTimer: number | null = null;
  let micStream: MediaStream | null = null;
  let audioCtx: AudioContext | null = null;
  let animFrameId: number | null = null;

  const stopMeter = () => {
    if (animFrameId !== null) {
      cancelAnimationFrame(animFrameId);
      animFrameId = null;
    }
    if (audioCtx) {
      audioCtx.close().catch(() => {});
      audioCtx = null;
    }
    if (micStream) {
      micStream.getTracks().forEach((t) => t.stop());
      micStream = null;
    }
    callbacks.onAudioLevel(0);
  };

  if (navigator.mediaDevices?.getUserMedia) {
    navigator.mediaDevices
      .getUserMedia({ audio: true })
      .then((stream) => {
        if (!shouldContinue) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        micStream = stream;
        audioCtx = new AudioContext();
        const source = audioCtx.createMediaStreamSource(stream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);
        const tick = () => {
          if (!shouldContinue) return;
          analyser.getByteTimeDomainData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) {
            const v = (data[i] - 128) / 128;
            sum += v * v;
          }
          const rms = Math.sqrt(sum / data.length);
          callbacks.onAudioLevel(Math.min(1, rms * 4.5));
          animFrameId = requestAnimationFrame(tick);
        };
        tick();
      })
      .catch(() => {
        // Ignore meter error; SpeechRecognition manages its own mic access
      });
  }

  const spawn = () => {
    if (!shouldContinue) return;
    const rec = new Ctor();
    recognition = rec;
    rec.lang = langMode === "translate-km" ? "en-US" : "km-KH";
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onstart = () => {
      if (shouldContinue) {
        callbacks.onStatusChange("listening");
      }
    };

    rec.onresult = (event) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const transcript = result[0]?.transcript ?? "";
        if (result.isFinal) {
          callbacks.onInterim("");
          if (transcript.trim()) {
            callbacks.onFinal(transcript);
          }
        } else {
          interim += transcript;
        }
      }
      callbacks.onInterim(interim);
    };

    rec.onerror = (event) => {
      if (event.error === "no-speech" || event.error === "aborted") {
        return;
      }
      if (
        event.error === "not-allowed" ||
        event.error === "service-not-allowed"
      ) {
        shouldContinue = false;
        callbacks.onError(
          "សូមអនុញ្ញាតឱ្យកម្មវិធីប្រើប្រាស់មីក្រូហ្វូន (Microphone permission) ជាមុនសិន។"
        );
        callbacks.onStatusChange("stopped");
        stopMeter();
        return;
      }
      if (event.error === "network") {
        callbacks.onError(
          "ការតភ្ជាប់អ៊ីនធឺណិតសម្រាប់ Google Voice Typing មានបញ្ហា។ អ្នកអាចសាកល្បង Gemini Live AI។"
        );
      } else {
        callbacks.onError(`បញ្ហាការស្តាប់សំឡេង៖ ${event.error}`);
      }
    };

    rec.onend = () => {
      callbacks.onInterim("");
      if (shouldContinue) {
        restartTimer = window.setTimeout(() => {
          if (shouldContinue) spawn();
        }, 120);
      } else {
        callbacks.onStatusChange("stopped");
        stopMeter();
      }
    };

    try {
      callbacks.onStatusChange("connecting");
      rec.start();
    } catch {
      if (shouldContinue) {
        restartTimer = window.setTimeout(() => {
          if (shouldContinue) spawn();
        }, 250);
      }
    }
  };

  spawn();

  return {
    stop: () => {
      shouldContinue = false;
      if (restartTimer !== null) {
        clearTimeout(restartTimer);
        restartTimer = null;
      }
      try {
        recognition?.stop();
      } catch {
        // ignore
      }
      stopMeter();
      callbacks.onInterim("");
      callbacks.onStatusChange("stopped");
    },
  };
}

export function startGeminiLiveSpeech(
  langMode: SpeechLanguageMode,
  callbacks: SpeechSessionCallbacks
): ActiveSpeechSession {
  let stopped = false;
  let ws: WebSocket | null = null;
  let audioCtx: AudioContext | null = null;
  let processor: ScriptProcessorNode | null = null;
  let stream: MediaStream | null = null;

  const cleanup = () => {
    stopped = true;
    try {
      processor?.disconnect();
    } catch {
      // ignore
    }
    if (audioCtx) {
      audioCtx.close().catch(() => {});
      audioCtx = null;
    }
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.close();
    }
    ws = null;
    callbacks.onAudioLevel(0);
    callbacks.onInterim("");
    callbacks.onStatusChange("stopped");
  };

  (async () => {
    try {
      callbacks.onStatusChange("connecting");
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      if (stopped) {
        cleanup();
        return;
      }

      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const wsUrl = `${protocol}//${window.location.host}/ws/transcribe?lang=${langMode}`;
      ws = new WebSocket(wsUrl);

      ws.onmessage = (event) => {
        if (stopped) return;
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === "ready") {
            callbacks.onStatusChange("listening");
          } else if (msg.type === "interim" && typeof msg.text === "string") {
            callbacks.onInterim(msg.text);
          } else if (msg.type === "final" && typeof msg.text === "string") {
            callbacks.onInterim("");
            if (msg.text.trim()) {
              callbacks.onFinal(msg.text);
            }
          } else if (msg.type === "error") {
            callbacks.onError(
              msg.message || "ការតភ្ជាប់ Gemini Live មានបញ្ហា។"
            );
            cleanup();
          } else if (msg.type === "closed") {
            cleanup();
          }
        } catch {
          // ignore malformed ws message
        }
      };

      ws.onerror = () => {
        if (!stopped) {
          callbacks.onError(
            "មិនអាចភ្ជាប់ទៅកាន់សេវាកម្មបម្លែងសំឡេងផ្ទាល់បានទេ។"
          );
          cleanup();
        }
      };

      ws.onclose = () => {
        if (!stopped) {
          cleanup();
        }
      };

      audioCtx = new AudioContext({ sampleRate: 16000 });
      const source = audioCtx.createMediaStreamSource(stream);
      processor = audioCtx.createScriptProcessor(4096, 1, 1);
      source.connect(processor);
      processor.connect(audioCtx.destination);

      processor.onaudioprocess = (e) => {
        if (stopped) return;
        const channel = e.inputBuffer.getChannelData(0);
        let sum = 0;
        for (let i = 0; i < channel.length; i++) {
          sum += channel[i] * channel[i];
        }
        const rms = Math.sqrt(sum / channel.length);
        callbacks.onAudioLevel(Math.min(1, rms * 5));

        if (ws && ws.readyState === WebSocket.OPEN) {
          const base64 = float32ToBase64Pcm16(channel);
          ws.send(JSON.stringify({ audio: base64 }));
        }
      };
    } catch (err: unknown) {
      const msg =
        err instanceof Error && err.name === "NotAllowedError"
          ? "សូមអនុញ្ញាតឱ្យកម្មវិធីប្រើប្រាស់មីក្រូហ្វូន (Microphone permission) ជាមុនសិន។"
          : "មិនអាចបើកមីក្រូហ្វូនបានទេ។";
      callbacks.onError(msg);
      cleanup();
    }
  })();

  return {
    stop: cleanup,
  };
}

export interface WavClipRecorder {
  stopAndBuildWav: () => Promise<Blob | null>;
  cancel: () => void;
}

function encodeWavFromFloat32(
  chunks: Float32Array[],
  sampleRate: number
): { blob: Blob | null; reason?: "too-short" | "silent" } {
  const rate = Math.round(sampleRate) || 16000;
  let totalSamples = 0;
  let maxAmp = 0;
  for (const c of chunks) {
    totalSamples += c.length;
    for (let i = 0; i < c.length; i++) {
      const a = Math.abs(c[i]);
      if (a > maxAmp) maxAmp = a;
    }
  }
  if (totalSamples < rate * 0.25) {
    return { blob: null, reason: "too-short" };
  }
  if (maxAmp < 0.0001) {
    return { blob: null, reason: "silent" };
  }

  const dataByteLength = totalSamples * 2;
  const buffer = new ArrayBuffer(44 + dataByteLength);
  const view = new DataView(buffer);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) {
      view.setUint8(offset + i, s.charCodeAt(i));
    }
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataByteLength, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataByteLength, true);

  let offset = 44;
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.length; i++) {
      const s = Math.max(-1, Math.min(1, chunk[i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  }

  return { blob: new Blob([buffer], { type: "audio/wav" }) };
}

export async function startWavClipRecorder(): Promise<WavClipRecorder> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });
  const audioCtx = new AudioContext({ sampleRate: 16000 });
  if (audioCtx.state === "suspended") {
    await audioCtx.resume();
  }
  const source = audioCtx.createMediaStreamSource(stream);
  const processor = audioCtx.createScriptProcessor(4096, 1, 1);
  const chunks: Float32Array[] = [];
  let finished = false;

  processor.onaudioprocess = (e) => {
    if (finished) return;
    const data = e.inputBuffer.getChannelData(0);
    chunks.push(new Float32Array(data));
  };

  source.connect(processor);
  processor.connect(audioCtx.destination);

  const cleanup = async () => {
    finished = true;
    try {
      processor.disconnect();
      source.disconnect();
    } catch {
      // ignore
    }
    stream.getTracks().forEach((t) => t.stop());
    try {
      await audioCtx.close();
    } catch {
      // ignore
    }
  };

  return {
    stopAndBuildWav: async () => {
      const rate = audioCtx.sampleRate || 16000;
      await cleanup();
      const { blob, reason } = encodeWavFromFloat32(chunks, rate);
      if (!blob) {
        if (reason === "silent") {
          throw new Error(
            "មិនឮសំឡេងពីមីក្រូហ្វូនទេ។ សូមពិនិត្យមីក្រូហ្វូនរបស់អ្នក ហើយនិយាយម្តងទៀត។"
          );
        }
        return null;
      }
      return blob;
    },
    cancel: () => {
      void cleanup();
    },
  };
}

async function postJsonApi<T>(
  url: string,
  payload: unknown,
  fallbackError: string
): Promise<T> {
  const attemptFetch = async (): Promise<{
    res: Response;
    rawText: string;
    parsed: (T & { error?: string }) | null;
  }> => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const rawText = await res.text();
    let parsed: (T & { error?: string }) | null = null;
    try {
      parsed = rawText ? (JSON.parse(rawText) as T & { error?: string }) : null;
    } catch {
      parsed = null;
    }
    return { res, rawText, parsed };
  };

  let result = await attemptFetch();
  if (!result.parsed && result.rawText.trimStart().startsWith("<")) {
    await new Promise((r) => setTimeout(r, 1200));
    result = await attemptFetch();
  }

  const { res, rawText, parsed } = result;
  if (!parsed) {
    if (res.status === 413) {
      throw new Error(
        "ទំហំឯកសារសំឡេងធំពេកមិនអាចផ្ញើបានទេ។ សូមសាកល្បងឯកសារតូចជាង 15MB។"
      );
    }
    if (rawText.trimStart().startsWith("<")) {
      throw new Error(
        "ម៉ាស៊ីនមេកំពុងរៀបចំឡើងវិញ ឬទទួលបានទំព័រ HTML ជំនួសទិន្នន័យ។ សូមផ្ទុកទំព័រឡើងវិញ (Refresh) រួចសាកល្បងម្តងទៀត។"
      );
    }
    throw new Error(fallbackError);
  }
  if (!res.ok) {
    throw new Error(parsed.error || fallbackError);
  }
  return parsed;
}

async function blobToBase64AndMime(
  blob: Blob
): Promise<{ base64: string; mimeType: string }> {
  if (!blob || blob.size < 128) {
    throw new Error(
      "ទិន្នន័យសំឡេងទទេ ឬខ្លីពេក។ សូមសាកល្បងថត ឬជ្រើសរើសឯកសារម្តងទៀត។"
    );
  }

  const base64 = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const commaIdx = result.indexOf(",");
      const raw = (commaIdx >= 0 ? result.slice(commaIdx + 1) : result).trim();
      if (!raw) {
        reject(new Error("ទិន្នន័យសំឡេងទទេ ឬមិនអាចអានបាន។"));
        return;
      }
      resolve(raw);
    };
    reader.onerror = () =>
      reject(new Error("មិនអាចអានឯកសារសំឡេងបានទេ។"));
    reader.readAsDataURL(blob);
  });

  const fileName = blob instanceof File ? blob.name.toLowerCase() : "";
  let resolvedMime = (blob.type || "").split(";")[0].trim().toLowerCase();
  if (!resolvedMime || resolvedMime === "application/octet-stream") {
    if (fileName.endsWith(".mp4")) resolvedMime = "video/mp4";
    else if (fileName.endsWith(".mov")) resolvedMime = "video/quicktime";
    else if (fileName.endsWith(".webm")) resolvedMime = "video/webm";
    else if (fileName.endsWith(".mp3")) resolvedMime = "audio/mp3";
    else if (fileName.endsWith(".wav")) resolvedMime = "audio/wav";
    else if (fileName.endsWith(".m4a")) resolvedMime = "audio/mp4";
    else if (fileName.endsWith(".aac")) resolvedMime = "audio/aac";
    else if (fileName.endsWith(".ogg")) resolvedMime = "audio/ogg";
    else if (fileName.endsWith(".flac")) resolvedMime = "audio/flac";
    else resolvedMime = "audio/wav";
  }

  return { base64, mimeType: resolvedMime };
}

export async function transcribeAudioBlobDetailed(
  blob: Blob,
  languageHint: SpeechLanguageMode
): Promise<TranscribeAudioResult> {
  const { base64, mimeType } = await blobToBase64AndMime(blob);
  const data = await postJsonApi<{
    transcript?: string;
    originalTranscript?: string;
    detectedLanguage?: string;
  }>(
    "/api/transcribe-audio",
    {
      audioBase64: base64,
      mimeType,
      languageHint: toApiLanguageHint(languageHint),
    },
    "មិនអាចបម្លែងសំឡេងជាអត្ថបទបានទេ។"
  );
  return {
    transcript: data.transcript ?? "",
    originalTranscript: data.originalTranscript,
    detectedLanguage: data.detectedLanguage,
  };
}

export async function transcribeAudioBlob(
  blob: Blob,
  languageHint: SpeechLanguageMode
): Promise<string> {
  const res = await transcribeAudioBlobDetailed(blob, languageHint);
  return res.transcript;
}

export async function transcribeMediaFileDetailed(
  file: File,
  languageHint: SpeechLanguageMode,
  onProgress?: (stage: string) => void
): Promise<TranscribeAudioResult> {
  if (!file || file.size < 128) {
    throw new Error("ឯកសារនេះទទេ ឬមានទំហំតូចពេកមិនអាចបម្លែងបានទេ។");
  }

  const isVideoLike =
    file.type.startsWith("video/") ||
    /\.(mp4|mov|m4v|webm|mkv)$/i.test(file.name);

  try {
    onProgress?.(
      isVideoLike
        ? "កំពុងទាញយកសំឡេងពីឯកសារ MP4..."
        : "កំពុងរៀបចំទិន្នន័យសំឡេង..."
    );
    const arrayBuffer = await file.arrayBuffer();
    const decodeCtx = new AudioContext();
    let decoded: AudioBuffer;
    try {
      decoded = await decodeCtx.decodeAudioData(arrayBuffer);
    } finally {
      await decodeCtx.close().catch(() => {});
    }

    if (!decoded || decoded.duration < 0.25 || decoded.numberOfChannels === 0) {
      throw new Error("NO_AUDIO_TRACK");
    }

    const targetRate = 16000;
    const targetLength = Math.max(1, Math.ceil(decoded.duration * targetRate));
    const offlineCtx = new OfflineAudioContext(1, targetLength, targetRate);
    const source = offlineCtx.createBufferSource();
    source.buffer = decoded;
    source.connect(offlineCtx.destination);
    source.start(0);
    const rendered = await offlineCtx.startRendering();
    const channelData = rendered.getChannelData(0);

    const chunkSamples = targetRate * 180;
    const totalChunks = Math.max(
      1,
      Math.ceil(channelData.length / chunkSamples)
    );
    const parts: string[] = [];
    const origParts: string[] = [];
    let detectedLang: string | undefined;

    for (let idx = 0; idx < totalChunks; idx++) {
      const start = idx * chunkSamples;
      const end = Math.min(channelData.length, start + chunkSamples);
      const slice = channelData.subarray(start, end);
      const { blob } = encodeWavFromFloat32([slice], targetRate);
      if (!blob) continue;

      onProgress?.(
        totalChunks > 1
          ? languageHint === "translate-km"
            ? `កំពុងបកប្រែសំឡេងដើម → ខ្មែរ (ភាគ ${idx + 1}/${totalChunks})...`
            : `កំពុងបម្លែងសំឡេង (ភាគ ${idx + 1}/${totalChunks})...`
          : languageHint === "translate-km"
          ? "កំពុងបកប្រែសំឡេងដើមទៅជាភាសាខ្មែរ..."
          : "កំពុងបម្លែងសំឡេងជាអក្សរខ្មែរ..."
      );

      const chunkResult = await transcribeAudioBlobDetailed(blob, languageHint);
      if (chunkResult.transcript.trim()) {
        parts.push(chunkResult.transcript.trim());
      }
      if (chunkResult.originalTranscript?.trim()) {
        origParts.push(chunkResult.originalTranscript.trim());
      }
      if (!detectedLang && chunkResult.detectedLanguage) {
        detectedLang = chunkResult.detectedLanguage;
      }
    }

    if (parts.length === 0) {
      throw new Error("មិនមានសំឡេងនិយាយត្រូវបានរកឃើញនៅក្នុងឯកសារនេះទេ។");
    }
    return {
      transcript: parts.join(" "),
      originalTranscript: origParts.length > 0 ? origParts.join(" ") : undefined,
      detectedLanguage: detectedLang,
    };
  } catch (extractErr) {
    if (
      extractErr instanceof Error &&
      extractErr.message === "មិនមានសំឡេងនិយាយត្រូវបានរកឃើញនៅក្នុងឯកសារនេះទេ។"
    ) {
      throw extractErr;
    }

    if (file.size > 15 * 1024 * 1024) {
      throw new Error(
        "មិនអាចទាញយកសំឡេងពីឯកសារ MP4 នេះដោយផ្ទាល់បានទេ ហើយឯកសារមានទំហំធំជាង 15MB។ សូមសាកល្បងឯកសារតូចជាងនេះ ឬឯកសារ MP3/WAV។"
      );
    }

    onProgress?.(
      languageHint === "translate-km"
        ? "កំពុងបញ្ជូនឯកសារ MP4 ទៅបកប្រែជាភាសាខ្មែរ..."
        : "កំពុងបញ្ជូនឯកសារ MP4 ទៅបម្លែង..."
    );
    return transcribeAudioBlobDetailed(file, languageHint);
  }
}

export async function transcribeMediaFile(
  file: File,
  languageHint: SpeechLanguageMode,
  onProgress?: (stage: string) => void
): Promise<string> {
  const res = await transcribeMediaFileDetailed(file, languageHint, onProgress);
  return res.transcript;
}

export async function polishKhmerText(text: string): Promise<string> {
  const data = await postJsonApi<{ polished?: string }>(
    "/api/polish-khmer",
    { text },
    "មិនអាចកែសម្រួលអត្ថបទបានទេ។"
  );
  return data.polished ?? text;
}

export interface TranslationLanguageOption {
  code: string;
  labelKh: string;
  nativeLabel: string;
}

export const TARGET_TRANSLATION_LANGUAGES: TranslationLanguageOption[] = [
  { code: "km", labelKh: "ខ្មែរ", nativeLabel: "អក្សរខ្មែរ" },
  { code: "en", labelKh: "អង់គ្លេស", nativeLabel: "English" },
  { code: "zh", labelKh: "ចិន", nativeLabel: "中文" },
  { code: "th", labelKh: "ថៃ", nativeLabel: "ไทย" },
  { code: "vi", labelKh: "វៀតណាម", nativeLabel: "Tiếng Việt" },
  { code: "fr", labelKh: "បារាំង", nativeLabel: "Français" },
  { code: "ja", labelKh: "ជប៉ុន", nativeLabel: "日本語" },
  { code: "ko", labelKh: "កូរ៉េ", nativeLabel: "한국어" },
  { code: "es", labelKh: "អេស្ប៉ាញ", nativeLabel: "Español" },
];

export interface TranslatedOutputItem {
  code: string;
  languageName: string;
  translatedText: string;
}

export async function translateTranscriptMultilingual(
  text: string,
  targetLanguages: string[]
): Promise<TranslatedOutputItem[]> {
  const data = await postJsonApi<{ translations?: TranslatedOutputItem[] }>(
    "/api/translate-multilingual",
    { text, targetLanguages },
    "មិនអាចបកប្រែអត្ថបទបានទេ។"
  );
  return Array.isArray(data.translations) ? data.translations : [];
}

export async function analyzeSpeakersInAudioBlob(
  blob: Blob,
  languageHint: SpeechLanguageMode,
  offsetSeconds = 0,
  translateToKhmer = false
): Promise<SpeakerSegment[]> {
  const { base64, mimeType } = await blobToBase64AndMime(blob);
  const data = await postJsonApi<{ segments?: SpeakerSegment[] }>(
    "/api/analyze-speakers",
    {
      audioBase64: base64,
      mimeType,
      languageHint: toApiLanguageHint(languageHint),
      offsetSeconds,
      translateToKhmer: translateToKhmer || languageHint === "translate-km",
    },
    "មិនអាចវិភាគសំឡេងតួអង្គបានទេ។"
  );
  return Array.isArray(data.segments) ? data.segments : [];
}

export async function analyzeSpeakersInMediaFile(
  file: File,
  languageHint: SpeechLanguageMode,
  onProgress?: (stage: string) => void,
  translateToKhmer = false
): Promise<SpeakerSegment[]> {
  if (!file || file.size < 128) {
    throw new Error("ឯកសារនេះទទេ ឬមានទំហំតូចពេកមិនអាចវិភាគបានទេ។");
  }

  const isTranslateKh = translateToKhmer || languageHint === "translate-km";
  const isVideoLike =
    file.type.startsWith("video/") ||
    /\.(mp4|mov|m4v|webm|mkv)$/i.test(file.name);

  try {
    onProgress?.(
      isVideoLike
        ? isTranslateKh
          ? "កំពុងទាញយកសំឡេងពី MP4 ដើម្បីបកប្រែជាខ្មែរ..."
          : "កំពុងទាញយកសំឡេងពី MP4 ដើម្បីវិភាគតួអង្គ..."
        : isTranslateKh
        ? "កំពុងរៀបចំសំឡេងដើមដើម្បីបកប្រែជាខ្មែរ..."
        : "កំពុងរៀបចំសំឡេងដើម្បីវិភាគតួអង្គ..."
    );
    const arrayBuffer = await file.arrayBuffer();
    const decodeCtx = new AudioContext();
    let decoded: AudioBuffer;
    try {
      decoded = await decodeCtx.decodeAudioData(arrayBuffer);
    } finally {
      await decodeCtx.close().catch(() => {});
    }

    if (!decoded || decoded.duration < 0.25 || decoded.numberOfChannels === 0) {
      throw new Error("NO_AUDIO_TRACK");
    }

    const targetRate = 16000;
    const targetLength = Math.max(1, Math.ceil(decoded.duration * targetRate));
    const offlineCtx = new OfflineAudioContext(1, targetLength, targetRate);
    const source = offlineCtx.createBufferSource();
    source.buffer = decoded;
    source.connect(offlineCtx.destination);
    source.start(0);
    const rendered = await offlineCtx.startRendering();
    const channelData = rendered.getChannelData(0);

    const chunkSamples = targetRate * 180;
    const totalChunks = Math.max(
      1,
      Math.ceil(channelData.length / chunkSamples)
    );
    const allSegments: SpeakerSegment[] = [];

    for (let idx = 0; idx < totalChunks; idx++) {
      const start = idx * chunkSamples;
      const end = Math.min(channelData.length, start + chunkSamples);
      const slice = channelData.subarray(start, end);
      const { blob } = encodeWavFromFloat32([slice], targetRate);
      if (!blob) continue;

      onProgress?.(
        totalChunks > 1
          ? isTranslateKh
            ? `កំពុងបកប្រែសំឡេងដើម → ខ្មែរ (ភាគ ${idx + 1}/${totalChunks})...`
            : `កំពុងវិភាគសំឡេង ប្រុស/ស្រី (ភាគ ${idx + 1}/${totalChunks})...`
          : isTranslateKh
          ? "កំពុងវិភាគតួអង្គ និងបកប្រែសំឡេងដើម → ខ្មែរ..."
          : "កំពុងវិភាគសំឡេង ប្រុស / ស្រី តាមឃ្លា និងវិនាទី..."
      );

      const chunkSegments = await analyzeSpeakersInAudioBlob(
        blob,
        languageHint,
        idx * 180,
        isTranslateKh
      );
      allSegments.push(...chunkSegments);
    }

    if (allSegments.length === 0) {
      throw new Error("មិនមានសំឡេងនិយាយត្រូវបានរកឃើញនៅក្នុងឯកសារនេះទេ។");
    }
    return allSegments;
  } catch (extractErr) {
    if (
      extractErr instanceof Error &&
      extractErr.message === "មិនមានសំឡេងនិយាយត្រូវបានរកឃើញនៅក្នុងឯកសារនេះទេ។"
    ) {
      throw extractErr;
    }

    if (file.size > 15 * 1024 * 1024) {
      throw new Error(
        "មិនអាចទាញយកសំឡេងពីឯកសារ MP4 នេះដោយផ្ទាល់បានទេ ហើយឯកសារមានទំហំធំជាង 15MB។ សូមសាកល្បងឯកសារតូចជាងនេះ ឬឯកសារ MP3/WAV។"
      );
    }

    onProgress?.(
      isTranslateKh
        ? "កំពុងបកប្រែសំឡេងដើមទៅជាខ្មែរ..."
        : "កំពុងវិភាគសំឡេង ប្រុស / ស្រី ពីឯកសារ..."
    );
    return analyzeSpeakersInAudioBlob(file, languageHint, 0, isTranslateKh);
  }
}

export async function translateSpeakerSegments(
  segments: SpeakerSegment[],
  targetLanguages: string[],
  onProgress?: (stage: string) => void
): Promise<SpeakerSegment[]> {
  if (segments.length === 0 || targetLanguages.length === 0) {
    return segments;
  }

  const batchSize = 35;
  const totalBatches = Math.ceil(segments.length / batchSize);
  const mergedTranslations: Record<string, Record<string, string>> = {};

  for (let b = 0; b < totalBatches; b++) {
    const slice = segments.slice(b * batchSize, (b + 1) * batchSize);
    onProgress?.(
      totalBatches > 1
        ? `កំពុងបកប្រែឃ្លាតួអង្គ (${b + 1}/${totalBatches})...`
        : "កំពុងបកប្រែឃ្លាតួអង្គទៅច្រើនភាសា..."
    );

    const data = await postJsonApi<{
      translationsBySegment?: Record<string, Record<string, string>>;
    }>(
      "/api/translate-speaker-segments",
      {
        segments: slice.map((s) => ({
          id: s.id,
          speakerLabel: s.speakerLabel,
          gender: s.gender,
          text: s.text,
        })),
        targetLanguages,
      },
      "មិនអាចបកប្រែឃ្លាសំឡេងតួអង្គបានទេ។"
    );

    const map = data.translationsBySegment ?? {};
    for (const segId of Object.keys(map)) {
      mergedTranslations[segId] = {
        ...(mergedTranslations[segId] ?? {}),
        ...map[segId],
      };
    }
  }

  return segments.map((s) => ({
    ...s,
    translations: {
      ...(s.translations ?? {}),
      ...(mergedTranslations[s.id] ?? {}),
    },
  }));
}

export function formatTimestampSec(seconds: number): string {
  const safe = Math.max(0, seconds);
  const totalTenths = Math.round(safe * 10);
  const mins = Math.floor(totalTenths / 600);
  const wholeSecs = Math.floor((totalTenths % 600) / 10);
  const tenths = totalTenths % 10;
  return `${String(mins).padStart(2, "0")}:${String(wholeSecs).padStart(
    2,
    "0"
  )}.${tenths}`;
}

export function formatDiarizedScript(
  segments: SpeakerSegment[],
  langMode: "original" | "all" | string = "original"
): string {
  return segments
    .map((s) => {
      const header = `[${formatTimestampSec(s.startSec)} – ${formatTimestampSec(
        s.endSec
      )}] ${s.speakerLabel}:`;
      if (langMode === "original") {
        return `${header} ${s.text}`;
      }
      if (langMode === "all") {
        const trLines = Object.entries(s.translations ?? {})
          .map(([code, txt]) => {
            const meta = TARGET_TRANSLATION_LANGUAGES.find(
              (l) => l.code === code
            );
            const label = meta ? meta.labelKh : code.toUpperCase();
            return `  - ${label}: ${txt}`;
          })
          .join("\n");
        return trLines
          ? `${header} ${s.text}\n${trLines}`
          : `${header} ${s.text}`;
      }
      const translated = s.translations?.[langMode];
      return `${header} ${translated || s.text}`;
    })
    .join("\n");
}

function toSrtTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalMs = Math.round(safe * 1000);
  const hrs = Math.floor(totalMs / 3600000);
  const mins = Math.floor((totalMs % 3600000) / 60000);
  const secs = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(
    2,
    "0"
  )}:${String(secs).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

export function formatDiarizedSrt(
  segments: SpeakerSegment[],
  langMode: "original" | "all" | string = "original"
): string {
  return segments
    .map((s, i) => {
      let body = s.text;
      if (langMode === "all") {
        const extra = Object.values(s.translations ?? {}).filter(Boolean);
        body = [s.text, ...extra].join("\n");
      } else if (langMode !== "original") {
        body = s.translations?.[langMode] || s.text;
      }
      return `${i + 1}\n${toSrtTime(s.startSec)} --> ${toSrtTime(s.endSec)}\n[${
        s.speakerLabel
      }] ${body}\n`;
    })
    .join("\n");
}
