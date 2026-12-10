import { useCallback, useEffect, useState } from "react";
import {
  AudioLines,
  FileText,
  Film,
  FolderArchive,
  Mic,
  Mic2,
  PackageCheck,
  Volume2,
} from "lucide-react";
import {
  DEFAULT_STORYBOARD,
  APSARA_VOICES,
  type ApsaraVoice,
  type PresetKey,
  type StoryboardProject,
} from "./data/unifiedCatalog";
import { VoiceBridgeView } from "./components/VoiceBridgeView";
import { KhmerListeningView } from "./components/KhmerListeningView";
import { KhmerVoiceTypingView } from "./components/KhmerVoiceTypingView";
import { SpeechToTextView } from "./components/SpeechToTextView";
import { ScriptWorkbenchView } from "./components/ScriptWorkbenchView";
import { StoryboardBuilderView } from "./components/StoryboardBuilderView";
import { MergedKitView } from "./components/MergedKitView";
import { buildMergedZipBlob } from "./utils/mergedTemplates";
import { discoverApsaraEndpoints, type DiscoveryState } from "./utils/ttsClient";
import {
  buildStoryboardScenesFromSpeakers,
  type SpeakerSegment,
} from "./utils/speakerBridge";

type StudioSection =
  | "voices"
  | "voice-typing"
  | "listen"
  | "stt"
  | "script"
  | "storyboard"
  | "kit";

const NAV_ITEMS: {
  id: StudioSection;
  label: string;
  sublabel: string;
  icon: typeof Mic2;
}[] = [
  {
    id: "voices",
    label: "Voice Bridge",
    sublabel: "23 Apsara Voices × VoxCPM2",
    icon: Mic2,
  },
  {
    id: "voice-typing",
    label: "Khmer Voice Typing",
    sublabel: "Live · Translate · Docs",
    icon: Mic,
  },
  {
    id: "listen",
    label: "ស្តាប់ភាសាខ្មែរ",
    sublabel: "Khmer Listening Test",
    icon: Volume2,
  },
  {
    id: "stt",
    label: "សំឡេង → អត្ថបទ",
    sublabel: "Whisper · MMS · Gemini",
    icon: AudioLines,
  },
  {
    id: "script",
    label: "Script & Normalizer",
    sublabel: "Khmer Digits & Chunker",
    icon: FileText,
  },
  {
    id: "storyboard",
    label: "Video Storyboard",
    sublabel: "FFmpeg + SRT Pipeline",
    icon: Film,
  },
  {
    id: "kit",
    label: "Merged Kit",
    sublabel: "Offline Code & ZIP",
    icon: PackageCheck,
  },
];

