import React, { useMemo, useRef, useState } from "react";
import {
  Check,
  Copy,
  FileAudio,
  FolderOpen,
  Loader2,
  Play,
  Plus,
  Search,
  Square,
  Upload,
  Volume2,
} from "lucide-react";
import {
  VOICE_PRESETS,
  type ApsaraVoice,
  type PresetKey,
} from "../data/unifiedCatalog";
import { normalizeKhmerText } from "../utils/khmerUtils";
import { synthesizeKhmerPreview } from "../utils/ttsClient";
import { KhmerAudioPlayer } from "./KhmerAudioPlayer";

interface VoiceBridgeViewProps {
  voices: ApsaraVoice[];
  selectedVoiceId: string;
  onSelectVoice: (id: string) => void;
  localSamples: Record<string, string>;
  onAttachLocalSamples: (updates: Record<string, string>) => void;
  onAddSceneFromVoice: (voice: ApsaraVoice, preset: PresetKey, text: string) => void;
  localServerUrl?: string;
}

export const VoiceBridgeView: React.FC<VoiceBridgeViewProps> = ({
  voices,
  selectedVoiceId,
  onSelectVoice,
  localSamples,
  onAttachLocalSamples,
  onAddSceneFromVoice,
  localServerUrl,
}) => {
  const [search, setSearch] = useState("");
  const [langFilter, setLangFilter] = useState<"all" | "Khmer" | "English">("all");
  const [genderFilter, setGenderFilter] = useState<"all" | "female" | "male">("all");
  const [activePreset, setActivePreset] = useState<PresetKey>("storyteller");
  const [cloneMode, setCloneMode] = useState<
    "continuation" | "zeroshot" | "style_only" | "gguf"
  >("continuation");
  const [modelId, setModelId] = useState<"ravuthz/VoxCPM2-khmer" | "openbmb/VoxCPM2">(
    "ravuthz/VoxCPM2-khmer"
  );
  const [device, setDevice] = useState<"auto" | "cuda" | "cpu">("auto");
  const [testText, setTestText] = useState(
    "សួស្តីអ្នកទាំងអស់គ្នា! នេះគឺជាការបញ្ចូលគ្នារវាងសំឡេងគំរូ Apsara ទាំងម្ភៃបីសំឡេង និង VoxCPM2 លើកុំព្យូទ័រផ្ទាល់ ដោយមិនប្រើ API Key។"
  );
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [copiedRef, setCopiedRef] = useState(false);
  const [audioNotice, setAudioNotice] = useState<string | null>(null);
  const [playingVoiceId, setPlayingVoiceId] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewAudioUrl, setPreviewAudioUrl] = useState<string | null>(null);
  const [previewTitle, setPreviewTitle] = useState("");
  const [previewDownloadName, setPreviewDownloadName] = useState("preview.wav");

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const singleFileRef = useRef<HTMLInputElement | null>(null);
  const batchFilesRef = useRef<HTMLInputElement | null>(null);

  const getSampleUrl = (voice: ApsaraVoice) =>
    localSamples[voice.name] || voice.sampleUrl;

  const filteredVoices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return voices.filter((v) => {
      if (langFilter !== "all" && v.language !== langFilter) return false;
      if (genderFilter !== "all" && v.gender !== genderFilter) return false;
      if (!q) return true;
      return (
        v.name.toLowerCase().includes(q) ||
        v.id.includes(q) ||
        v.refText.toLowerCase().includes(q)
      );
    });
  }, [voices, search, langFilter, genderFilter]);

  const activeVoice = useMemo(
    () => voices.find((v) => v.id === selectedVoiceId) ?? voices[0],
    [voices, selectedVoiceId]
  );

  const readySamplesCount = useMemo(
    () => voices.filter((v) => Boolean(localSamples[v.name] || v.sampleUrl)).length,
    [voices, localSamples]
  );

  const handleVoicePick = (voice: ApsaraVoice) => {
    onSelectVoice(voice.id);
    setActivePreset(voice.recommendedPreset);
    setAudioNotice(null);
  };

  const presetObj = VOICE_PRESETS[activePreset];

  const cliCommand = useMemo(() => {
    if (!activeVoice) return "";
    const safeText = testText.replace(/"/g, '\\"');
    const safeRef = activeVoice.refText.replace(/"/g, '\\"');

    if (cloneMode === "gguf") {
      return [
        `# Low-VRAM 4 GB GPU / CPU mode via llama.cpp-omni (Zero API Key)`,
        `.\\build\\bin\\Release\\voxcpm2-cli \\`,
        `  --baselm .\\models\\voxcpm2-gguf\\VoxCPM2-BaseLM-Q8_0.gguf \\`,
        `  --acoustic .\\models\\voxcpm2-gguf\\VoxCPM2-Acoustic-F16.gguf \\`,
        `  --prompt "(${presetObj.style}) ${safeText}" \\`,
        `  --output "gguf_${activeVoice.name.toLowerCase()}.wav"`,
      ].join("\n");
    }

    if (cloneMode === "style_only") {
      return [
        `python scripts/khmer_tts.py \\`,
        `  --voice "${activeVoice.name}" \\`,
        `  --clone-mode style_only \\`,
        `  --preset "${activePreset}" \\`,
        `  --model "${modelId}" \\`,
        `  --device ${device}${device === "cpu" ? " --no-optimize" : ""} \\`,
        `  --text "${safeText}" \\`,
        `  --output "style_${activeVoice.name.toLowerCase()}.wav"`,
      ].join("\n");
    }

    if (cloneMode === "zeroshot") {
      return [
        `python scripts/khmer_tts.py \\`,
        `  --voice "${activeVoice.name}" \\`,
        `  --clone-mode zeroshot \\`,
        `  --preset "${activePreset}" \\`,
        `  --model "${modelId}" \\`,
        `  --device ${device}${device === "cpu" ? " --no-optimize" : ""} \\`,
        `  --reference-wav "voices/${activeVoice.filePath}" \\`,
        `  --text "${safeText}" \\`,
        `  --output "cloned_${activeVoice.name.toLowerCase()}.wav"`,
      ].join("\n");
    }

    return [
      `python scripts/khmer_tts.py \\`,
      `  --voice "${activeVoice.name}" \\`,
      `  --clone-mode continuation \\`,
      `  --preset "${activePreset}" \\`,
      `  --model "${modelId}" \\`,
      `  --device ${device}${device === "cpu" ? " --no-optimize" : ""} \\`,
      `  --prompt-wav "voices/${activeVoice.filePath}" \\`,
      `  --prompt-text "${safeRef}" \\`,
      `  --text "${safeText}" \\`,
      `  --output "cloned_${activeVoice.name.toLowerCase()}.wav"`,
    ].join("\n");
  }, [activeVoice, cloneMode, modelId, device, presetObj, activePreset, testText]);

  const handleCopyCommand = async () => {
    await navigator.clipboard.writeText(cliCommand);
    setCopiedCmd(true);
    setTimeout(() => setCopiedCmd(false), 1800);
  };

  const handleCopyRefText = async () => {
    if (!activeVoice) return;
    await navigator.clipboard.writeText(activeVoice.refText);
    setCopiedRef(true);
    setTimeout(() => setCopiedRef(false), 1800);
  };

  const stopQuickAudio = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }
    setPlayingVoiceId(null);
  };

  const playVoiceSample = async (voice: ApsaraVoice) => {
    const url = getSampleUrl(voice);
    if (!audioRef.current || !url) return;
    setAudioNotice(null);
    try {
      audioRef.current.pause();
      audioRef.current.src = url;
      audioRef.current.load();
      await audioRef.current.play();
      setPlayingVoiceId(voice.id);
    } catch (err) {
      setPlayingVoiceId(null);
      setAudioNotice(
        err instanceof Error
          ? `Audio playback failed: ${err.message}`
          : "Unable to play this voice file in the browser."
      );
    }
  };

  const handleToggleQuickPlay = async (voice: ApsaraVoice) => {
    if (playingVoiceId === voice.id) {
      stopQuickAudio();
      return;
    }
    await playVoiceSample(voice);
  };

  const handleOpenOriginalInPlayer = (voice: ApsaraVoice) => {
    const url = getSampleUrl(voice);
    if (!url) return;
    stopQuickAudio();
    setAudioNotice(null);
    if (previewAudioUrl && previewAudioUrl.startsWith("blob:")) {
      URL.revokeObjectURL(previewAudioUrl);
    }
    setPreviewAudioUrl(url);
    setPreviewTitle(`${voice.name} · សំឡេងដើម Apsara (${voice.filePath})`);
    setPreviewDownloadName(voice.filePath);
  };

  const handleUploadSingleSample = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeVoice) return;
    if (file.size === 0) {
      setAudioNotice("The selected audio file is empty.");
      e.target.value = "";
      return;
    }
    setAudioNotice(null);
    onAttachLocalSamples({ [activeVoice.name]: URL.createObjectURL(file) });
    e.target.value = "";
  };

  const handleBatchUploadSamples = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    const updates: Record<string, string> = {};
    let matched = 0;

    for (const file of files) {
      if (file.size === 0) continue;
      const lower = file.name.toLowerCase();
      const baseName = lower.replace(/\.[^.]+$/, "");
      const match = voices.find(
        (v) =>
          v.filePath.toLowerCase() === lower || v.name.toLowerCase() === baseName
      );
      if (match) {
        updates[match.name] = URL.createObjectURL(file);
        matched++;
      }
    }

    if (matched > 0) {
      onAttachLocalSamples(updates);
      setAudioNotice(
        `Replaced ${matched} voice sample${matched > 1 ? "s" : ""} from local files.`
      );
    } else {
      setAudioNotice(
        "No filenames matched Apsara voice names (e.g. Maly.mp3, Sophon.wav)."
      );
    }
    e.target.value = "";
  };

  const handleListenKhmer = async (inputText: string, label: string) => {
    const clean = normalizeKhmerText(inputText).trim();
    if (!clean || !activeVoice) return;
    stopQuickAudio();
    setPreviewLoading(true);
    setAudioNotice(null);
    try {
      const { url, source } = await synthesizeKhmerPreview({
        text: clean,
        voice: activeVoice,
        preset: activePreset,
        localServerUrl,
      });
      if (previewAudioUrl && previewAudioUrl.startsWith("blob:")) {
        URL.revokeObjectURL(previewAudioUrl);
      }
      setPreviewAudioUrl(url);
      setPreviewTitle(
        source === "local-voxcpm2"
          ? `${activeVoice.name} · Local VoxCPM2 Clone · ${label}`
          : `Browser Preview (${activeVoice.gender}) · ${label}`
      );
      setPreviewDownloadName(
        source === "local-voxcpm2"
          ? `cloned_${activeVoice.name.toLowerCase()}.wav`
          : `preview_${activeVoice.name.toLowerCase()}.wav`
      );
    } catch (err) {
      setAudioNotice(
        err instanceof Error ? err.message : "Failed to synthesize Khmer preview."
      );
    } finally {
      setPreviewLoading(false);
    }
  };

  const activeSampleUrl = activeVoice ? getSampleUrl(activeVoice) : "";
  const isPlayingActive = Boolean(activeVoice && playingVoiceId === activeVoice.id);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <audio
        ref={audioRef}
        onEnded={() => setPlayingVoiceId(null)}
        onPause={() => setPlayingVoiceId(null)}
        onError={() => {
          setPlayingVoiceId(null);
          if (audioRef.current?.getAttribute("src")) {
            setAudioNotice("Unsupported or unreadable audio file in this browser.");
          }
        }}
        className="hidden"
      />
      <input
        ref={singleFileRef}
        type="file"
        accept="audio/*"
        onChange={handleUploadSingleSample}
        className="hidden"
      />
      <input
        ref={batchFilesRef}
        type="file"
        accept="audio/*"
        multiple
        onChange={handleBatchUploadSamples}
        className="hidden"
      />

      {/* Left Column: 23-Voice Apsara Catalog */}
      <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-4 border-b border-slate-200 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                23 Apsara Voice Profiles ({filteredVoices.length})
              </h2>
              <div className="text-xs text-slate-500 tabular-nums mt-0.5">
                19 Khmer · 4 English · {readySamplesCount}/23 Apsara samples ready
              </div>
            </div>
            <button
              type="button"
              onClick={() => batchFilesRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              Override Files
            </button>
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search voice name, ID, or Khmer refText..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(["all", "Khmer", "English"] as const).map((lang) => (
                <button
                  key={lang}
                  type="button"
                  onClick={() => setLangFilter(lang)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    langFilter === lang
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {lang === "all" ? "All Languages" : lang}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(["all", "female", "male"] as const).map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGenderFilter(g)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    genderFilter === g
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {g === "all" ? "All" : g === "female" ? "Female" : "Male"}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="divide-y divide-slate-100 max-h-[640px] overflow-y-auto">
          {filteredVoices.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No voices match your current filters.
            </div>
          ) : (
            filteredVoices.map((voice) => {
              const isSelected = activeVoice?.id === voice.id;
              const isRowPlaying = playingVoiceId === voice.id;
              const sampleUrl = getSampleUrl(voice);
              return (
                <div
                  key={voice.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => handleVoicePick(voice)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      handleVoicePick(voice);
                    }
                  }}
                  className={`w-full text-left px-4 py-3 transition-colors flex items-center justify-between gap-3 cursor-pointer ${
                    isSelected ? "bg-blue-50/70" : "hover:bg-slate-50"
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <button
                      type="button"
                      disabled={!sampleUrl}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleVoicePick(voice);
                        void handleToggleQuickPlay(voice);
                      }}
                      aria-label={isRowPlaying ? `Stop ${voice.name}` : `Play ${voice.name}`}
                      className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                        isRowPlaying
                          ? "bg-emerald-600 text-white"
                          : "bg-slate-100 text-slate-700 hover:bg-blue-100 hover:text-blue-700"
                      }`}
                    >
                      {isRowPlaying ? (
                        <Square className="w-3.5 h-3.5" />
                      ) : (
                        <Play className="w-3.5 h-3.5 ml-0.5" />
                      )}
                    </button>

                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className={`text-sm font-semibold ${
                            isSelected ? "text-blue-700" : "text-slate-900"
                          }`}
                        >
                          {voice.name}
                        </span>
                        <span className="text-xs text-slate-400 font-mono tabular-nums">
                          #{voice.id}
                        </span>
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5 truncate">
                        {voice.language} · {voice.gender === "female" ? "Female" : "Male"} ·{" "}
                        {voice.format.toUpperCase()} · {VOICE_PRESETS[voice.recommendedPreset].label}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {sampleUrl && (
                      <FileAudio className="w-3.5 h-3.5 text-emerald-600" aria-label="Sample ready" />
                    )}
                    <span className="text-xs font-mono text-slate-400 tabular-nums">
                      {voice.filePath}
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Right Column: Zero-API-Key VoxCPM2 Voice Cloning Bridge */}
      {activeVoice && (
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
          <div className="p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="text-xs text-slate-500 tabular-nums">
                Zero API Cost · ID #{activeVoice.id} · {activeVoice.language} ·{" "}
                {activeVoice.gender === "female" ? "Female" : "Male"} ·{" "}
                voices/{activeVoice.filePath}
              </div>
              <h2 className="text-xl font-bold text-slate-900 mt-1">
                {activeVoice.name}
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {activeSampleUrl && (
                <button
                  type="button"
                  onClick={() => handleToggleQuickPlay(activeVoice)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 transition-colors whitespace-nowrap shrink-0"
                >
                  {isPlayingActive ? (
                    <Square className="w-3.5 h-3.5" />
                  ) : (
                    <Play className="w-3.5 h-3.5" />
                  )}
                  {isPlayingActive ? "ឈប់ស្តាប់" : "ស្តាប់សំឡេងដើម Apsara"}
                </button>
              )}
              <button
                type="button"
                onClick={() => singleFileRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0"
              >
                <Upload className="w-3.5 h-3.5" />
                Replace File
              </button>
              <button
                type="button"
                onClick={() => onAddSceneFromVoice(activeVoice, activePreset, testText)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Add to Storyboard
              </button>
            </div>
          </div>

          {/* Apsara Reference Transcript */}
          <div className="p-6 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">
                Reference Transcript (Auto-paired to VoxCPM2 --prompt-text)
              </h3>
              <div className="flex items-center gap-3">
                {activeSampleUrl && (
                  <button
                    type="button"
                    onClick={() => handleOpenOriginalInPlayer(activeVoice)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:text-emerald-900 whitespace-nowrap shrink-0"
                  >
                    <Play className="w-3.5 h-3.5" />
                    ស្តាប់ឯកសារដើម ({activeVoice.filePath})
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleCopyRefText}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap shrink-0"
                >
                  {copiedRef ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  {copiedRef ? "Copied" : "Copy refText"}
                </button>
              </div>
            </div>
            <p
              className="text-sm leading-relaxed text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-3.5"
              style={{ fontFamily: "var(--font-khmer)" }}
            >
              {activeVoice.refText}
            </p>
          </div>

          {/* VoxCPM2 Style Preset & Local Cloning Controls */}
          <div className="p-6 space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1.5">
                  VoxCPM2 Style Preset
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  {(Object.keys(VOICE_PRESETS) as PresetKey[]).map((key) => {
                    const p = VOICE_PRESETS[key];
                    const active = activePreset === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setActivePreset(key)}
                        className={`px-3 py-2 text-left rounded-lg border text-xs transition-colors ${
                          active
                            ? "border-blue-600 bg-blue-50/70 text-blue-900 font-semibold"
                            : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        <div className="truncate">{p.label}</div>
                        <div className="text-[11px] text-slate-500 truncate mt-0.5 tabular-nums">
                          CFG {p.cfg_value.toFixed(1)} · {p.inference_timesteps} steps
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1.5">
                    Local VoxCPM2 Synthesis Mode (0 API Key)
                  </label>
                  <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                    {(
                      [
                        { id: "continuation", label: "Clone + RefText" },
                        { id: "zeroshot", label: "Zero-Shot WAV" },
                        { id: "style_only", label: "Style Only" },
                        { id: "gguf", label: "4GB GGUF Q8" },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setCloneMode(m.id)}
                        className={`px-2 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                          cloneMode === m.id
                            ? "bg-white text-slate-900 shadow-xs"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                {cloneMode !== "gguf" && (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        Checkpoint
                      </label>
                      <select
                        value={modelId}
                        onChange={(e) =>
                          setModelId(
                            e.target.value as "ravuthz/VoxCPM2-khmer" | "openbmb/VoxCPM2"
                          )
                        }
                        className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                      >
                        <option value="ravuthz/VoxCPM2-khmer">VoxCPM2-khmer</option>
                        <option value="openbmb/VoxCPM2">openbmb/VoxCPM2</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        Compute Device
                      </label>
                      <select
                        value={device}
                        onChange={(e) =>
                          setDevice(e.target.value as "auto" | "cuda" | "cpu")
                        }
                        className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                      >
                        <option value="auto">Auto (8GB+ VRAM)</option>
                        <option value="cuda">CUDA GPU</option>
                        <option value="cpu">CPU / 4GB Fallback</option>
                      </select>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Test Script Input + Instant Khmer Audio Preview */}
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-medium text-slate-600">
                  Target Khmer / English Synthesis Text
                </label>
                <span className="text-xs text-slate-400 tabular-nums">
                  {testText.length} chars
                </span>
              </div>
              <textarea
                rows={3}
                value={testText}
                onChange={(e) => setTestText(e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                style={{ fontFamily: "var(--font-khmer)" }}
              />

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={previewLoading || !testText.trim()}
                    onClick={() => handleListenKhmer(testText, presetObj.label)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-slate-900 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                  >
                    {previewLoading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Volume2 className="w-3.5 h-3.5" />
                    )}
                    {previewLoading ? "កំពុងបង្កើតសំឡេង..." : "ស្តាប់អត្ថបទថ្មី (Preview)"}
                  </button>
                  {activeSampleUrl && (
                    <button
                      type="button"
                      onClick={() => handleOpenOriginalInPlayer(activeVoice)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-emerald-200 bg-emerald-50 text-emerald-800 rounded-lg hover:bg-emerald-100 whitespace-nowrap shrink-0"
                    >
                      <Play className="w-3.5 h-3.5" />
                      ស្តាប់សំឡេងដើម {activeVoice.name}
                    </button>
                  )}
                </div>
                <span className="text-xs text-slate-500">
                  Real 23-voice cloning runs offline in VoxCPM2 via voices/{activeVoice.filePath}
                </span>
              </div>

              {previewAudioUrl && (
                <KhmerAudioPlayer
                  src={previewAudioUrl}
                  title={previewTitle}
                  downloadName={previewDownloadName}
                  autoPlay
                  onError={(msg) => setAudioNotice(msg)}
                />
              )}

              {audioNotice && (
                <div className="text-xs text-slate-700 bg-slate-100 border border-slate-200 rounded-lg px-3 py-2">
                  {audioNotice}
                </div>
              )}
            </div>
          </div>

          {/* Generated Local Command */}
          <div className="p-6 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">
                Local VoxCPM2 Command (Zero API Key)
              </h3>
              <button
                type="button"
                onClick={handleCopyCommand}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0"
              >
                {copiedCmd ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedCmd ? "Copied" : "Copy Command"}
              </button>
            </div>
            <pre className="p-4 bg-slate-950 text-slate-100 rounded-lg text-xs font-mono overflow-x-auto leading-relaxed">
              {cliCommand}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
};
