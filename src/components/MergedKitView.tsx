import React, { useMemo, useState } from "react";
import { Check, Copy, Download, FileCode2, FolderArchive } from "lucide-react";
import {
  VOICE_PRESETS,
  type ApsaraVoice,
  type StoryboardProject,
} from "../data/unifiedCatalog";
import { buildSrtFromScenes } from "../utils/khmerUtils";
import {
  generateInstallVoxcpm2Ps1,
  generateKhmerSttPy,
  generateLowVramGuideMd,
  generateNodeSdkMjs,
  generatePythonSdkPy,
  generateTtsServerPy,
  generateUnifiedKhmerTtsPy,
  generateUnifiedManifestJson,
  generateUnifiedReadmeMd,
  generateUnifiedVideoPipelinePy,
  generateUnifiedVoicesCsv,
} from "../utils/mergedTemplates";

interface MergedKitViewProps {
  voices: ApsaraVoice[];
  project: StoryboardProject;
  onDownloadZip: () => void;
  zipLoading: boolean;
}

type ArtifactKey =
  | "install_voxcpm2.ps1"
  | "khmer_tts.py"
  | "khmer_stt.py"
  | "tts_server.py"
  | "apsaravox_client.py"
  | "apsaravox_client.mjs"
  | "video_pipeline.py"
  | "unified_voices.json"
  | "voices.csv"
  | "storyboard.json"
  | "low_vram_gguf_guide.md"
  | "README.md";

