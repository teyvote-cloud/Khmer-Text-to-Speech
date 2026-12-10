import React, { useMemo, useState } from "react";
import { Check, Copy, Loader2, Play, Sparkles, Trash2, Volume2 } from "lucide-react";
import {
  VOICE_PRESETS,
  type ApsaraVoice,
  type PresetKey,
} from "../data/unifiedCatalog";
import { normalizeKhmerText } from "../utils/khmerUtils";
import { synthesizeKhmerPreview } from "../utils/ttsClient";
import { KhmerAudioPlayer } from "./KhmerAudioPlayer";

interface KhmerListeningViewProps {
  voices: ApsaraVoice[];
  localServerUrl?: string;
  prefilledText?: string;
}

interface ListenClip {
  id: string;
  voiceName: string;
  presetLabel: string;
  text: string;
  url: string;
  downloadName: string;
  durationSec?: number;
  createdAt: string;
}

const TEST_PHRASES = [
  {
    id: "greeting",
    label: "សួស្តី & ណែនាំខ្លួន",
    preset: "teacher" as PresetKey,
    text: "សួស្តីអ្នកទាំងអស់គ្នា! ស្វាគមន៍មកកាន់កម្មវិធីស្តាប់សាកល្បងភាសាខ្មែរ កម្រិតច្បាស់ល្អ និងធម្មជាតិ។",
  },
  {
    id: "story",
    label: "និទានរឿងខ្មែរ",
    preset: "storyteller" as PresetKey,
    text: "កាលពីព្រេងនាយ នៅក្បែរជើងភ្នំដងរែក មានភូមិដ៏សុខសាន្តមួយ ដែលប្រជាជនរស់នៅដោយក្តីស្រឡាញ់ និងសាមគ្គីភាព។",
  },
  {
    id: "news",
    label: "អានព័ត៌មាន",
    preset: "news_anchor" as PresetKey,
    text: "ព័ត៌មានបច្ចេកវិទ្យាថ្ងៃនេះ៖ បច្ចេកវិទ្យាបម្លែងអក្សរខ្មែរទៅជាសំឡេង ជួយសម្រួលការផលិតវីដេអូអប់រំ និងសៀវភៅសំឡេងបានលឿនជាងមុន។",
  },
  {
    id: "numbers",
    label: "លេខ & ភាគរយ (2026 / 100%)",
    preset: "short_reel" as PresetKey,
    text: "នៅឆ្នាំ 2026 នេះ យើងអាចផលិតសំឡេងខ្មែរ 48 kHz បាន 100% ដោយឥតគិតថ្លៃ API ឡើយ!",
  },
];

