import express from "express";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { WebSocketServer, WebSocket } from "ws";
import {
  GoogleGenAI,
  type LiveServerMessage,
  Modality,
  ThinkingLevel,
  Type,
} from "@google/genai";

const execFileAsync = promisify(execFile);

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === "production";

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

const ttsAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: "v1beta",
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

const liveAi = ttsAi;

function isTransientUnavailable(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes("503") ||
    msg.includes("UNAVAILABLE") ||
    msg.includes("high demand") ||
    msg.includes("temporarily unavailable") ||
    msg.includes("DEADLINE_EXCEEDED")
  );
}

function isQuotaExhausted(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes("429") ||
    msg.includes("RESOURCE_EXHAUSTED") ||
    msg.toLowerCase().includes("quota") ||
    msg.toLowerCase().includes("rate limit")
  );
}

let hydrogenCooldownUntil = 0;
function shouldSkipHydrogen(): boolean {
  return Date.now() < hydrogenCooldownUntil;
}
function markHydrogenQuotaHit(err: unknown) {
  if (isQuotaExhausted(err)) {
    hydrogenCooldownUntil = Date.now() + 10 * 60 * 1000;
  }
}

async function withRetry<T>(fn: () => Promise<T>, retries = 2): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (!isTransientUnavailable(err) || attempt === retries) {
        throw err;
      }
      const delayMs =
        700 * Math.pow(2, attempt) + Math.floor(Math.random() * 250);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastErr;
}

const THAI_SCRIPT_REGEX = /[\u0E00-\u0E7F]/;

function stripThaiChars(input: string): string {
  return input
    .replace(/[\u0E00-\u0E7F]+/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

async function enforcePureKhmerNoThai(text: string): Promise<string> {
  if (!text || !THAI_SCRIPT_REGEX.test(text)) {
    return text;
  }
  const cleanupInstruction =
    "The following Khmer transcript accidentally contains Thai script/words due to speech recognition confusion. Convert or replace ALL Thai script (U+0E00–U+0E7F) into proper, natural Khmer Unicode script (អក្សរខ្មែរ) matching the intended Khmer speech context, or remove untranslatable Thai artifacts. Keep any valid English terms as English. Strictly output ZERO Thai characters. Output only the corrected Khmer text.";
  try {
    const response = await withRetry(() =>
      ai.models.generateContent({
        model: "gemini-3.5-flash-lite",
        contents: text,
        config: {
          systemInstruction: cleanupInstruction,
        },
      })
    );
    const cleaned = (response.text ?? "").trim();
    return stripThaiChars(cleaned || text);
  } catch {
    return stripThaiChars(text);
  }
}

function pickPrebuiltVoice(gender?: string, preset?: string): string {
  if (gender === "male") {
    if (preset === "short_reel") return "Puck";
    if (preset === "news_anchor") return "Fenrir";
    return "Charon";
  }
  if (preset === "storyteller" || preset === "short_reel") return "Zephyr";
  return "Kore";
}

function getRequestOrigin(req: express.Request): string {
  const proto =
    (req.headers["x-forwarded-proto"] as string | undefined)?.split(",")[0]?.trim() ||
    req.protocol ||
    "http";
  const host =
    (req.headers["x-forwarded-host"] as string | undefined)?.split(",")[0]?.trim() ||
    req.get("host") ||
    `localhost:${PORT}`;
  return `${proto}://${host}`;
}

function hasGeminiKey(): boolean {
  const k = process.env.GEMINI_API_KEY;
  return Boolean(k && k !== "MY_GEMINI_API_KEY");
}

function inferAudioMime(filename?: string, rawMime?: string): string {
  if (rawMime && rawMime !== "application/octet-stream") {
    return rawMime.split(";")[0].trim();
  }
  const lower = (filename || "").toLowerCase();
  if (lower.endsWith(".mp3")) return "audio/mpeg";
  if (lower.endsWith(".wav")) return "audio/wav";
  if (lower.endsWith(".m4a")) return "audio/mp4";
  if (lower.endsWith(".ogg") || lower.endsWith(".opus")) return "audio/ogg";
  if (lower.endsWith(".webm")) return "audio/webm";
  if (lower.endsWith(".flac")) return "audio/flac";
  return "audio/wav";
}

function parseMultipartForm(
  body: Buffer,
  contentType: string
): { fields: Record<string, string>; file?: { data: Buffer; filename: string; mimeType: string } } {
  const boundaryMatch = contentType.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
  if (!boundaryMatch) {
    throw new Error("Missing multipart boundary in Content-Type header.");
  }
  const boundaryStr = boundaryMatch[1] || boundaryMatch[2];
  const boundaryBuf = Buffer.from(`--${boundaryStr}`);
  const fields: Record<string, string> = {};
  let parsedFile: { data: Buffer; filename: string; mimeType: string } | undefined;

  let pos = body.indexOf(boundaryBuf);
  while (pos !== -1) {
    pos += boundaryBuf.length;
    if (body[pos] === 45 && body[pos + 1] === 45) break; // -- closing boundary
    if (body[pos] === 13 && body[pos + 1] === 10) pos += 2;

    const headerEnd = body.indexOf(Buffer.from("\r\n\r\n"), pos);
    if (headerEnd === -1) break;

    const headerText = body.subarray(pos, headerEnd).toString("utf8");
    const dataStart = headerEnd + 4;
    const nextBoundary = body.indexOf(boundaryBuf, dataStart);
    if (nextBoundary === -1) break;

    let dataEnd = nextBoundary;
    if (body[dataEnd - 2] === 13 && body[dataEnd - 1] === 10) {
      dataEnd -= 2;
    }
    const partData = body.subarray(dataStart, dataEnd);

    const nameMatch = headerText.match(/name="([^"]+)"/i);
    if (nameMatch) {
      const fieldName = nameMatch[1];
      const filenameMatch = headerText.match(/filename="([^"]*)"/i);
      if (filenameMatch) {
        const ctMatch = headerText.match(/content-type:\s*([^\r\n]+)/i);
        parsedFile = {
          data: partData,
          filename: filenameMatch[1] || "audio.wav",
          mimeType: inferAudioMime(filenameMatch[1], ctMatch?.[1]),
        };
      } else {
        fields[fieldName] = partData.toString("utf8");
      }
    }

    pos = nextBoundary;
  }

  return { fields, file: parsedFile };
}

async function synthesizeGeminiAudio(params: {
  text: string;
  gender?: string;
  preset?: string;
  style?: string;
}): Promise<Buffer> {
  const trimmedText = params.text.trim().slice(0, 1500);
  const voiceName = pickPrebuiltVoice(params.gender, params.preset);
  const cleanStyle =
    params.style && params.style.trim()
      ? params.style.trim()
      : "Clear, natural Khmer pronunciation, steady pace";

  const attempts: Array<{ model: string; delayMs: number }> = [
    { model: "gemini-3.8-flash-lite-tts", delayMs: 0 },
    { model: "gemini-3.8-flash-lite-tts", delayMs: 500 },
    { model: "gemini-3.8-flash-tts", delayMs: 300 },
    { model: "gemini-3.8-flash-tts", delayMs: 800 },
  ];

  let lastError: unknown = null;

  for (const attempt of attempts) {
    if (attempt.delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, attempt.delayMs));
    }
    try {
      const response = await ttsAi.models.generateContent({
        model: attempt.model,
        contents: [
          {
            role: "user",
            parts: [
              {
                text: trimmedText,
                speechMetadata: { style: cleanStyle },
              },
            ],
          },
        ],
        config: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName },
            },
          },
        },
      });

      const parts = response.candidates?.[0]?.content?.parts ?? [];
      const audioPart = parts.find((p) => p.inlineData?.data);
      const base64Audio = audioPart?.inlineData?.data;
      if (!base64Audio) {
        lastError = new Error("No audio payload returned from speech synthesizer.");
        continue;
      }

      const wavBuffer = Buffer.from(base64Audio, "base64");
      if (wavBuffer.length === 0) {
        lastError = new Error("Empty WAV buffer returned from speech synthesizer.");
        continue;
      }

      return wavBuffer;
    } catch (error) {
      lastError = error;
      const msg = error instanceof Error ? error.message : String(error);
      const isTransient =
        msg.includes("503") ||
        msg.includes("UNAVAILABLE") ||
        msg.includes("429") ||
        msg.includes("RESOURCE_EXHAUSTED") ||
        msg.includes("high demand");
      if (!isTransient) break;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Failed to synthesize Khmer audio preview.");
}