export const MergedKitView: React.FC<MergedKitViewProps> = ({
  voices,
  project,
  onDownloadZip,
  zipLoading,
}) => {
  const [activeFile, setActiveFile] = useState<ArtifactKey>("khmer_tts.py");
  const [copied, setCopied] = useState(false);

  const files = useMemo<
    Record<ArtifactKey, { path: string; summary: string; content: string }>
  >(() => {
    const cleanStoryboard = {
      ...project,
      scenes: project.scenes.map(
        ({
          localMediaUrl: _m,
          localMediaType: _t,
          localAudioUrl: _a,
          measuredDurationSec: _d,
          ...rest
        }) => rest
      ),
    };
    return {
      "install_voxcpm2.ps1": {
        path: "scripts/install_voxcpm2.ps1",
        summary:
          "Windows PowerShell automated installer (uv + Python 3.11 + PyTorch CUDA/CPU + VoxCPM2)",
        content: generateInstallVoxcpm2Ps1(),
      },
      "khmer_tts.py": {
        path: "scripts/khmer_tts.py",
        summary:
          "Local 48 kHz VoxCPM2 TTS, Khmer Normalizer, --seed 42, auto 23-voice cloning, --merge-output & --overwrite",
        content: generateUnifiedKhmerTtsPy(),
      },
      "khmer_stt.py": {
        path: "scripts/khmer_stt.py",
        summary:
          "3-Engine Khmer STT (Whisper Offline + Meta MMS Offline + Gemini) with --engine auto failover & SRT",
        content: generateKhmerSttPy(),
      },
      "tts_server.py": {
        path: "scripts/tts_server.py",
        summary:
          "Unified FastAPI Server (TTS + 3-Engine STT + OpenAI /v1/* + /.well-known/apsaravox.json + mDNS)",
        content: generateTtsServerPy(),
      },
      "apsaravox_client.py": {
        path: "sdk/apsaravox_client.py",
        summary:
          "Zero-dependency Python Auto-Discovery SDK (mDNS + localhost + .well-known) for external apps",
        content: generatePythonSdkPy(),
      },
      "apsaravox_client.mjs": {
        path: "sdk/apsaravox_client.mjs",
        summary:
          "Zero-dependency Node.js / Browser ES Module Auto-Discovery SDK for external web & bot apps",
        content: generateNodeSdkMjs(),
      },
      "video_pipeline.py": {
        path: "scripts/video_pipeline.py",
        summary:
          "FFmpeg video assembly, Ken Burns zoompan, SRT sync, BGM amix, --burn-subtitles & --skip-tts",
        content: generateUnifiedVideoPipelinePy(),
      },
      "unified_voices.json": {
        path: "resources/unified_voices.json",
        summary:
          "Combined 23 Apsara voices + 4 VoxCPM2 presets + Khmer/English refText transcripts",
        content: generateUnifiedManifestJson(voices, VOICE_PRESETS),
      },
      "voices.csv": {
        path: "resources/voices.csv",
        summary:
          "UTF-8 BOM spreadsheet catalog with recommended VoxCPM2 preset column",
        content: generateUnifiedVoicesCsv(voices),
      },
      "storyboard.json": {
        path: "examples/storyboard.json",
        summary:
          "Active storyboard project ready for video_pipeline.py + SRT output",
        content:
          JSON.stringify(cleanStoryboard, null, 2) +
          "\n\n// --- subtitles.srt ---\n" +
          buildSrtFromScenes(project.scenes),
      },
      "low_vram_gguf_guide.md": {
        path: "references/low_vram_gguf_guide.md",
        summary:
          "Quantized GGUF Q8_0 guide via llama.cpp-omni for 4 GB VRAM GPUs & CPU",
        content: generateLowVramGuideMd(),
      },
      "README.md": {
        path: "README.md",
        summary:
          "Unified Khmer + English setup guide (0 API Cost, Windows PowerShell & FFmpeg)",
        content: generateUnifiedReadmeMd(),
      },
    };
  }, [voices, project]);

  const current = files[activeFile];

  const handleCopy = async () => {
    await navigator.clipboard.writeText(current.content);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleDownloadSingle = () => {
    const blob = new Blob([current.content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = activeFile;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1 max-w-2xl">
          <h2 className="text-lg font-bold text-slate-900">
            Zero-API-Key Unified ApsaraVox Package
          </h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            Merges VoxCPM2 (48 kHz local synthesis + FFmpeg video assembly) with all 23
            authentic Apsara voice audio files bundled inside <code className="font-mono text-xs bg-slate-100 px-1 py-0.5 rounded">voices/</code> and Khmer/English reference transcripts. No API keys required.
          </p>
        </div>

        <button
          type="button"
          disabled={zipLoading}
          onClick={onDownloadZip}
          className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
        >
          <FolderArchive className="w-4 h-4" />
          {zipLoading ? "Packaging 23 Voices + Code..." : "Download Merged Kit (.zip)"}
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 text-xs font-semibold text-slate-500">
            Merged Kit Artifacts (12 Code/SDK/Config + 23 voices/*)
          </div>
          <div className="divide-y divide-slate-100">
            {(Object.keys(files) as ArtifactKey[]).map((key) => {
              const item = files[key];
              const isSelected = activeFile === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setActiveFile(key)}
                  className={`w-full text-left px-4 py-3 transition-colors ${
                    isSelected ? "bg-blue-50/70" : "hover:bg-slate-50"
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <FileCode2
                      className={`w-4 h-4 shrink-0 ${
                        isSelected ? "text-blue-700" : "text-slate-400"
                      }`}
                    />
                    <span
                      className={`text-sm font-mono font-medium ${
                        isSelected ? "text-blue-800" : "text-slate-900"
                      }`}
                    >
                      {item.path}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1 leading-snug">
                    {item.summary}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-sm font-mono font-semibold text-slate-900">
                {current.path}
              </div>
              <div className="text-xs text-slate-500">{current.summary}</div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-200 whitespace-nowrap shrink-0"
              >
                {copied ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copied ? "Copied" : "Copy File"}
              </button>
              <button
                type="button"
                onClick={handleDownloadSingle}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                Download
              </button>
            </div>
          </div>

          <pre className="p-4 bg-slate-950 text-slate-100 text-xs font-mono leading-relaxed max-h-[540px] overflow-auto">
            {current.content}
          </pre>
        </div>
      </div>

      {/* Hardware & Runtime Matrix */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200">
          <h3 className="text-sm font-semibold text-slate-900">
            Local Execution Profiles (Zero API Key · 100% Offline)
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
              <tr>
                <th className="px-5 py-3 font-medium">Profile</th>
                <th className="px-5 py-3 font-medium">Model / Weights</th>
                <th className="px-5 py-3 font-medium">Hardware</th>
                <th className="px-5 py-3 font-medium">Command Flag</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs text-slate-700">
              <tr>
                <td className="px-5 py-3 font-semibold text-slate-900">
                  VoxCPM2 Khmer GPU
                </td>
                <td className="px-5 py-3 font-mono">ravuthz/VoxCPM2-khmer (48 kHz)</td>
                <td className="px-5 py-3 tabular-nums">
                  NVIDIA RTX 8 GB+ VRAM · 16 GB RAM
                </td>
                <td className="px-5 py-3 font-mono">--device auto</td>
              </tr>
              <tr>
                <td className="px-5 py-3 font-semibold text-slate-900">
                  Low-VRAM GGUF
                </td>
                <td className="px-5 py-3 font-mono">
                  VoxCPM2-BaseLM-Q8_0.gguf (~1.6 GB)
                </td>
                <td className="px-5 py-3 tabular-nums">
                  NVIDIA 4 GB VRAM (RTX 3050) / Vulkan
                </td>
                <td className="px-5 py-3 font-mono">llama.cpp-omni (voxcpm2-cli)</td>
              </tr>
              <tr>
                <td className="px-5 py-3 font-semibold text-slate-900">
                  CPU Mode
                </td>
                <td className="px-5 py-3 font-mono">openbmb/VoxCPM2</td>
                <td className="px-5 py-3 tabular-nums">No GPU · 8–16 GB RAM</td>
                <td className="px-5 py-3 font-mono">--device cpu --no-optimize</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
