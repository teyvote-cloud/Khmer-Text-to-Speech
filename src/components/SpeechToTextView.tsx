import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Copy,
  Loader2,
  Mic,
  RefreshCw,
  Square,
  Upload,
  Wand2,
} from "lucide-react";
import type { ApsaraVoice } from "../data/unifiedCatalog";
import {
  transcribeKhmerAudio,
  type DiscoveryState,
  type SttEngine,
} from "../utils/ttsClient";
import { KhmerAudioPlayer } from "./KhmerAudioPlayer";

interface SpeechToTextViewProps {
  voices: ApsaraVoice[];
  discovery: DiscoveryState;
  customLocalUrl: string;
  onChangeCustomLocalUrl: (val: string) => void;
  onRefreshDiscovery: () => Promise<void>;
  discovering: boolean;
  onSendTextToTts?: (text: string) => void;
  onSendTextToVoiceTyping?: (text: string) => void;
}

export const SpeechToTextView: React.FC<SpeechToTextViewProps> = ({
  voices,
  discovery,
  customLocalUrl,
  onChangeCustomLocalUrl,
  onRefreshDiscovery,
  discovering,
  onSendTextToTts,
  onSendTextToVoiceTyping,
}) => {
  const [engine, setEngine] = useState<SttEngine>("auto");
  const [language, setLanguage] = useState<"km" | "en" | "auto">("km");
  const [outputFormat, setOutputFormat] = useState<"text" | "srt">("text");

  const [audioBlob, setAudioBlob] = useState<Blob | null>(null);
  const [audioName, setAudioName] = useState<string>("");
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [sampleVoiceName, setSampleVoiceName] = useState<string>("Maly");

  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [resultText, setResultText] = useState("");
  const [resultMeta, setResultMeta] = useState<{
    engine: string;
    model: string;
    latencyMs: number;
    via: string;
  } | null>(null);

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    return () => {
      if (audioUrl && audioUrl.startsWith("blob:")) {
        URL.revokeObjectURL(audioUrl);
      }
    };
  }, [audioUrl]);

  const setSelectedAudio = useCallback((blob: Blob, label: string) => {
    setError(null);
    setAudioBlob(blob);
    setAudioName(label);
    setAudioUrl((prev) => {
      if (prev && prev.startsWith("blob:")) URL.revokeObjectURL(prev);
      return URL.createObjectURL(blob);
    });
  }, []);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size === 0) {
      setError("The uploaded audio file is empty.");
      e.target.value = "";
      return;
    }
    setSelectedAudio(file, file.name);
    e.target.value = "";
  };

  const handleLoadApsaraSample = async () => {
    const v = voices.find((item) => item.name === sampleVoiceName) ?? voices[0];
    if (!v?.sampleUrl) return;
    setError(null);
    try {
      const res = await fetch(v.sampleUrl);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      setSelectedAudio(blob, `${v.filePath} (Apsara Sample)`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load Apsara audio sample."
      );
    }
  };

  const handleToggleRecord = async () => {
    if (recording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setRecording(false);
      return;
    }

    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      recordedChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordedChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(recordedChunksRef.current, {
          type: recorder.mimeType || "audio/webm",
        });
        setSelectedAudio(blob, `mic_recording_${Date.now()}.webm`);
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch (err) {
      setError(
        err instanceof Error
          ? `Microphone error: ${err.message}`
          : "Microphone access was denied."
      );
    }
  };

  const handleTranscribe = async () => {
    if (!audioBlob) return;
    setTranscribing(true);
    setError(null);
    try {
      const res = await transcribeKhmerAudio({
        audioBlob,
        mimeType: audioBlob.type || "audio/wav",
        engine,
        language,
        outputFormat,
        localServer: discovery.localServer,
      });
      setResultText(res.text);
      setResultMeta({
        engine: res.engine,
        model: res.model,
        latencyMs: res.latencyMs,
        via: res.via,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Transcription failed.");
    } finally {
      setTranscribing(false);
    }
  };

  const copyBlock = async (id: string, value: string) => {
    await navigator.clipboard.writeText(value);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1600);
  };

  const activeOpenAiBase =
    discovery.localServer?.openaiBaseUrl || `${window.location.origin}/v1`;

  const discoverManifestUrl =
    discovery.localServer?.endpoints?.discover ||
    `${window.location.origin}/.well-known/apsaravox.json`;

  const engineStatus = useMemo(() => {
    const localStt = discovery.localServer?.engines?.stt ?? [];
    const webStt = discovery.webServer?.engines?.stt ?? [];
    const findAvail = (id: string) =>
      localStt.find((e) => e.id === id)?.available ||
      webStt.find((e) => e.id === id)?.available ||
      false;

    return {
      whisper: findAvail("whisper"),
      mms: findAvail("mms"),
      gemini: findAvail("gemini"),
    };
  }, [discovery]);

  const pythonConnectSnippet = `from sdk.apsaravox_client import connect_apsaravox

# Auto-discovers LAN mDNS, localhost:8765, or Web URL
client = connect_apsaravox(fallback_url="${window.location.origin}")
stt = client.stt("sample.wav", engine="auto", language="km")
print(stt["text"], stt["engine"])`;

  const jsConnectSnippet = `import { connectApsaraVox } from "./sdk/apsaravox_client.mjs";

const client = await connectApsaraVox({ fallbackUrl: "${window.location.origin}" });
const wav = await client.tts({ text: "សួស្តីកម្ពុជា!", voice: "Maly" });`;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*,.wav,.mp3,.m4a,.webm,.ogg"
        onChange={handleFileUpload}
        className="hidden"
      />

      {/* Left Column: 3-Engine Khmer STT Workbench */}
      <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
        <div className="p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                បម្លែងសំឡេង ទៅ អត្ថបទ (Whisper · Meta MMS · Gemini)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                ភ្ជាប់ម៉ាស៊ីនបកសំឡេងទាំង ៣ ជាមួយ Auto-Failover និងប្រព័ន្ធស្វែងរក Server ស្វ័យប្រវត្តិ
              </p>
            </div>
          </div>

          {/* Audio Source Pickers */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center justify-center gap-2 px-3.5 py-2.5 text-xs font-medium bg-slate-100 text-slate-800 rounded-lg hover:bg-slate-200 transition-colors"
            >
              <Upload className="w-4 h-4" />
              ផ្ទុកឯកសារសំឡេង
            </button>

            <button
              type="button"
              onClick={handleToggleRecord}
              className={`flex items-center justify-center gap-2 px-3.5 py-2.5 text-xs font-medium rounded-lg transition-colors ${
                recording
                  ? "bg-red-600 text-white hover:bg-red-700"
                  : "bg-slate-900 text-white hover:bg-slate-800"
              }`}
            >
              {recording ? <Square className="w-3.5 h-3.5" /> : <Mic className="w-4 h-4" />}
              {recording ? "ឈប់ថតសំឡេង" : "ថតសំឡេងផ្ទាល់"}
            </button>

            <div className="flex items-center gap-1.5">
              <select
                value={sampleVoiceName}
                onChange={(e) => setSampleVoiceName(e.target.value)}
                className="flex-1 min-w-0 px-2.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
              >
                {voices.map((v) => (
                  <option key={v.id} value={v.name}>
                    {v.name} ({v.language})
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleLoadApsaraSample}
                className="px-3 py-2 text-xs font-medium bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 whitespace-nowrap shrink-0"
              >
                សាកល្បង
              </button>
            </div>
          </div>

          {audioUrl && (
            <KhmerAudioPlayer
              src={audioUrl}
              title={audioName}
              subtitle={audioBlob ? `${(audioBlob.size / 1024).toFixed(1)} KB` : undefined}
              downloadName={audioName.replace(/\s*\(.*\)$/, "") || "audio_clip.wav"}
              onError={(msg) => setError(msg)}
            />
          )}

          {/* Engine, Language, Format Controls */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                STT Engine
              </label>
              <select
                value={engine}
                onChange={(e) => setEngine(e.target.value as SttEngine)}
                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
              >
                <option value="auto">Auto Failover (ទាំង ៣)</option>
                <option value="gemini">Gemini 3.5 Transcribe (Cloud)</option>
                <option value="whisper">Faster-Whisper (Offline MIT)</option>
                <option value="mms">Meta MMS-1B Khmer (Offline)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                ភាសា (Language)
              </label>
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value as "km" | "en" | "auto")}
                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
              >
                <option value="km">ភាសាខ្មែរ (km)</option>
                <option value="en">English (en)</option>
                <option value="auto">Auto Detect</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                ទម្រង់លទ្ធផល (Format)
              </label>
              <select
                value={outputFormat}
                onChange={(e) => setOutputFormat(e.target.value as "text" | "srt")}
                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
              >
                <option value="text">Plain Text (អត្ថបទ)</option>
                <option value="srt">SRT Subtitles (.srt)</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-slate-500">
              Engine ដែលប្រើ៖{" "}
              <span className="font-mono text-slate-700">
                {discovery.localServer
                  ? `Local (${discovery.localServer.baseUrl}) + Cloud Fallback`
                  : "Web Cloud (Gemini)"}
              </span>
            </span>

            <button
              type="button"
              disabled={!audioBlob || transcribing}
              onClick={handleTranscribe}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              {transcribing ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Wand2 className="w-4 h-4" />
              )}
              {transcribing ? "កំពុងបំលែងសំឡេង..." : "បំលែងសំឡេងទៅអត្ថបទ"}
            </button>
          </div>

          {error && (
            <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5">
              {error}
            </div>
          )}
        </div>

        {/* Transcription Output */}
        <div className="p-6 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold text-slate-700">
              លទ្ធផលអត្ថបទ
              {resultMeta && (
                <span className="ml-2 font-mono font-normal text-slate-500 tabular-nums">
                  ({resultMeta.engine} · {resultMeta.model} · {resultMeta.latencyMs} ms)
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {resultText && onSendTextToVoiceTyping && (
                <button
                  type="button"
                  onClick={() => onSendTextToVoiceTyping(resultText)}
                  className="px-2.5 py-1 text-xs font-medium bg-blue-50 text-blue-800 border border-blue-200 rounded-md hover:bg-blue-100 whitespace-nowrap"
                >
                  បញ្ជូនទៅ Voice Typing &amp; បកប្រែ
                </button>
              )}
              {resultText && onSendTextToTts && (
                <button
                  type="button"
                  onClick={() => onSendTextToTts(resultText)}
                  className="px-2.5 py-1 text-xs font-medium bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-md hover:bg-emerald-100 whitespace-nowrap"
                >
                  យកទៅកែសម្រួល / TTS
                </button>
              )}
              <button
                type="button"
                disabled={!resultText}
                onClick={() => copyBlock("stt_out", resultText)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-slate-100 text-slate-700 rounded-md hover:bg-slate-200 disabled:opacity-40 whitespace-nowrap"
              >
                {copiedId === "stt_out" ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedId === "stt_out" ? "Copied" : "Copy"}
              </button>
            </div>
          </div>

          <textarea
            rows={7}
            value={resultText}
            onChange={(e) => setResultText(e.target.value)}
            placeholder="អត្ថបទដែលបំលែងចេញពីសំឡេងនឹងបង្ហាញនៅទីនេះ..."
            className="w-full px-4 py-3 text-sm leading-relaxed bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            style={{ fontFamily: "var(--font-khmer)" }}
          />
        </div>
      </div>

      {/* Right Column: Auto-Discovery & External App Integration */}
      <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
        <div className="p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Auto-Discovery សម្រាប់កម្មវិធីផ្សេងៗ
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                បើក Endpoint ស្តង់ដារ (.well-known, OpenAI /v1, LAN mDNS) ដើម្បីឱ្យកម្មវិធីខាងក្រៅស្គាល់ស្វ័យប្រវត្តិ
              </p>
            </div>
            <button
              type="button"
              disabled={discovering}
              onClick={onRefreshDiscovery}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-200 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${discovering ? "animate-spin" : ""}`} />
              Scan
            </button>
          </div>

          <div className="flex items-center gap-2">
            <input
              type="text"
              value={customLocalUrl}
              onChange={(e) => onChangeCustomLocalUrl(e.target.value)}
              placeholder="http://127.0.0.1:8765"
              className="flex-1 min-w-0 px-3 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg"
            />
            <button
              type="button"
              onClick={onRefreshDiscovery}
              className="px-3 py-1.5 text-xs font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 whitespace-nowrap"
            >
              Connect
            </button>
          </div>

          <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 text-xs">
            <div className="px-3 py-2 flex items-center justify-between">
              <span className="text-slate-600">Local Server (VoxCPM2 + mDNS)</span>
              <span className={`font-mono font-medium ${discovery.localServer ? "text-emerald-700" : "text-slate-400"}`}>
                {discovery.localServer ? discovery.localServer.baseUrl : "Not running locally"}
              </span>
            </div>
            <div className="px-3 py-2 flex items-center justify-between">
              <span className="text-slate-600">Faster-Whisper (Offline MIT)</span>
              <span className={`font-mono ${engineStatus.whisper ? "text-emerald-700" : "text-slate-400"}`}>
                {engineStatus.whisper ? "Ready" : "Local server needed"}
              </span>
            </div>
            <div className="px-3 py-2 flex items-center justify-between">
              <span className="text-slate-600">Meta MMS-1B Khmer (Offline)</span>
              <span className={`font-mono ${engineStatus.mms ? "text-emerald-700" : "text-slate-400"}`}>
                {engineStatus.mms ? "Ready" : "Local server needed"}
              </span>
            </div>
            <div className="px-3 py-2 flex items-center justify-between">
              <span className="text-slate-600">Gemini Audio Transcription</span>
              <span className={`font-mono ${engineStatus.gemini ? "text-emerald-700" : "text-slate-400"}`}>
                {engineStatus.gemini ? "Ready (Cloud)" : "Unavailable"}
              </span>
            </div>
          </div>
        </div>

        <div className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-900">
              1. OpenAI-Compatible Drop-in (Open WebUI, n8n, LangChain)
            </span>
            <button
              type="button"
              onClick={() => copyBlock("openai_url", activeOpenAiBase)}
              className="text-xs font-medium text-blue-700 hover:text-blue-900"
            >
              {copiedId === "openai_url" ? "Copied" : "Copy URL"}
            </button>
          </div>
          <div className="p-2.5 bg-slate-950 text-slate-100 rounded-lg text-[11px] font-mono break-all">
            OPENAI_BASE_URL={activeOpenAiBase}
          </div>

          <div className="flex items-center justify-between pt-1">
            <span className="text-xs font-semibold text-slate-900">
              2. Auto-Discovery Manifest URL (.well-known)
            </span>
            <button
              type="button"
              onClick={() => copyBlock("disc_url", discoverManifestUrl)}
              className="text-xs font-medium text-blue-700 hover:text-blue-900"
            >
              {copiedId === "disc_url" ? "Copied" : "Copy URL"}
            </button>
          </div>
          <div className="p-2.5 bg-slate-950 text-slate-100 rounded-lg text-[11px] font-mono break-all">
            {discoverManifestUrl}
          </div>
        </div>

        <div className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-slate-900">
              3. Python Auto-Connect SDK (mDNS + localhost + Fallback)
            </span>
            <button
              type="button"
              onClick={() => copyBlock("py_sdk", pythonConnectSnippet)}
              className="text-xs font-medium text-blue-700 hover:text-blue-900"
            >
              {copiedId === "py_sdk" ? "Copied" : "Copy"}
            </button>
          </div>
          <pre className="p-3 bg-slate-950 text-slate-100 rounded-lg text-[11px] font-mono overflow-x-auto leading-relaxed">
            {pythonConnectSnippet}
          </pre>

          <div className="flex items-center justify-between pt-1">
            <span className="text-xs font-semibold text-slate-900">
              4. JavaScript / Node.js Auto-Connect SDK
            </span>
            <button
              type="button"
              onClick={() => copyBlock("js_sdk", jsConnectSnippet)}
              className="text-xs font-medium text-blue-700 hover:text-blue-900"
            >
              {copiedId === "js_sdk" ? "Copied" : "Copy"}
            </button>
          </div>
          <pre className="p-3 bg-slate-950 text-slate-100 rounded-lg text-[11px] font-mono overflow-x-auto leading-relaxed">
            {jsConnectSnippet}
          </pre>
        </div>
      </div>
    </div>
  );
};