export const KhmerListeningView: React.FC<KhmerListeningViewProps> = ({
  voices,
  localServerUrl,
  prefilledText,
}) => {
  const [text, setText] = useState(prefilledText || TEST_PHRASES[0].text);
  const [selectedVoiceName, setSelectedVoiceName] = useState("Sophon");

  React.useEffect(() => {
    if (prefilledText) setText(prefilledText);
  }, [prefilledText]);
  const [selectedPreset, setSelectedPreset] = useState<PresetKey>("storyteller");
  const [autoNormalize, setAutoNormalize] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [clips, setClips] = useState<ListenClip[]>([]);
  const [activeClipId, setActiveClipId] = useState<string | null>(null);
  const [copiedCloneCmd, setCopiedCloneCmd] = useState(false);

  const selectedVoice = useMemo(
    () => voices.find((v) => v.name === selectedVoiceName) ?? voices[0],
    [voices, selectedVoiceName]
  );

  const spokenText = useMemo(
    () => (autoNormalize ? normalizeKhmerText(text) : text),
    [text, autoNormalize]
  );

  const activeClip = useMemo(
    () => clips.find((c) => c.id === activeClipId) ?? clips[0] ?? null,
    [clips, activeClipId]
  );

  const localCloneCommand = useMemo(() => {
    const voiceName = selectedVoice?.name ?? "Maly";
    const safeText = spokenText.trim().replace(/"/g, '\\"');
    return `python scripts/khmer_tts.py --voice "${voiceName}" --preset "${selectedPreset}" --text "${safeText}" --output "${voiceName.toLowerCase()}_out.wav"`;
  }, [selectedVoice, selectedPreset, spokenText]);

  const handleCopyCloneCmd = async () => {
    await navigator.clipboard.writeText(localCloneCommand);
    setCopiedCloneCmd(true);
    setTimeout(() => setCopiedCloneCmd(false), 1800);
  };

  const handleSynthesize = async () => {
    const clean = spokenText.trim();
    if (!clean) return;
    setLoading(true);
    setError(null);
    try {
      const { url, source } = await synthesizeKhmerPreview({
        text: clean,
        voice: selectedVoice,
        preset: selectedPreset,
        localServerUrl,
      });
      const id = `clip_${Date.now()}`;
      const genderLabel = selectedVoice?.gender === "male" ? "Male" : "Female";
      const newClip: ListenClip = {
        id,
        voiceName:
          source === "local-voxcpm2"
            ? `${selectedVoice?.name ?? "Apsara"} (VoxCPM2 Clone)`
            : `Browser Preview (${genderLabel})`,
        presetLabel: VOICE_PRESETS[selectedPreset].label,
        text: clean,
        url,
        downloadName:
          source === "local-voxcpm2"
            ? `cloned_${(selectedVoice?.name ?? "khmer").toLowerCase()}.wav`
            : `preview_${(selectedVoice?.name ?? "khmer").toLowerCase()}.wav`,
        createdAt: new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        }),
      };
      setClips((prev) => [newClip, ...prev].slice(0, 12));
      setActiveClipId(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate audio.");
    } finally {
      setLoading(false);
    }
  };

  const handlePlayOriginalApsara = () => {
    if (!selectedVoice?.sampleUrl) return;
    setError(null);
    const id = `orig_${selectedVoice.id}_${Date.now()}`;
    const newClip: ListenClip = {
      id,
      voiceName: selectedVoice.name,
      presetLabel: "សំឡេងដើម Apsara",
      text: selectedVoice.refText,
      url: selectedVoice.sampleUrl,
      downloadName: selectedVoice.filePath,
      createdAt: new Date().toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      }),
    };
    setClips((prev) => [newClip, ...prev].slice(0, 12));
    setActiveClipId(id);
  };

  const handleSelectVoice = (name: string) => {
    setSelectedVoiceName(name);
    const v = voices.find((item) => item.name === name);
    if (v) setSelectedPreset(v.recommendedPreset);
  };

  const handleDeleteClip = (id: string) => {
    setClips((prev) => {
      const target = prev.find((c) => c.id === id);
      if (target && target.url.startsWith("blob:")) {
        URL.revokeObjectURL(target.url);
      }
      return prev.filter((c) => c.id !== id);
    });
    if (activeClipId === id) {
      setActiveClipId(null);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left: Khmer Listening Studio Input */}
      <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
        <div className="p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-bold text-slate-900">
                កម្មវិធីស្តាប់ភាសាខ្មែរ សាកល្បង (Khmer Audio Test)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                ស្តាប់សំឡេងដើម Apsara ទាំង ២៣ ផ្ទាល់ ឬសាកល្បងអានឃ្លាភាសាខ្មែរថ្មីៗ
              </p>
            </div>
            <span className="text-xs text-slate-500 tabular-nums">
              {spokenText.length} / 1500 chars
            </span>
          </div>

          {/* Quick Phrase Buttons */}
          <div className="flex flex-wrap items-center gap-1.5">
            {TEST_PHRASES.map((phrase) => (
              <button
                key={phrase.id}
                type="button"
                onClick={() => {
                  setText(phrase.text);
                  setSelectedPreset(phrase.preset);
                }}
                className="px-3 py-1.5 text-xs font-medium bg-slate-100 text-slate-700 rounded-lg hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0"
                style={{ fontFamily: "var(--font-khmer)" }}
              >
                {phrase.label}
              </button>
            ))}
            {selectedVoice && (
              <button
                type="button"
                onClick={() => setText(selectedVoice.refText)}
                className="px-3 py-1.5 text-xs font-medium bg-blue-50 text-blue-800 rounded-lg hover:bg-blue-100 transition-colors whitespace-nowrap shrink-0"
              >
                Load {selectedVoice.name} RefText
              </button>
            )}
          </div>

          <textarea
            rows={5}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="បញ្ចូលអត្ថបទភាសាខ្មែរនៅទីនេះ..."
            className="w-full px-4 py-3 text-base leading-relaxed bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
            style={{ fontFamily: "var(--font-khmer)" }}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">
                Voice Profile (23 Apsara Profiles)
              </label>
              <select
                value={selectedVoiceName}
                onChange={(e) => handleSelectVoice(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg"
              >
                {voices.map((v) => (
                  <option key={v.id} value={v.name}>
                    {v.name} ({v.language} · {v.gender === "female" ? "Female" : "Male"})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1.5">
                Speaking Style (VoxCPM2 Preset)
              </label>
              <select
                value={selectedPreset}
                onChange={(e) => setSelectedPreset(e.target.value as PresetKey)}
                className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg"
              >
                {(Object.keys(VOICE_PRESETS) as PresetKey[]).map((key) => (
                  <option key={key} value={key}>
                    {VOICE_PRESETS[key].label} — {VOICE_PRESETS[key].khmerLabel}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={autoNormalize}
                onChange={(e) => setAutoNormalize(e.target.checked)}
                className="accent-blue-700"
              />
              <Sparkles className="w-3.5 h-3.5 text-blue-700" />
              បម្លែងលេខ &amp; ភាគរយជាអក្សរខ្មែរមុនពេលអាន (2026 → ពីរពាន់ម្ភៃប្រាំមួយ)
            </label>

            <div className="flex flex-wrap items-center gap-2">
              {selectedVoice?.sampleUrl && (
                <button
                  type="button"
                  onClick={handlePlayOriginalApsara}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 transition-colors whitespace-nowrap shrink-0"
                >
                  <Play className="w-3.5 h-3.5" />
                  ស្តាប់សំឡេងដើម {selectedVoice.name}
                </button>
              )}

              <button
                type="button"
                disabled={loading || !spokenText.trim()}
                onClick={handleSynthesize}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
              >
                {loading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Volume2 className="w-4 h-4" />
                )}
                {loading ? "កំពុងបង្កើតសំឡេង..." : "ស្តាប់អត្ថបទខាងលើ (Browser Preview)"}
              </button>
            </div>
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-2">
            <div className="text-xs text-slate-600 leading-relaxed" style={{ fontFamily: "var(--font-khmer)" }}>
              <span className="font-semibold text-slate-800">ចំណាំ៖</span>{" "}
              ប៊ូតុង <span className="font-semibold text-blue-700">Browser Preview</span> ប្រើសំឡេងសាកល្បងទូទៅលើ Browser ដើម្បីផ្ទៀងផ្ទាត់អក្ខរាវិរុទ្ធ និងលេខខ្មែរប៉ុណ្ណោះ (មិនមែនជាការ Clone សំឡេង <span className="font-semibold text-emerald-700">{selectedVoice?.name}</span> ផ្ទាល់ទេ)។ ដើម្បីបង្កើតសំឡេងដូច <span className="font-semibold text-emerald-700">{selectedVoice?.name}</span> ពិតៗ សូម Run Command ខាងក្រោមជាមួយកញ្ចប់ <code className="font-mono text-[11px] bg-white px-1 py-0.5 rounded border border-slate-200">.zip</code> លើកុំព្យូទ័រ៖
            </div>
            <div className="flex items-center gap-2">
              <code className="flex-1 min-w-0 truncate text-[11px] font-mono bg-slate-950 text-slate-100 px-3 py-1.5 rounded-md">
                {localCloneCommand}
              </code>
              <button
                type="button"
                onClick={handleCopyCloneCmd}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 text-slate-700 rounded-md hover:bg-slate-100 whitespace-nowrap shrink-0"
              >
                {copiedCloneCmd ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedCloneCmd ? "Copied" : "Copy Clone CMD"}
              </button>
            </div>
          </div>

          {error && (
            <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5">
              {error}
            </div>
          )}
        </div>

        {/* Active Player Bar */}
        <div className="p-6">
          {activeClip ? (
            <KhmerAudioPlayer
              src={activeClip.url}
              title={`${activeClip.voiceName} · ${activeClip.presetLabel}`}
              subtitle={activeClip.text}
              downloadName={activeClip.downloadName}
              autoPlay
              onDurationMeasured={(dur) => {
                setClips((prev) =>
                  prev.map((c) =>
                    c.id === activeClip.id ? { ...c, durationSec: dur } : c
                  )
                );
              }}
              onError={(msg) => setError(msg)}
            />
          ) : (
            <div className="text-center py-6 text-sm text-slate-500 bg-slate-50 border border-slate-200 rounded-xl">
              ចុចប៊ូតុង <span className="font-semibold text-emerald-700">ស្តាប់សំឡេងដើម {selectedVoice?.name}</span> ឬ{" "}
              <span className="font-semibold text-blue-700">ស្តាប់អត្ថបទខាងលើ</span> ដើម្បីស្តាប់សាកល្បង។
            </div>
          )}
        </div>
      </div>

      {/* Right: Listening History & A/B Comparison */}
      <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900">
            ប្រវត្តិសំឡេងសាកល្បង ({clips.length})
          </h3>
          <span className="text-xs text-slate-500">Click any clip to replay</span>
        </div>

        <div className="divide-y divide-slate-100 max-h-[560px] overflow-y-auto">
          {clips.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No audio clips tested in this session yet.
            </div>
          ) : (
            clips.map((clip) => {
              const isCurrent = activeClip?.id === clip.id;
              return (
                <div
                  key={clip.id}
                  className={`p-4 flex items-start justify-between gap-3 transition-colors ${
                    isCurrent ? "bg-blue-50/60" : "hover:bg-slate-50"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setActiveClipId(clip.id)}
                    className="flex-1 min-w-0 text-left space-y-1"
                  >
                    <div className="flex items-center gap-2 text-xs">
                      <Play
                        className={`w-3.5 h-3.5 shrink-0 ${
                          isCurrent ? "text-blue-700" : "text-slate-400"
                        }`}
                      />
                      <span className="font-semibold text-slate-900">
                        {clip.voiceName}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="text-slate-500">{clip.presetLabel}</span>
                      <span className="text-slate-400">·</span>
                      <span className="font-mono text-slate-500 tabular-nums">
                        {clip.durationSec ? `${clip.durationSec.toFixed(1)}s` : clip.createdAt}
                      </span>
                    </div>
                    <p
                      className="text-xs text-slate-600 line-clamp-2 leading-relaxed"
                      style={{ fontFamily: "var(--font-khmer)" }}
                    >
                      {clip.text}
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleDeleteClip(clip.id)}
                    aria-label="Delete clip"
                    className="p-1.5 text-slate-400 hover:text-red-600 rounded shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