export default function App() {
  const [section, setSection] = useState<StudioSection>("voices");
  const [voices, setVoices] = useState<ApsaraVoice[]>(APSARA_VOICES);
  const [selectedVoiceId, setSelectedVoiceId] = useState<string>("16993");
  const [localSamples, setLocalSamples] = useState<Record<string, string>>({});
  const [project, setProject] = useState<StoryboardProject>(DEFAULT_STORYBOARD);
  const [zipLoading, setZipLoading] = useState(false);
  const [customLocalUrl, setCustomLocalUrl] = useState("http://127.0.0.1:8765");
  const [discovering, setDiscovering] = useState(false);
  const [discovery, setDiscovery] = useState<DiscoveryState>({
    localServer: null,
    webServer: null,
  });
  const [sttToTtsText, setSttToTtsText] = useState<string | undefined>(undefined);
  const [voiceTypingText, setVoiceTypingText] = useState<string | undefined>(undefined);
  const [scriptPrefilledText, setScriptPrefilledText] = useState<string | undefined>(
    undefined
  );

  const refreshDiscovery = useCallback(async () => {
    setDiscovering(true);
    try {
      const state = await discoverApsaraEndpoints(customLocalUrl);
      setDiscovery(state);
    } finally {
      setDiscovering(false);
    }
  }, [customLocalUrl]);

  useEffect(() => {
    void refreshDiscovery();
  }, [refreshDiscovery]);

  useEffect(() => {
    fetch("/api/catalog")
      .then((r) => r.json())
      .then((d) => {
        const rawVoices = d?.voicesManifest?.voices;
        if (Array.isArray(rawVoices) && rawVoices.length > 0) {
          setVoices((prev) =>
            rawVoices.map((rv: Partial<ApsaraVoice>) => {
              const existing = prev.find((p) => p.id === rv.id);
              return {
                id: rv.id || existing?.id || "",
                name: rv.name || existing?.name || "",
                language:
                  (rv.language as "Khmer" | "English") ||
                  existing?.language ||
                  "Khmer",
                gender:
                  (rv.gender as "female" | "male") ||
                  existing?.gender ||
                  "female",
                category: rv.category || existing?.category || "Standard",
                format:
                  (rv.format as "mp3" | "wav") || existing?.format || "mp3",
                filePath: rv.filePath || existing?.filePath || "",
                sampleUrl: existing?.sampleUrl || "",
                refText: rv.refText || existing?.refText || "",
                recommendedPreset: existing?.recommendedPreset || "teacher",
              };
            })
          );
        }
      })
      .catch(() => {});
  }, []);

  const handleAttachLocalSamples = (updates: Record<string, string>) => {
    setLocalSamples((prev) => ({ ...prev, ...updates }));
  };

  const handleAddSceneFromVoice = (
    voice: ApsaraVoice,
    preset: PresetKey,
    text: string
  ) => {
    const nextIdx = project.scenes.length + 1;
    setProject((prev) => ({
      ...prev,
      scenes: [
        ...prev.scenes,
        {
          id: `scene_${String(nextIdx).padStart(2, "0")}`,
          media: `assets/slide${nextIdx}.png`,
          text,
          voice: voice.name,
          preset,
          clone_mode: "continuation",
          pause_ms: 350,
          ken_burns: true,
        },
      ],
    }));
    setSection("storyboard");
  };

  const handleExportChunksToStoryboard = (
    chunks: string[],
    voiceName: string,
    preset: PresetKey
  ) => {
    setProject((prev) => ({
      ...prev,
      default_voice: voiceName,
      default_preset: preset,
      scenes: chunks.map((chunk, idx) => ({
        id: `scene_${String(idx + 1).padStart(2, "0")}`,
        media: `assets/slide${idx + 1}.png`,
        text: chunk,
        voice: voiceName,
        preset,
        clone_mode: "continuation",
        pause_ms: 350,
        ken_burns: true,
      })),
    }));
    setSection("storyboard");
  };

  const handleExportSpeakersToStoryboard = (
    segments: SpeakerSegment[],
    langView: string
  ) => {
    const scenes = buildStoryboardScenesFromSpeakers(segments, voices, langView);
    if (scenes.length === 0) return;
    setProject((prev) => ({
      ...prev,
      scenes,
    }));
    setSection("storyboard");
  };

  const handleDownloadZip = async () => {
    setZipLoading(true);
    try {
      const blob = await buildMergedZipBlob(voices, project);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "apsaravox-zero-api-kit.zip";
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setZipLoading(false);
    }
  };

  const activeNav = NAV_ITEMS.find((n) => n.id === section)!;

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-slate-50 text-slate-900">
      <aside className="lg:w-64 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 shrink-0 flex flex-col">
        <div className="px-5 py-4 border-b border-slate-200">
          <a
            href="/"
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap block"
          >
            ApsaraVox Studio
          </a>
        </div>

        <nav className="p-3 flex lg:flex-col gap-1 overflow-x-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-left transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? "bg-blue-50 text-blue-800 font-semibold"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    active ? "text-blue-700" : "text-slate-400"
                  }`}
                />
                <div className="min-w-0">
                  <div className="text-sm leading-tight">{item.label}</div>
                  <div className="hidden lg:block text-[11px] font-normal text-slate-500 mt-0.5">
                    {item.sublabel}
                  </div>
                </div>
              </button>
            );
          })}
        </nav>

        <div className="hidden lg:block mt-auto p-5 border-t border-slate-200 space-y-2 text-xs text-slate-500">
          <div className="font-medium text-slate-700">Zero-API Local Mode</div>
          <div className="tabular-nums">
            {voices.length} Apsara Voices · 4 VoxCPM2 Presets
          </div>
          <div className="tabular-nums">
            {project.scenes.length} Scenes · 48 kHz WAV
          </div>
        </div>
      </aside>

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="bg-white border-b border-slate-200 px-4 sm:px-6 py-3.5 flex items-center justify-between gap-4 sm:gap-8">
          <div className="flex items-center gap-2 text-sm min-w-0">
            <span className="hidden sm:inline text-slate-400 whitespace-nowrap">ApsaraVox</span>
            <span className="hidden sm:inline text-slate-300">/</span>
            <h1 className="font-semibold text-slate-900 truncate">
              {activeNav.label}
            </h1>
          </div>

          <button
            type="button"
            disabled={zipLoading}
            onClick={handleDownloadZip}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
          >
            <FolderArchive className="w-3.5 h-3.5" />
            {zipLoading ? "Packaging..." : "Export Merged Kit"}
          </button>
        </header>

        <main className="flex-1 p-6 max-w-[1400px] w-full mx-auto">
          {section === "voices" && (
            <VoiceBridgeView
              voices={voices}
              selectedVoiceId={selectedVoiceId}
              onSelectVoice={setSelectedVoiceId}
              localSamples={localSamples}
              onAttachLocalSamples={handleAttachLocalSamples}
              onAddSceneFromVoice={handleAddSceneFromVoice}
              localServerUrl={discovery.localServer?.baseUrl}
            />
          )}

          {section === "voice-typing" && (
            <KhmerVoiceTypingView
              voices={voices}
              incomingText={voiceTypingText}
              onSendToTts={(txt) => {
                setSttToTtsText(txt);
                setSection("listen");
              }}
              onSendToScriptNormalizer={(txt) => {
                setScriptPrefilledText(txt);
                setSection("script");
              }}
              onExportSpeakersToStoryboard={handleExportSpeakersToStoryboard}
            />
          )}

          {section === "listen" && (
            <KhmerListeningView
              voices={voices}
              localServerUrl={discovery.localServer?.baseUrl}
              prefilledText={sttToTtsText}
            />
          )}

          {section === "stt" && (
            <SpeechToTextView
              voices={voices}
              discovery={discovery}
              customLocalUrl={customLocalUrl}
              onChangeCustomLocalUrl={setCustomLocalUrl}
              onRefreshDiscovery={refreshDiscovery}
              discovering={discovering}
              onSendTextToTts={(txt) => {
                setSttToTtsText(txt);
                setSection("listen");
              }}
              onSendTextToVoiceTyping={(txt) => {
                setVoiceTypingText(txt);
                setSection("voice-typing");
              }}
            />
          )}

          {section === "script" && (
            <ScriptWorkbenchView
              voices={voices}
              prefilledText={scriptPrefilledText}
              onExportChunksToStoryboard={handleExportChunksToStoryboard}
            />
          )}

          {section === "storyboard" && (
            <StoryboardBuilderView
              project={project}
              onChangeProject={setProject}
              voices={voices}
            />
          )}

          {section === "kit" && (
            <MergedKitView
              voices={voices}
              project={project}
              onDownloadZip={handleDownloadZip}
              zipLoading={zipLoading}
            />
          )}
        </main>
      </div>
    </div>
  );
}