async function transcribeWithGemini(params: {
  audioBase64: string;
  mimeType: string;
  language?: string;
  outputFormat?: "text" | "srt";
}): Promise<{ text: string; model: string }> {
  const langLabel =
    params.language === "en"
      ? "English"
      : params.language === "auto"
      ? "Khmer (or English if spoken in English)"
      : "Khmer (ភាសាខ្មែរ, preserving exact Khmer script, spelling, and punctuation ។ ៕)";

  const prompt =
    params.outputFormat === "srt"
      ? `Transcribe this audio accurately in ${langLabel}. Output valid SRT subtitle blocks with accurate timestamps (HH:MM:SS,mmm --> HH:MM:SS,mmm). Return only the SRT content with no markdown fences.`
      : `Transcribe this audio verbatim in ${langLabel}. Preserve natural spacing and Khmer punctuation where appropriate. Return only the transcription text without commentary.`;

  const audioPart = {
    inlineData: {
      mimeType: inferAudioMime(undefined, params.mimeType),
      data: params.audioBase64,
    },
  };

  const models = ["gemini-3.5-transcribe", "gemini-4-hydrogen"];
  let lastError: unknown = null;

  for (const model of models) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: { parts: [audioPart, { text: prompt }] },
      });
      const out = (response.text ?? "").trim();
      if (out) {
        return { text: out, model };
      }
      lastError = new Error(`Empty transcription returned by ${model}.`);
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Audio transcription failed.");
}

async function convertAudioBuffer(
  inputBuffer: Buffer,
  targetFormat: "mp3" | "wav",
  inputExt = ".bin"
): Promise<Buffer> {
  const uid = crypto.randomUUID();
  const safeExt = inputExt.startsWith(".") ? inputExt : `.${inputExt}`;
  const inPath = path.join(os.tmpdir(), `apsara_in_${uid}${safeExt}`);
  const outPath = path.join(os.tmpdir(), `apsara_out_${uid}.${targetFormat}`);
  await fs.promises.writeFile(inPath, inputBuffer);

  try {
    const args =
      targetFormat === "mp3"
        ? ["-y", "-i", inPath, "-vn", "-c:a", "libmp3lame", "-b:a", "192k", "-ar", "48000", outPath]
        : ["-y", "-i", inPath, "-vn", "-c:a", "pcm_s16le", "-ar", "48000", outPath];
    await execFileAsync("ffmpeg", args, { timeout: 30000 });
    return await fs.promises.readFile(outPath);
  } finally {
    await Promise.all([
      fs.promises.unlink(inPath).catch(() => {}),
      fs.promises.unlink(outPath).catch(() => {}),
    ]);
  }
}

function formatUpstreamError(err: unknown, fallback: string): { status: number; message: string } {
  let message = fallback;
  let status = 502;
  if (err instanceof Error) {
    message = err.message;
    try {
      const parsed = JSON.parse(err.message);
      if (parsed?.error?.message) message = parsed.error.message;
      if (parsed?.error?.code === 503 || parsed?.error?.code === 429) status = 503;
    } catch {
      if (err.message.includes("503") || err.message.includes("UNAVAILABLE")) {
        status = 503;
      }
    }
  }
  return { status, message };
}

async function createApp() {
  const app = express();
  app.set("trust proxy", true);

  app.use((req, res, next) => {
    if (
      req.path.startsWith("/.well-known/") ||
      req.path.startsWith("/api/") ||
      req.path.startsWith("/v1/")
    ) {
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
      if (req.method === "OPTIONS") {
        res.status(204).end();
        return;
      }
    }
    next();
  });

  app.use(express.json({ limit: "50mb" }));

  const buildDiscoveryPayload = (req: express.Request) => {
    const origin = getRequestOrigin(req);
    const geminiReady = hasGeminiKey();
    return {
      service: "ApsaraVox Studio",
      protocolVersion: "1.0.0",
      mode: "web-bridge",
      baseUrl: origin,
      openaiBaseUrl: `${origin}/v1`,
      localDefaultUrl: "http://127.0.0.1:8765",
      mdnsServiceType: "_apsaravox._tcp.local.",
      capabilities: {
        tts: true,
        stt: true,
        liveVoiceTyping: true,
        speakerDiarization: true,
        khmerPolish: true,
        multilingualTranslate: true,
        voiceCloning: "local-voxcpm2",
        streaming: true,
      },
      endpoints: {
        discover: `${origin}/.well-known/apsaravox.json`,
        health: `${origin}/api/health`,
        voices: `${origin}/api/catalog`,
        ttsPreview: `${origin}/api/tts/listen`,
        audioConvert: `${origin}/api/audio/convert`,
        sttTranscribe: `${origin}/api/stt/transcribe`,
        voiceTypingClip: `${origin}/api/transcribe-audio`,
        polishKhmer: `${origin}/api/polish-khmer`,
        translateMultilingual: `${origin}/api/translate-multilingual`,
        analyzeSpeakers: `${origin}/api/analyze-speakers`,
        translateSpeakerSegments: `${origin}/api/translate-speaker-segments`,
        liveWsTranscribe: `${origin.replace(/^http/, "ws")}/ws/transcribe`,
        openaiSpeech: `${origin}/v1/audio/speech`,
        openaiTranscriptions: `${origin}/v1/audio/transcriptions`,
        openaiModels: `${origin}/v1/models`,
      },
      engines: {
        tts: [
          { id: "gemini-preview", name: "Gemini TTS Preview", available: geminiReady, local: false },
          { id: "voxcpm2", name: "VoxCPM2 23 Apsara Cloner (via Local Server)", available: false, local: true },
        ],
        stt: [
          { id: "gemini", name: "Gemini Audio Transcription (gemini-3.5-transcribe)", available: geminiReady, local: false },
          { id: "whisper", name: "Faster-Whisper (via Local Server / Offline)", available: false, local: true },
          { id: "mms", name: "Meta MMS-1B-All Khmer (via Local Server / Offline)", available: false, local: true },
        ],
      },
    };
  };

  app.get("/.well-known/apsaravox.json", (req, res) => {
    res.json(buildDiscoveryPayload(req));
  });

  app.get("/api/discover", (req, res) => {
    res.json(buildDiscoveryPayload(req));
  });

  app.get("/api/health", (_req, res) => {
    const ready = hasGeminiKey();
    res.json({
      ok: true,
      mode: "local-zero-api-key",
      ttsPreviewReady: ready,
      sttGeminiReady: ready,
    });
  });

  app.get("/api/catalog", (_req, res) => {
    try {
      const assetsDir = path.resolve(__dirname, "public", "assets", "aistudio");
      const voicesManifest = JSON.parse(
        fs.readFileSync(path.join(assetsDir, "voices-manifest_0c1e0dff.json"), "utf-8")
      );
      const voicePresets = JSON.parse(
        fs.readFileSync(path.join(assetsDir, "voice_presets_d9d76a60.json"), "utf-8")
      );
      const sampleStoryboard = JSON.parse(
        fs.readFileSync(path.join(assetsDir, "sample_storyboard_e156eaf0.json"), "utf-8")
      );

      res.json({
        voicesManifest,
        voicePresets,
        sampleStoryboard,
      });
    } catch (error) {
      res.status(500).json({
        error: error instanceof Error ? error.message : "Failed to load unified catalog.",
      });
    }
  });

  app.get("/v1/models", (_req, res) => {
    res.json({
      object: "list",
      data: [
        { id: "gemini-3.5-transcribe", object: "model", owned_by: "apsaravox-cloud" },
        { id: "gemini-3.8-flash-lite-tts", object: "model", owned_by: "apsaravox-cloud" },
        { id: "whisper-large-v3", object: "model", owned_by: "apsaravox-local-required" },
        { id: "mms-1b-all", object: "model", owned_by: "apsaravox-local-required" },
        { id: "voxcpm2", object: "model", owned_by: "apsaravox-local-required" },
      ],
    });
  });

  app.post("/api/tts/listen", async (req, res) => {
    if (!hasGeminiKey()) {
      res.status(503).json({
        error: "Server speech preview key is not available in this environment.",
      });
      return;
    }

    const { text, gender, preset, style, format } = req.body ?? {};
    if (typeof text !== "string" || !text.trim()) {
      res.status(400).json({ error: "Text is required for audio synthesis." });
      return;
    }

    try {
      const wavBuffer = await synthesizeGeminiAudio({
        text,
        gender: typeof gender === "string" ? gender : undefined,
        preset: typeof preset === "string" ? preset : undefined,
        style: typeof style === "string" ? style : undefined,
      });
      if (format === "mp3") {
        const mp3Buffer = await convertAudioBuffer(wavBuffer, "mp3", ".wav");
        res.setHeader("Content-Type", "audio/mpeg");
        res.setHeader("Cache-Control", "no-store");
        res.send(mp3Buffer);
        return;
      }
      res.setHeader("Content-Type", "audio/wav");
      res.setHeader("Cache-Control", "no-store");
      res.send(wavBuffer);
    } catch (error) {
      const { status, message } = formatUpstreamError(
        error,
        "Failed to synthesize Khmer audio preview."
      );
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/audio/convert", async (req, res) => {
    const { audioBase64, targetFormat, sourceExt } = req.body ?? {};
    if (typeof audioBase64 !== "string" || !audioBase64.trim()) {
      res.status(400).json({ error: "audioBase64 payload is required." });
      return;
    }
    if (targetFormat !== "mp3" && targetFormat !== "wav") {
      res.status(400).json({ error: "targetFormat must be 'mp3' or 'wav'." });
      return;
    }
    try {
      const inBuf = Buffer.from(audioBase64.trim(), "base64");
      if (inBuf.length === 0) {
        res.status(400).json({ error: "Decoded audio buffer is empty." });
        return;
      }
      const cleanExt =
        typeof sourceExt === "string" && /^[a-z0-9.]{2,6}$/i.test(sourceExt)
          ? sourceExt
          : ".bin";
      const outBuf = await convertAudioBuffer(inBuf, targetFormat, cleanExt);
      res.setHeader(
        "Content-Type",
        targetFormat === "mp3" ? "audio/mpeg" : "audio/wav"
      );
      res.setHeader("Cache-Control", "no-store");
      res.send(outBuf);
    } catch (error) {
      res.status(500).json({
        error:
          error instanceof Error
            ? error.message
            : "FFmpeg audio conversion failed.",
      });
    }
  });

  app.post("/v1/audio/speech", async (req, res) => {
    if (!hasGeminiKey()) {
      res.status(503).json({ error: "Speech preview key is not configured on this server." });
      return;
    }
    const { input, response_format } = req.body ?? {};
    if (typeof input !== "string" || !input.trim()) {
      res.status(400).json({ error: "'input' text is required." });
      return;
    }
    try {
      const wavBuffer = await synthesizeGeminiAudio({ text: input });
      if (response_format === "mp3") {
        const mp3Buffer = await convertAudioBuffer(wavBuffer, "mp3", ".wav");
        res.setHeader("Content-Type", "audio/mpeg");
        res.send(mp3Buffer);
        return;
      }
      res.setHeader("Content-Type", "audio/wav");
      res.send(wavBuffer);
    } catch (error) {
      const { status, message } = formatUpstreamError(error, "Speech generation failed.");
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/stt/transcribe", async (req, res) => {
    if (!hasGeminiKey()) {
      res.status(503).json({
        error: "Gemini transcription key is not configured on this server. Connect a local ApsaraVox server for offline Whisper/MMS.",
      });
      return;
    }

    const { audioBase64, mimeType, language, outputFormat } = req.body ?? {};
    if (typeof audioBase64 !== "string" || !audioBase64.trim()) {
      res.status(400).json({ error: "audioBase64 payload is required." });
      return;
    }

    const t0 = Date.now();
    try {
      const result = await transcribeWithGemini({
        audioBase64: audioBase64.trim(),
        mimeType: typeof mimeType === "string" ? mimeType : "audio/wav",
        language: typeof language === "string" ? language : "km",
        outputFormat: outputFormat === "srt" ? "srt" : "text",
      });
      res.json({
        text: result.text,
        engine: "gemini",
        model: result.model,
        language: language || "km",
        format: outputFormat === "srt" ? "srt" : "text",
        latencyMs: Date.now() - t0,
      });
    } catch (error) {
      const { status, message } = formatUpstreamError(
        error,
        "Failed to transcribe audio with Gemini."
      );
      res.status(status).json({ error: message });
    }
  });

  app.post(
    "/v1/audio/transcriptions",
    express.raw({ type: "multipart/form-data", limit: "25mb" }),
    async (req, res) => {
      if (!hasGeminiKey()) {
        res.status(503).json({
          error: "Cloud Gemini transcription key unavailable. Point OPENAI_BASE_URL to your local http://127.0.0.1:8765/v1 for offline Whisper/MMS.",
        });
        return;
      }

      try {
        const contentType = String(req.headers["content-type"] || "");
        let audioBase64 = "";
        let mimeType = "audio/wav";
        let language = "km";
        let responseFormat = "json";

        if (contentType.includes("multipart/form-data") && Buffer.isBuffer(req.body)) {
          const parsed = parseMultipartForm(req.body, contentType);
          if (!parsed.file || parsed.file.data.length === 0) {
            res.status(400).json({ error: "Multipart 'file' audio field is required." });
            return;
          }
          audioBase64 = parsed.file.data.toString("base64");
          mimeType = parsed.file.mimeType;
          language = parsed.fields.language || "km";
          responseFormat = parsed.fields.response_format || "json";
        } else if (req.body && typeof req.body === "object" && typeof req.body.audioBase64 === "string") {
          audioBase64 = req.body.audioBase64;
          mimeType = req.body.mimeType || "audio/wav";
          language = req.body.language || "km";
          responseFormat = req.body.response_format || "json";
        } else {
          res.status(400).json({ error: "Send multipart/form-data with 'file' or JSON with 'audioBase64'." });
          return;
        }

        const outFormat = responseFormat === "srt" ? "srt" : "text";
        const result = await transcribeWithGemini({
          audioBase64,
          mimeType,
          language,
          outputFormat: outFormat,
        });

        if (responseFormat === "text" || responseFormat === "srt") {
          res.setHeader("Content-Type", "text/plain; charset=utf-8");
          res.send(result.text);
          return;
        }
        res.json({
          text: result.text,
          engine: "gemini",
          model: result.model,
        });
      } catch (error) {
        const { status, message } = formatUpstreamError(error, "Transcription request failed.");
        res.status(status).json({ error: message });
      }
    }
  );

  // Pre-recorded audio clip / file transcription in Khmer (from Khmer Voice Typing)
  app.post("/api/transcribe-audio", async (req, res) => {
    try {
      const { audioBase64, mimeType, languageHint } = req.body ?? {};
      if (!audioBase64 || typeof audioBase64 !== "string") {
        return res
          .status(400)
          .json({ error: "សូមផ្ញើទិន្នន័យសំឡេងជាមុនសិន។" });
      }
      if (!hasGeminiKey()) {
        return res
          .status(503)
          .json({ error: "GEMINI_API_KEY មិនទាន់ត្រូវបានកំណត់នៅលើ Server ទេ។" });
      }

      const cleanBase64 = audioBase64
        .replace(/^data:[^;]+;base64,/, "")
        .replace(/\s+/g, "");
      const decodedBytes = Buffer.from(cleanBase64, "base64");
      if (!cleanBase64 || decodedBytes.length < 128) {
        return res.status(400).json({
          error:
            "ទិន្នន័យសំឡេងទទេ ឬខ្លីពេក។ សូមថតសំឡេងឱ្យបានយ៉ាងតិច ១ វិនាទី។",
        });
      }

      const rawMime =
        typeof mimeType === "string"
          ? mimeType.split(";")[0].trim().toLowerCase()
          : "";
      const mimeMap: Record<string, string> = {
        "audio/x-wav": "audio/wav",
        "audio/wave": "audio/wav",
        "audio/x-m4a": "audio/mp4",
        "audio/m4a": "audio/mp4",
        "audio/mpeg": "audio/mp3",
        "video/mp4": "video/mp4",
        "video/quicktime": "video/quicktime",
        "video/webm": "video/webm",
      };
      const normalizedMime =
        mimeMap[rawMime] ||
        (rawMime.startsWith("audio/") || rawMime.startsWith("video/")
          ? rawMime
          : "audio/wav");

      const isVideoInput = normalizedMime.startsWith("video/");
      const isTranslateToKhmer = languageHint === "translate-km";

      const promptText = isTranslateToKhmer
        ? "Listen carefully to all speech in this audio/video in ANY original language (English, Chinese, Thai, Vietnamese, Korean, Japanese, French, Spanish, Khmer, or mixed languages). 1) Detect the primary spoken language name. 2) Transcribe what is spoken accurately in its original language/script. 3) Translate the full spoken meaning naturally and faithfully into pure, standard Khmer Unicode script (អក្សរខ្មែរ U+1780–U+17FF) with natural Khmer punctuation (។, ?). CRITICAL STRICT RULE: In khmerTranslation, NEVER output Thai script or Thai words (U+0E00–U+0E7F) under any circumstances."
        : languageHint === "km-en"
        ? "Transcribe all spoken speech in this media accurately. The primary language is Khmer (អក្សរខ្មែរ), with occasional English terms. Write Khmer in standard Khmer Unicode script (U+1780–U+17FF) and English words in English. CRITICAL STRICT RULE: NEVER output Thai script or Thai words (អក្សរថៃ U+0E00–U+0E7F) and NEVER mix Thai with Khmer under any circumstances. Add natural Khmer punctuation (។, ?) where appropriate. Return only the transcribed text."
        : "Transcribe all spoken Khmer speech in this media accurately in standard Khmer Unicode script (អក្សរខ្មែរ U+1780–U+17FF). CRITICAL STRICT RULE: NEVER output Thai script or Thai words (អក្សរថៃ U+0E00–U+0E7F) and NEVER mix Thai with Khmer under any circumstances, even if words sound similar. Preserve any spoken proper nouns or English terms as spoken. Add natural Khmer punctuation (។, ?) where appropriate. Return only the transcribed text without any introduction or notes.";

      const contentsPayload = {
        parts: [
          {
            inlineData: {
              mimeType: normalizedMime,
              data: cleanBase64,
            },
          },
          { text: promptText },
        ],
      };

      if (isTranslateToKhmer) {
        const translateAudioSchema = {
          type: Type.OBJECT,
          properties: {
            detectedLanguage: { type: Type.STRING },
            originalTranscript: { type: Type.STRING },
            khmerTranslation: { type: Type.STRING },
          },
          required: ["detectedLanguage", "originalTranscript", "khmerTranslation"],
        };

        let trResponse;
        if (!shouldSkipHydrogen()) {
          try {
            trResponse = await withRetry(() =>
              ai.models.generateContent({
                model: "gemini-4-hydrogen",
                contents: contentsPayload,
                config: {
                  thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                  responseMimeType: "application/json",
                  responseSchema: translateAudioSchema,
                },
              })
            );
          } catch (err) {
            markHydrogenQuotaHit(err);
            if (!isTransientUnavailable(err) && !isQuotaExhausted(err)) throw err;
            trResponse = await withRetry(() =>
              ai.models.generateContent({
                model: "gemini-3.5-flash-lite",
                contents: contentsPayload,
                config: {
                  responseMimeType: "application/json",
                  responseSchema: translateAudioSchema,
                },
              })
            );
          }
        } else {
          trResponse = await withRetry(() =>
            ai.models.generateContent({
              model: "gemini-3.5-flash-lite",
              contents: contentsPayload,
              config: {
                responseMimeType: "application/json",
                responseSchema: translateAudioSchema,
              },
            })
          );
        }

        const parsedTr = JSON.parse((trResponse.text ?? "{}").trim() || "{}");
        const detectedLanguage = String(parsedTr.detectedLanguage ?? "").trim();
        const originalTranscript = String(parsedTr.originalTranscript ?? "").trim();
        let khmerTranslation = String(parsedTr.khmerTranslation ?? "").trim();
        if (THAI_SCRIPT_REGEX.test(khmerTranslation)) {
          khmerTranslation = await enforcePureKhmerNoThai(khmerTranslation);
        }
        return res.json({
          transcript: khmerTranslation || originalTranscript,
          originalTranscript,
          detectedLanguage,
        });
      }

      let response;
      if (isVideoInput) {
        if (!shouldSkipHydrogen()) {
          try {
            response = await withRetry(() =>
              ai.models.generateContent({
                model: "gemini-4-hydrogen",
                contents: contentsPayload,
              })
            );
          } catch (err) {
            markHydrogenQuotaHit(err);
            if (!isTransientUnavailable(err) && !isQuotaExhausted(err)) throw err;
            response = await withRetry(() =>
              ai.models.generateContent({
                model: "gemini-3.5-flash-lite",
                contents: contentsPayload,
              })
            );
          }
        } else {
          response = await withRetry(() =>
            ai.models.generateContent({
              model: "gemini-3.5-flash-lite",
              contents: contentsPayload,
            })
          );
        }
      } else {
        try {
          response = await withRetry(() =>
            liveAi.models.generateContent({
              model: "gemini-3.5-transcribe",
              contents: contentsPayload,
            })
          );
        } catch (primaryErr: unknown) {
          const msg =
            primaryErr instanceof Error
              ? primaryErr.message
              : String(primaryErr);
          const shouldFallback =
            isTransientUnavailable(primaryErr) ||
            isQuotaExhausted(primaryErr) ||
            msg.includes("404") ||
            msg.includes("NOT_FOUND") ||
            msg.includes("not found") ||
            msg.includes("INVALID_ARGUMENT") ||
            msg.includes("empty, corrupted, or malformed");

          if (!shouldFallback) {
            throw primaryErr;
          }

          if (!shouldSkipHydrogen()) {
            try {
              response = await withRetry(() =>
                ai.models.generateContent({
                  model: "gemini-4-hydrogen",
                  contents: contentsPayload,
                })
              );
            } catch (secondaryErr) {
              markHydrogenQuotaHit(secondaryErr);
              if (
                !isTransientUnavailable(secondaryErr) &&
                !isQuotaExhausted(secondaryErr)
              ) {
                throw secondaryErr;
              }
              response = await withRetry(() =>
                ai.models.generateContent({
                  model: "gemini-3.5-flash-lite",
                  contents: contentsPayload,
                })
              );
            }
          } else {
            response = await withRetry(() =>
              ai.models.generateContent({
                model: "gemini-3.5-flash-lite",
                contents: contentsPayload,
              })
            );
          }
        }
      }

      let transcript = (response.text ?? "").trim();
      if (THAI_SCRIPT_REGEX.test(transcript)) {
        transcript = await enforcePureKhmerNoThai(transcript);
      }
      return res.json({ transcript });
    } catch (error: unknown) {
      const errMsg =
        error instanceof Error ? error.message : "Transcription failed";
      if (
        errMsg.includes("INVALID_ARGUMENT") ||
        errMsg.includes("empty, corrupted, or malformed")
      ) {
        return res.status(400).json({
          error:
            "ឯកសារសំឡេងទទេ ឬខូចទ្រង់ទ្រាយ។ សូមសាកល្បងថតម្តងទៀត ឬប្រើឯកសារ .wav / .mp3 ត្រឹមត្រូវ។",
        });
      }
      if (isQuotaExhausted(error)) {
        return res.status(429).json({
          error:
            "កូតាប្រើប្រាស់ AI ឥតគិតថ្លៃប្រចាំថ្ងៃសម្រាប់មុខងារបម្លែងឯកសារសំឡេងត្រូវបានប្រើអស់ហើយ (ប៉ុន្តែ Google Voice Typing និង Google Docs នៅតែប្រើបានដោយឥតគិតថ្លៃធម្មតា)។",
        });
      }
      if (isTransientUnavailable(error)) {
        return res.status(503).json({
          error:
            "សេវាកម្មបម្លែងសំឡេងកំពុងមានអ្នកប្រើប្រាស់ច្រើនបណ្តោះអាសន្ន។ សូមរង់ចាំបន្តិច រួចសាកល្បងម្តងទៀត។",
        });
      }
      return res.status(500).json({ error: errMsg });
    }
  });

  // Polish Khmer punctuation, spacing, and speech-to-text phrasing
  app.post("/api/polish-khmer", async (req, res) => {
    try {
      const { text } = req.body ?? {};
      if (!text || typeof text !== "string" || !text.trim()) {
        return res
          .status(400)
          .json({ error: "មិនមានអត្ថបទសម្រាប់កែសម្រួលទេ។" });
      }
      if (!hasGeminiKey()) {
        return res
          .status(503)
          .json({ error: "GEMINI_API_KEY មិនទាន់ត្រូវបានកំណត់នៅលើ Server ទេ។" });
      }

      const polishInstruction =
        "You are a careful Khmer language editor for voice-dictated text. Clean up Khmer Unicode spelling mistakes caused by speech recognition, fix zero-width/word spacing naturally, and add proper Khmer punctuation (។, ?, !, ៗ, និងការបំបែកកថាខណ្ឌ) while keeping the speaker’s exact words, tone, and meaning intact. CRITICAL STRICT RULE: Strictly NEVER mix Thai script or Thai words (U+0E00–U+0E7F) into Khmer text. If any Thai characters appear in the input, convert them to proper Khmer Unicode words or remove them. Output only the polished Khmer text.";

      let response;
      if (!shouldSkipHydrogen()) {
        try {
          response = await withRetry(() =>
            ai.models.generateContent({
              model: "gemini-4-hydrogen",
              contents: text,
              config: {
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                systemInstruction: polishInstruction,
              },
            })
          );
        } catch (err) {
          markHydrogenQuotaHit(err);
          if (!isTransientUnavailable(err) && !isQuotaExhausted(err)) throw err;
          response = await withRetry(() =>
            ai.models.generateContent({
              model: "gemini-3.5-flash-lite",
              contents: text,
              config: {
                systemInstruction: polishInstruction,
              },
            })
          );
        }
      } else {
        response = await withRetry(() =>
          ai.models.generateContent({
            model: "gemini-3.5-flash-lite",
            contents: text,
            config: {
              systemInstruction: polishInstruction,
            },
          })
        );
      }

      let polished = (response.text ?? "").trim();
      if (THAI_SCRIPT_REGEX.test(polished)) {
        polished = stripThaiChars(polished);
      }
      return res.json({ polished: polished || stripThaiChars(text) });
    } catch (error: unknown) {
      if (isQuotaExhausted(error)) {
        return res.status(429).json({
          error:
            "កូតាប្រើប្រាស់ AI ឥតគិតថ្លៃប្រចាំថ្ងៃសម្រាប់មុខងារសម្រួលអក្ខរាវិរុទ្ធត្រូវបានប្រើអស់ហើយ។",
        });
      }
      if (isTransientUnavailable(error)) {
        return res.status(503).json({
          error:
            "សេវាកម្មបច្ចុប្បន្នកំពុងមានអ្នកប្រើប្រាស់ច្រើនបណ្តោះអាសន្ន។ សូមរង់ចាំបន្តិច រួចសាកល្បងម្តងទៀត។",
        });
      }
      const errMsg =
        error instanceof Error ? error.message : "Khmer text polish failed";
      return res.status(500).json({ error: errMsg });
    }
  });

  // Translate transcribed speech into multiple target languages at once
  app.post("/api/translate-multilingual", async (req, res) => {
    try {
      const { text, targetLanguages } = req.body ?? {};
      if (!text || typeof text !== "string" || !text.trim()) {
        return res
          .status(400)
          .json({ error: "មិនមានអត្ថបទសម្រាប់បកប្រែទេ។" });
      }
      if (!Array.isArray(targetLanguages) || targetLanguages.length === 0) {
        return res.status(400).json({
          error: "សូមជ្រើសរើសយ៉ាងហោចណាស់ ១ ភាសាសម្រាប់បកប្រែ។",
        });
      }
      if (!hasGeminiKey()) {
        return res
          .status(503)
          .json({ error: "GEMINI_API_KEY មិនទាន់ត្រូវបានកំណត់នៅលើ Server ទេ។" });
      }

      const sanitizedLangs = targetLanguages
        .filter((l): l is string => typeof l === "string" && l.trim().length > 0)
        .slice(0, 10);

      if (sanitizedLangs.length === 0) {
        return res.status(400).json({ error: "ភាសាគោលដៅមិនត្រឹមត្រូវ។" });
      }

      const langLabels: Record<string, string> = {
        km: "Khmer (អក្សរខ្មែរ)",
        en: "English",
        zh: "Chinese (Simplified)",
        th: "Thai",
        vi: "Vietnamese",
        fr: "French",
        ja: "Japanese",
        ko: "Korean",
        es: "Spanish",
      };

      const requestedList = sanitizedLangs
        .map((code) => `${code}: ${langLabels[code] || code}`)
        .join(", ");

      const promptBody = `Translate the following transcribed speech accurately into each requested target language: [${requestedList}].\n\nSource transcript:\n${text.trim()}`;

      const sysInst =
        "You are a professional multilingual translator specializing in Khmer and international languages. Translate the provided speech transcript naturally and faithfully into every requested target language code, preserving meaning, tone, numbers, and paragraph breaks. When target code 'km' (Khmer) is requested, output natural, well-punctuated standard Khmer Unicode script (អក្សរខ្មែរ U+1780–U+17FF); if the source text is already in Khmer, return clean, polished standard Khmer Unicode script faithfully. CRITICAL STRICT RULE: Keep every language 100% pure and separated—never mix Thai script (U+0E00–U+0E7F) into Khmer output, and never mix Khmer script (U+1780–U+17FF) into Thai output. Return one entry per requested language code in the exact requested order.";

      const schema = {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            code: { type: Type.STRING, description: "Language code requested" },
            languageName: {
              type: Type.STRING,
              description: "Native name of the language",
            },
            translatedText: {
              type: Type.STRING,
              description: "Accurate natural translation",
            },
          },
          required: ["code", "languageName", "translatedText"],
        },
      };

      let response;
      if (!shouldSkipHydrogen()) {
        try {
          response = await withRetry(() =>
            ai.models.generateContent({
              model: "gemini-4-hydrogen",
              contents: promptBody,
              config: {
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                systemInstruction: sysInst,
                responseMimeType: "application/json",
                responseSchema: schema,
              },
            })
          );
        } catch (err) {
          markHydrogenQuotaHit(err);
          if (!isTransientUnavailable(err) && !isQuotaExhausted(err)) throw err;
          response = await withRetry(() =>
            ai.models.generateContent({
              model: "gemini-3.5-flash-lite",
              contents: promptBody,
              config: {
                systemInstruction: sysInst,
                responseMimeType: "application/json",
                responseSchema: schema,
              },
            })
          );
        }
      } else {
        response = await withRetry(() =>
          ai.models.generateContent({
            model: "gemini-3.5-flash-lite",
            contents: promptBody,
            config: {
              systemInstruction: sysInst,
              responseMimeType: "application/json",
              responseSchema: schema,
            },
          })
        );
      }

      const rawJson = (response.text ?? "[]").trim();
      const parsed = JSON.parse(rawJson);
      const items = Array.isArray(parsed) ? parsed : [];

      const sanitizedItems = await Promise.all(
        items.map(
          async (item: {
            code?: string;
            languageName?: string;
            translatedText?: string;
          }) => {
            let txt = String(item.translatedText ?? "");
            if (item.code === "km") {
              if (THAI_SCRIPT_REGEX.test(txt)) {
                txt = await enforcePureKhmerNoThai(txt);
              }
              if (!txt.trim() && /[\u1780-\u17FF]/.test(text)) {
                txt = stripThaiChars(text.trim());
              }
            } else if (item.code === "th") {
              txt = txt
                .replace(/[\u1780-\u17FF]+/g, "")
                .replace(/[ \t]{2,}/g, " ")
                .trim();
            }
            return { ...item, translatedText: txt };
          }
        )
      );

      sanitizedItems.sort((a, b) => {
        const ia = sanitizedLangs.indexOf(String(a.code ?? ""));
        const ib = sanitizedLangs.indexOf(String(b.code ?? ""));
        return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
      });

      return res.json({ translations: sanitizedItems });
    } catch (error: unknown) {
      if (isQuotaExhausted(error)) {
        return res.status(429).json({
          error:
            "កូតាប្រើប្រាស់ AI ឥតគិតថ្លៃប្រចាំថ្ងៃសម្រាប់មុខងារបកប្រែច្រើនភាសាត្រូវបានប្រើអស់ហើយ។",
        });
      }
      if (isTransientUnavailable(error)) {
        return res.status(503).json({
          error:
            "សេវាកម្មបកប្រែកំពុងមានអ្នកប្រើប្រាស់ច្រើនបណ្តោះអាសន្ន។ សូមរង់ចាំបន្តិច រួចសាកល្បងម្តងទៀត។",
        });
      }
      const errMsg =
        error instanceof Error
          ? error.message
          : "Multilingual translation failed";
      return res.status(500).json({ error: errMsg });
    }
  });

  // Analyze speakers (Male / Female), split by phrase, with second-level timestamps
  app.post("/api/analyze-speakers", async (req, res) => {
    try {
      const {
        audioBase64,
        mimeType,
        languageHint,
        offsetSeconds,
        translateToKhmer,
      } = req.body ?? {};
      if (!audioBase64 || typeof audioBase64 !== "string") {
        return res
          .status(400)
          .json({ error: "សូមផ្ញើទិន្នន័យសំឡេងជាមុនសិន។" });
      }
      if (!hasGeminiKey()) {
        return res
          .status(503)
          .json({ error: "GEMINI_API_KEY មិនទាន់ត្រូវបានកំណត់នៅលើ Server ទេ។" });
      }

      const cleanBase64 = audioBase64
        .replace(/^data:[^;]+;base64,/, "")
        .replace(/\s+/g, "");
      const decodedBytes = Buffer.from(cleanBase64, "base64");
      if (!cleanBase64 || decodedBytes.length < 128) {
        return res.status(400).json({
          error:
            "ទិន្នន័យសំឡេងទទេ ឬខ្លីពេក។ សូមថត ឬជ្រើសរើសឯកសារសំឡេងត្រឹមត្រូវ។",
        });
      }

      const rawMime =
        typeof mimeType === "string"
          ? mimeType.split(";")[0].trim().toLowerCase()
          : "";
      const mimeMap: Record<string, string> = {
        "audio/x-wav": "audio/wav",
        "audio/wave": "audio/wav",
        "audio/x-m4a": "audio/mp4",
        "audio/m4a": "audio/mp4",
        "audio/mpeg": "audio/mp3",
        "video/mp4": "video/mp4",
        "video/quicktime": "video/quicktime",
        "video/webm": "video/webm",
      };
      const normalizedMime =
        mimeMap[rawMime] ||
        (rawMime.startsWith("audio/") || rawMime.startsWith("video/")
          ? rawMime
          : "audio/wav");

      const baseOffset = Number.isFinite(Number(offsetSeconds))
        ? Math.max(0, Number(offsetSeconds))
        : 0;

      const shouldTranslateToKhmer =
        Boolean(translateToKhmer) || languageHint === "translate-km";

      const langDesc = shouldTranslateToKhmer
        ? "The spoken audio may be in ANY original language (English, Chinese, Thai, Vietnamese, Korean, Japanese, French, Spanish, Khmer, or mixed). Transcribe `text` accurately in the ORIGINAL spoken language/script AND provide `khmerTranslation` translated naturally into pure standard Khmer Unicode script (អក្សរខ្មែរ U+1780–U+17FF)."
        : languageHint === "km-en"
        ? "The primary spoken language is Khmer (អក្សរខ្មែរ) with occasional English terms (keep English words in English)."
        : "The spoken language is Khmer (អក្សរខ្មែរ Unicode U+1780–U+17FF).";

      const sysInst = [
        "You are an expert audio diarization, voice analyst, and Khmer translator.",
        langDesc,
        "Analyze the audio/video carefully and split every spoken utterance into chronological phrases.",
        "For each phrase:",
        '1) Identify the distinct speaker consistently using speakerId (e.g. "S1", "S2", "S3"). Keep the same speakerId whenever the same voice speaks again.',
        '2) Classify the speaker vocal gender strictly as "male", "female", or "unknown".',
        '3) Provide a natural Khmer speakerLabel including gender and character number, e.g. "តួអង្គប្រុស ១", "តួអង្គស្រី ១", "តួអង្គប្រុស ២", or "តួអង្គ ១" if gender is truly unclear.',
        "4) Provide accurate timestamps in seconds from the start of THIS audio clip: startSec and endSec (numbers in seconds, e.g., 0.4, 4.8). Ensure startSec >= 0 and endSec >= startSec.",
        shouldTranslateToKhmer
          ? "5) Transcribe the exact spoken phrase in `text` using its original spoken language/script, and set `khmerTranslation` to the natural Khmer Unicode translation (with natural Khmer punctuation ។, ?). NEVER output Thai script (U+0E00–U+0E7F) inside `khmerTranslation` or `speakerLabel`."
          : "5) Transcribe the exact spoken phrase cleanly in standard Khmer Unicode script with natural Khmer punctuation (។, ?). CRITICAL STRICT RULE: NEVER output Thai script or Thai words (អក្សរថៃ U+0E00–U+0E7F) and NEVER mix Thai with Khmer under any circumstances.",
      ].join(" ");

      const segmentProperties: Record<string, { type: Type }> = {
        speakerId: { type: Type.STRING },
        speakerLabel: { type: Type.STRING },
        gender: { type: Type.STRING },
        startSec: { type: Type.NUMBER },
        endSec: { type: Type.NUMBER },
        text: { type: Type.STRING },
      };
      const segmentRequired = [
        "speakerId",
        "speakerLabel",
        "gender",
        "startSec",
        "endSec",
        "text",
      ];
      if (shouldTranslateToKhmer) {
        segmentProperties.khmerTranslation = { type: Type.STRING };
        segmentRequired.push("khmerTranslation");
      }

      const schema = {
        type: Type.OBJECT,
        properties: {
          segments: {
            type: Type.ARRAY,
            description:
              "Chronological list of spoken phrases with speaker gender and timestamps in seconds.",
            items: {
              type: Type.OBJECT,
              properties: segmentProperties,
              required: segmentRequired,
            },
          },
        },
        required: ["segments"],
      };

      const contentsPayload = {
        parts: [
          {
            inlineData: {
              mimeType: normalizedMime,
              data: cleanBase64,
            },
          },
          {
            text: shouldTranslateToKhmer
              ? "Analyze all speakers (Male/Female) in this media, split by spoken phrase, and return startSec, endSec, speakerLabel, gender, original spoken text, and pure Khmer translation (khmerTranslation) as JSON."
              : "Analyze all speakers (Male/Female) in this media, split by spoken phrase, and return startSec, endSec, speakerLabel, gender, and Khmer text as JSON.",
          },
        ],
      };

      let response;
      if (!shouldSkipHydrogen()) {
        try {
          response = await withRetry(() =>
            ai.models.generateContent({
              model: "gemini-4-hydrogen",
              contents: contentsPayload,
              config: {
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                systemInstruction: sysInst,
                responseMimeType: "application/json",
                responseSchema: schema,
              },
            })
          );
        } catch (err) {
          markHydrogenQuotaHit(err);
          if (!isTransientUnavailable(err) && !isQuotaExhausted(err)) throw err;
          response = await withRetry(() =>
            ai.models.generateContent({
              model: "gemini-3.5-flash-lite",
              contents: contentsPayload,
              config: {
                systemInstruction: sysInst,
                responseMimeType: "application/json",
                responseSchema: schema,
              },
            })
          );
        }
      } else {
        response = await withRetry(() =>
          ai.models.generateContent({
            model: "gemini-3.5-flash-lite",
            contents: contentsPayload,
            config: {
              systemInstruction: sysInst,
              responseMimeType: "application/json",
              responseSchema: schema,
            },
          })
        );
      }

      const rawJson = (response.text ?? "{}").trim();
      const parsed = JSON.parse(rawJson);
      const rawSegments = Array.isArray(parsed?.segments)
        ? parsed.segments
        : [];

      const cleanedSegments = await Promise.all(
        rawSegments.map(
          async (
            seg: {
              speakerId?: string;
              speakerLabel?: string;
              gender?: string;
              startSec?: number;
              endSec?: number;
              text?: string;
              khmerTranslation?: string;
            },
            index: number
          ) => {
            const rawGender = String(seg.gender ?? "").trim().toLowerCase();
            const gender: "male" | "female" | "unknown" =
              rawGender === "male" ||
              rawGender === "m" ||
              rawGender.includes("ប្រុស")
                ? "male"
                : rawGender === "female" ||
                  rawGender === "f" ||
                  rawGender.includes("ស្រី")
                ? "female"
                : "unknown";

            let txt = String(seg.text ?? "").trim();
            if (!shouldTranslateToKhmer) {
              if (THAI_SCRIPT_REGEX.test(txt)) {
                txt = await enforcePureKhmerNoThai(txt);
              }
              txt = stripThaiChars(txt);
            }

            let kmTr = String(seg.khmerTranslation ?? "").trim();
            if (shouldTranslateToKhmer && kmTr) {
              if (THAI_SCRIPT_REGEX.test(kmTr)) {
                kmTr = await enforcePureKhmerNoThai(kmTr);
              }
              kmTr = stripThaiChars(kmTr);
            }

            let label = stripThaiChars(String(seg.speakerLabel ?? "").trim());
            if (!label) {
              label =
                gender === "male"
                  ? "តួអង្គប្រុស"
                  : gender === "female"
                  ? "តួអង្គស្រី"
                  : "តួអង្គមិនច្បាស់";
            }

            const startVal = Number.isFinite(Number(seg.startSec))
              ? Math.max(0, Number(seg.startSec))
              : 0;
            const endVal = Number.isFinite(Number(seg.endSec))
              ? Math.max(startVal, Number(seg.endSec))
              : startVal;

            return {
              id: `seg-${Math.round(baseOffset)}-${index}-${Date.now()}`,
              speakerId:
                String(seg.speakerId ?? `S${index + 1}`).trim() ||
                `S${index + 1}`,
              speakerLabel: label,
              gender,
              startSec: Math.round((baseOffset + startVal) * 10) / 10,
              endSec: Math.round((baseOffset + endVal) * 10) / 10,
              text: txt,
              ...(kmTr ? { translations: { km: kmTr } } : {}),
            };
          }
        )
      );

      const validSegments = cleanedSegments.filter((s) => s.text.length > 0);
      return res.json({ segments: validSegments });
    } catch (error: unknown) {
      const errMsg =
        error instanceof Error ? error.message : "Speaker analysis failed";
      if (
        errMsg.includes("INVALID_ARGUMENT") ||
        errMsg.includes("empty, corrupted, or malformed")
      ) {
        return res.status(400).json({
          error:
            "ឯកសារសំឡេងទទេ ឬខូចទ្រង់ទ្រាយ។ សូមសាកល្បងថតម្តងទៀត ឬប្រើឯកសារ MP4 / WAV / MP3 ត្រឹមត្រូវ។",
        });
      }
      if (isQuotaExhausted(error)) {
        return res.status(429).json({
          error:
            "កូតាប្រើប្រាស់ AI ឥតគិតថ្លៃប្រចាំថ្ងៃសម្រាប់មុខងារវិភាគសំឡេងតួអង្គត្រូវបានប្រើអស់ហើយ។",
        });
      }
      if (isTransientUnavailable(error)) {
        return res.status(503).json({
          error:
            "សេវាកម្មវិភាគសំឡេងកំពុងមានអ្នកប្រើប្រាស់ច្រើនបណ្តោះអាសន្ន។ សូមរង់ចាំបន្តិច រួចសាកល្បងម្តងទៀត។",
        });
      }
      return res.status(500).json({ error: errMsg });
    }
  });

  // Batch-translate analyzed Male/Female speaker phrases into multiple languages
  app.post("/api/translate-speaker-segments", async (req, res) => {
    try {
      const { segments, targetLanguages } = req.body ?? {};
      if (!Array.isArray(segments) || segments.length === 0) {
        return res
          .status(400)
          .json({ error: "មិនមានឃ្លាសំឡេងតួអង្គសម្រាប់បកប្រែទេ។" });
      }
      if (!Array.isArray(targetLanguages) || targetLanguages.length === 0) {
        return res.status(400).json({
          error: "សូមជ្រើសរើសយ៉ាងហោចណាស់ ១ ភាសាសម្រាប់បកប្រែ។",
        });
      }
      if (!hasGeminiKey()) {
        return res
          .status(503)
          .json({ error: "GEMINI_API_KEY មិនទាន់ត្រូវបានកំណត់នៅលើ Server ទេ។" });
      }

      const sanitizedLangs = targetLanguages
        .filter((l): l is string => typeof l === "string" && l.trim().length > 0)
        .slice(0, 10);

      if (sanitizedLangs.length === 0) {
        return res.status(400).json({ error: "ភាសាគោលដៅមិនត្រឹមត្រូវ។" });
      }

      const sanitizedSegments = segments
        .filter(
          (
            s
          ): s is {
            id: string;
            speakerLabel?: string;
            gender?: string;
            text: string;
          } =>
            Boolean(
              s &&
                typeof s.id === "string" &&
                typeof s.text === "string" &&
                s.text.trim()
            )
        )
        .slice(0, 50);

      if (sanitizedSegments.length === 0) {
        return res
          .status(400)
          .json({ error: "មិនមានអត្ថបទឃ្លាសំឡេងត្រឹមត្រូវសម្រាប់បកប្រែទេ។" });
      }

      const langLabels: Record<string, string> = {
        km: "Khmer (អក្សរខ្មែរ)",
        en: "English",
        zh: "Chinese (Simplified)",
        th: "Thai",
        vi: "Vietnamese",
        fr: "French",
        ja: "Japanese",
        ko: "Korean",
        es: "Spanish",
      };

      const requestedList = sanitizedLangs
        .map((code) => `${code}: ${langLabels[code] || code}`)
        .join(", ");

      const dialogueJson = JSON.stringify(
        sanitizedSegments.map((s) => ({
          id: s.id,
          speaker: s.speakerLabel || "Speaker",
          gender: s.gender || "unknown",
          text: s.text.trim(),
        }))
      );

      const sysInst =
        "You are an expert dialogue translator specializing in Khmer and international languages. Translate each speaker phrase in the provided dialogue array into every requested target language code while preserving natural conversational flow, speaker gender nuance, and tone across adjacent lines. When target code 'km' (Khmer) is requested, output natural standard Khmer Unicode script (អក្សរខ្មែរ U+1780–U+17FF), preserving or refining Khmer lines cleanly if the source line is already in Khmer. CRITICAL STRICT RULE: Keep every language 100% pure—never mix Thai script (U+0E00–U+0E7F) into Khmer output, and never mix Khmer script (U+1780–U+17FF) into Thai output. Return one item per input segment id containing translations for every requested language code.";

      const promptBody = `Translate every dialogue segment below into these target languages: [${requestedList}].\n\nDialogue segments JSON:\n${dialogueJson}`;

      const schema = {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            id: { type: Type.STRING },
            translations: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  code: { type: Type.STRING },
                  translatedText: { type: Type.STRING },
                },
                required: ["code", "translatedText"],
              },
            },
          },
          required: ["id", "translations"],
        },
      };

      let response;
      if (!shouldSkipHydrogen()) {
        try {
          response = await withRetry(() =>
            ai.models.generateContent({
              model: "gemini-4-hydrogen",
              contents: promptBody,
              config: {
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                systemInstruction: sysInst,
                responseMimeType: "application/json",
                responseSchema: schema,
              },
            })
          );
        } catch (err) {
          markHydrogenQuotaHit(err);
          if (!isTransientUnavailable(err) && !isQuotaExhausted(err)) throw err;
          response = await withRetry(() =>
            ai.models.generateContent({
              model: "gemini-3.5-flash-lite",
              contents: promptBody,
              config: {
                systemInstruction: sysInst,
                responseMimeType: "application/json",
                responseSchema: schema,
              },
            })
          );
        }
      } else {
        response = await withRetry(() =>
          ai.models.generateContent({
            model: "gemini-3.5-flash-lite",
            contents: promptBody,
            config: {
              systemInstruction: sysInst,
              responseMimeType: "application/json",
              responseSchema: schema,
            },
          })
        );
      }

      const rawJson = (response.text ?? "[]").trim();
      const parsed = JSON.parse(rawJson);
      const list = Array.isArray(parsed) ? parsed : [];

      const bySegmentId: Record<string, Record<string, string>> = {};
      for (const entry of list) {
        const segId = typeof entry?.id === "string" ? entry.id : "";
        if (!segId) continue;
        const langMap: Record<string, string> = {};
        const trArr = Array.isArray(entry.translations)
          ? entry.translations
          : [];
        for (const t of trArr) {
          const code = typeof t?.code === "string" ? t.code.trim() : "";
          let txt = String(t?.translatedText ?? "").trim();
          if (!code || !txt) continue;
          if (code === "km" && THAI_SCRIPT_REGEX.test(txt)) {
            txt = await enforcePureKhmerNoThai(txt);
          } else if (code === "th") {
            txt = txt
              .replace(/[\u1780-\u17FF]+/g, "")
              .replace(/[ \t]{2,}/g, " ")
              .trim();
          }
          langMap[code] = txt;
        }
        bySegmentId[segId] = langMap;
      }

      return res.json({ translationsBySegment: bySegmentId });
    } catch (error: unknown) {
      if (isQuotaExhausted(error)) {
        return res.status(429).json({
          error:
            "កូតាប្រើប្រាស់ AI ឥតគិតថ្លៃប្រចាំថ្ងៃសម្រាប់មុខងារបកប្រែឃ្លាតួអង្គត្រូវបានប្រើអស់ហើយ។",
        });
      }
      if (isTransientUnavailable(error)) {
        return res.status(503).json({
          error:
            "សេវាកម្មបកប្រែកំពុងមានអ្នកប្រើប្រាស់ច្រើនបណ្តោះអាសន្ន។ សូមរង់ចាំបន្តិច រួចសាកល្បងម្តងទៀត។",
        });
      }
      const errMsg =
        error instanceof Error
          ? error.message
          : "Speaker translation failed";
      return res.status(500).json({ error: errMsg });
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("/{*path}", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (request, socket, head) => {
    const reqUrl = new URL(
      request.url ?? "/",
      `http://${request.headers.host ?? "localhost"}`
    );
    if (reqUrl.pathname === "/ws/transcribe") {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit("connection", ws, request);
      });
    }
  });

  wss.on("connection", async (clientWs: WebSocket, req) => {
    if (!hasGeminiKey()) {
      clientWs.send(
        JSON.stringify({
          type: "error",
          message: "GEMINI_API_KEY មិនទាន់ត្រូវបានកំណត់នៅលើ Server ទេ។",
        })
      );
      clientWs.close();
      return;
    }

    const reqUrl = new URL(
      req.url ?? "/",
      `http://${req.headers.host ?? "localhost"}`
    );
    const langParam = reqUrl.searchParams.get("lang") ?? "km";

    let session: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
    let closed = false;

    const connectLiveSession = async (languageCodes: string[]) => {
      return liveAi.live.connect({
        model: "gemini-3.5-transcribe-live",
        config: {
          responseModalities: [Modality.TEXT],
          inputAudioTranscription: {
            languageCodes,
          },
        },
        callbacks: {
          onopen: () => {
            if (!closed && clientWs.readyState === WebSocket.OPEN) {
              clientWs.send(JSON.stringify({ type: "ready" }));
            }
          },
          onmessage: (message: LiveServerMessage) => {
            if (closed || clientWs.readyState !== WebSocket.OPEN) return;
            const content = message.serverContent;
            if (content?.interimInputTranscription?.text) {
              const rawInterim = content.interimInputTranscription.text;
              const safeInterim =
                langParam === "translate-km"
                  ? rawInterim.trim()
                  : stripThaiChars(rawInterim);
              if (safeInterim) {
                clientWs.send(
                  JSON.stringify({
                    type: "interim",
                    text: safeInterim,
                  })
                );
              }
            }
            if (content?.inputTranscription?.text) {
              const rawFinal = content.inputTranscription.text;
              if (langParam === "translate-km") {
                void withRetry(() =>
                  ai.models.generateContent({
                    model: "gemini-3.5-flash-lite",
                    contents: rawFinal,
                    config: {
                      systemInstruction:
                        "Translate the spoken phrase accurately and naturally into pure standard Khmer Unicode script (អក្សរខ្មែរ U+1780–U+17FF) with natural Khmer punctuation. If the input is already Khmer, clean it up cleanly. NEVER output Thai script (U+0E00–U+0E7F). Return only the Khmer translation.",
                    },
                  })
                )
                  .then(async (trRes) => {
                    let kmOut = (trRes.text ?? "").trim();
                    if (THAI_SCRIPT_REGEX.test(kmOut)) {
                      kmOut = await enforcePureKhmerNoThai(kmOut);
                    }
                    kmOut = stripThaiChars(kmOut) || rawFinal;
                    if (!closed && clientWs.readyState === WebSocket.OPEN && kmOut) {
                      clientWs.send(
                        JSON.stringify({
                          type: "final",
                          text: kmOut,
                        })
                      );
                    }
                  })
                  .catch(() => {
                    if (!closed && clientWs.readyState === WebSocket.OPEN) {
                      clientWs.send(
                        JSON.stringify({
                          type: "final",
                          text: rawFinal,
                        })
                      );
                    }
                  });
              } else if (THAI_SCRIPT_REGEX.test(rawFinal)) {
                void enforcePureKhmerNoThai(rawFinal).then((cleanFinal) => {
                  if (
                    !closed &&
                    clientWs.readyState === WebSocket.OPEN &&
                    cleanFinal
                  ) {
                    clientWs.send(
                      JSON.stringify({
                        type: "final",
                        text: cleanFinal,
                      })
                    );
                  }
                });
              } else {
                clientWs.send(
                  JSON.stringify({
                    type: "final",
                    text: rawFinal,
                  })
                );
              }
            }
          },
          onerror: () => {
            if (!closed && clientWs.readyState === WebSocket.OPEN) {
              clientWs.send(
                JSON.stringify({
                  type: "error",
                  message:
                    "ការតភ្ជាប់ Gemini Live មានបញ្ហា។ សូមព្យាយាមម្តងទៀត។",
                })
              );
            }
          },
          onclose: () => {
            if (!closed && clientWs.readyState === WebSocket.OPEN) {
              clientWs.send(JSON.stringify({ type: "closed" }));
            }
          },
        },
      });
    };

    try {
      try {
        session = await connectLiveSession(
          langParam === "km"
            ? ["km"]
            : langParam === "translate-km"
            ? []
            : ["km", "en"]
        );
      } catch {
        session = await connectLiveSession([]);
      }
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : "Unable to start live transcription";
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify({ type: "error", message: msg }));
        clientWs.close();
      }
      return;
    }

    clientWs.on("message", (raw) => {
      if (closed || !session) return;
      try {
        const parsed = JSON.parse(raw.toString());
        if (parsed.audio && typeof parsed.audio === "string") {
          session.sendRealtimeInput({
            audio: {
              data: parsed.audio,
              mimeType: "audio/pcm;rate=16000",
            },
          });
        }
      } catch {
        // ignore malformed audio frame
      }
    });

    clientWs.on("close", () => {
      closed = true;
      try {
        session?.close();
      } catch {
        // ignore close errors
      }
    });
  });

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`ApsaraVox Studio running on http://0.0.0.0:${PORT}`);
  });
}

createApp();
