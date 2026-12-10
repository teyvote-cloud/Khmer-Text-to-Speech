import React, { useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Download,
  Film,
  Image as ImageIcon,
  Loader2,
  Plus,
  Trash2,
  Upload,
  Volume2,
} from "lucide-react";
import {
  VOICE_PRESETS,
  type ApsaraVoice,
  type PresetKey,
  type StoryboardProject,
  type StoryboardScene,
} from "../data/unifiedCatalog";
import {
  buildSrtFromScenes,
  estimateSpeechDurationSec,
  normalizeKhmerText,
} from "../utils/khmerUtils";
import { synthesizeKhmerPreview } from "../utils/ttsClient";
import { KhmerAudioPlayer } from "./KhmerAudioPlayer";

interface StoryboardBuilderViewProps {
  project: StoryboardProject;
  onChangeProject: (next: StoryboardProject) => void;
  voices: ApsaraVoice[];
}

export const StoryboardBuilderView: React.FC<StoryboardBuilderViewProps> = ({
  project,
  onChangeProject,
  voices,
}) => {
  const [rightTab, setRightTab] = useState<"srt" | "json" | "cli">("srt");
  const [copiedRight, setCopiedRight] = useState(false);
  const [loadingSceneIdx, setLoadingSceneIdx] = useState<number | null>(null);
  const [activeAudioSceneIdx, setActiveAudioSceneIdx] = useState<number | null>(null);
  const [sceneAudioError, setSceneAudioError] = useState<string | null>(null);

  const srtContent = useMemo(
    () => buildSrtFromScenes(project.scenes),
    [project.scenes]
  );

  const totalDurationSec = useMemo(
    () =>
      project.scenes.reduce((sum, sc) => {
        const speech = sc.measuredDurationSec ?? estimateSpeechDurationSec(sc.text);
        return sum + speech + Math.max(0, sc.pause_ms) / 1000;
      }, 0),
    [project.scenes]
  );

  const cleanJsonContent = useMemo(() => {
    const clean = {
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
    return JSON.stringify(clean, null, 2);
  }, [project]);

  const pipelineCli = useMemo(() => {
    const cpuFlags = project.device === "cpu" ? " --no-optimize" : "";
    const burnFlag = project.burn_subtitles ? " --burn-subtitles" : "";
    return [
      `# Run full local Khmer Video + BGM + SRT Pipeline (0 API Cost)`,
      `python scripts/video_pipeline.py \\`,
      `  --storyboard examples/storyboard.json \\`,
      `  --model "${project.model}" \\`,
      `  --device ${project.device}${cpuFlags}${burnFlag} \\`,
      `  --output-dir build_video`,
      ``,
      `# Re-render video/BGM/SRT reusing existing WAVs (--skip-tts)`,
      `python scripts/video_pipeline.py \\`,
      `  --storyboard examples/storyboard.json \\`,
      `  --skip-tts${burnFlag} \\`,
      `  --output-dir build_video`,
    ].join("\n");
  }, [project.device, project.model, project.burn_subtitles]);

  const updateScene = (index: number, patch: Partial<StoryboardScene>) => {
    const nextScenes = project.scenes.map((s, idx) =>
      idx === index ? { ...s, ...patch } : s
    );
    onChangeProject({ ...project, scenes: nextScenes });
  };

  const addScene = () => {
    const idx = project.scenes.length + 1;
    const nextScene: StoryboardScene = {
      id: `scene_${String(idx).padStart(2, "0")}`,
      media: `assets/slide${idx}.png`,
      text: "សូមបញ្ចូលអត្ថបទភាសាខ្មែរសម្រាប់ឈុតនេះ។",
      voice: project.default_voice || "Sophon",
      preset: project.default_preset || "teacher",
      clone_mode: "continuation",
      pause_ms: 350,
      ken_burns: true,
    };
    onChangeProject({ ...project, scenes: [...project.scenes, nextScene] });
  };

  const moveScene = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= project.scenes.length) return;
    const copy = [...project.scenes];
    const [item] = copy.splice(index, 1);
    copy.splice(target, 0, item);
    onChangeProject({ ...project, scenes: copy });
  };

  const deleteScene = (index: number) => {
    const copy = project.scenes.filter((_, idx) => idx !== index);
    onChangeProject({ ...project, scenes: copy });
  };

  const handleAttachMedia = (index: number, file: File) => {
    const url = URL.createObjectURL(file);
    const isVideo = file.type.startsWith("video/");
    updateScene(index, {
      media: `assets/${file.name}`,
      localMediaUrl: url,
      localMediaType: isVideo ? "video" : "image",
      ken_burns: !isVideo,
    });
  };

  const handleListenScene = async (index: number) => {
    const scene = project.scenes[index];
    if (!scene || !scene.text.trim()) return;
    setLoadingSceneIdx(index);
    setSceneAudioError(null);
    try {
      const voiceObj = voices.find((v) => v.name === scene.voice);
      const { url } = await synthesizeKhmerPreview({
        text: normalizeKhmerText(scene.text),
        voice: voiceObj,
        preset: scene.preset,
      });
      if (scene.localAudioUrl) URL.revokeObjectURL(scene.localAudioUrl);
      updateScene(index, { localAudioUrl: url });
      setActiveAudioSceneIdx(index);
    } catch (err) {
      setSceneAudioError(
        err instanceof Error ? err.message : "Failed to synthesize scene audio."
      );
    } finally {
      setLoadingSceneIdx(null);
    }
  };

  const activeOutputText =
    rightTab === "srt"
      ? srtContent
      : rightTab === "json"
      ? cleanJsonContent
      : pipelineCli;

  const handleCopyOutput = async () => {
    await navigator.clipboard.writeText(activeOutputText);
    setCopiedRight(true);
    setTimeout(() => setCopiedRight(false), 1800);
  };

  const handleDownloadFile = (filename: string, content: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const activeAudioScene =
    activeAudioSceneIdx !== null ? project.scenes[activeAudioSceneIdx] : undefined;

  return (
    <div className="space-y-6">
      {/* Global Storyboard Config Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4">
          <div className="lg:col-span-2">
            <label className="block text-xs font-medium text-slate-600 mb-1">
              Project Title
            </label>
            <input
              type="text"
              value={project.title}
              onChange={(e) => onChangeProject({ ...project, title: e.target.value })}
              className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">
              Resolution
            </label>
            <select
              value={project.resolution}
              onChange={(e) =>
                onChangeProject({ ...project, resolution: e.target.value })
              }
              className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg tabular-nums"
            >
              <option value="1920x1080">1920x1080 (16:9 HD)</option>
              <option value="1080x1920">1080x1920 (9:16 Reel)</option>
              <option value="1280x720">1280x720 (720p)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">
              Local Compute Device
            </label>
            <select
              value={project.device}
              onChange={(e) =>
                onChangeProject({
                  ...project,
                  device: e.target.value as "auto" | "cuda" | "cpu",
                })
              }
              className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg"
            >
              <option value="auto">Auto (8GB+ GPU)</option>
              <option value="cuda">CUDA GPU</option>
              <option value="cpu">CPU / 4GB Fallback</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">
              FPS & Subtitles
            </label>
            <div className="flex items-center gap-2">
              <select
                value={project.fps}
                onChange={(e) =>
                  onChangeProject({ ...project, fps: Number(e.target.value) })
                }
                className="w-24 px-2.5 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg tabular-nums"
              >
                <option value={24}>24 fps</option>
                <option value={30}>30 fps</option>
                <option value={60}>60 fps</option>
              </select>
              <button
                type="button"
                onClick={() =>
                  onChangeProject({
                    ...project,
                    burn_subtitles: !project.burn_subtitles,
                  })
                }
                className={`flex-1 px-2.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                  project.burn_subtitles
                    ? "border-blue-600 bg-blue-50 text-blue-800"
                    : "border-slate-200 bg-slate-50 text-slate-600"
                }`}
              >
                {project.burn_subtitles ? "Burn SRT: On" : "Burn SRT: Off"}
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">
              BGM Track &amp; Volume
            </label>
            <div className="space-y-1.5">
              <input
                type="text"
                value={project.bgm_path}
                onChange={(e) =>
                  onChangeProject({ ...project, bgm_path: e.target.value })
                }
                placeholder="assets/bgm.mp3 (optional)"
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md"
              />
              <div className="flex items-center gap-2">
                <input
                  type="range"
                  min={0}
                  max={0.5}
                  step={0.02}
                  value={project.bgm_volume}
                  onChange={(e) =>
                    onChangeProject({
                      ...project,
                      bgm_volume: Number(e.target.value),
                    })
                  }
                  className="flex-1 accent-blue-700"
                />
                <span className="text-xs font-mono text-slate-600 tabular-nums w-10 text-right">
                  {Math.round(project.bgm_volume * 100)}%
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Main Split: Scene List (Left) & Live SRT/JSON/CLI Inspector (Right) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-7 space-y-4">
          <div className="flex items-center justify-between">
            <div className="text-sm font-semibold text-slate-900 tabular-nums">
              Scenes ({project.scenes.length}) · Total Est. Duration:{" "}
              {totalDurationSec.toFixed(1)}s
            </div>
            <button
              type="button"
              onClick={addScene}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Scene
            </button>
          </div>

          {activeAudioScene?.localAudioUrl && activeAudioSceneIdx !== null && (
            <KhmerAudioPlayer
              src={activeAudioScene.localAudioUrl}
              title={`${activeAudioScene.id} · ${activeAudioScene.voice}`}
              subtitle={activeAudioScene.text}
              downloadName={`${activeAudioScene.id}.wav`}
              autoPlay
              onDurationMeasured={(dur) =>
                updateScene(activeAudioSceneIdx, { measuredDurationSec: dur })
              }
              onError={(msg) => setSceneAudioError(msg)}
            />
          )}

          {sceneAudioError && (
            <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2">
              {sceneAudioError}
            </div>
          )}

          {project.scenes.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
              <p className="text-sm text-slate-600">
                Your storyboard has no scenes yet. Add a scene or send chunks from the
                Script Workbench.
              </p>
              <button
                type="button"
                onClick={addScene}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-blue-700 text-white rounded-lg hover:bg-blue-800"
              >
                <Plus className="w-3.5 h-3.5" />
                Create First Scene
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {project.scenes.map((scene, idx) => {
                const estDur =
                  scene.measuredDurationSec ?? estimateSpeechDurationSec(scene.text);
                return (
                  <div
                    key={`${scene.id}-${idx}`}
                    className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                      <div className="flex items-center gap-3">
                        <span className="text-xs font-mono font-semibold text-blue-700 tabular-nums">
                          {String(idx + 1).padStart(2, "0")}
                        </span>
                        <input
                          type="text"
                          value={scene.id}
                          onChange={(e) => updateScene(idx, { id: e.target.value })}
                          className="text-sm font-mono font-semibold text-slate-900 bg-slate-50 border border-slate-200 rounded px-2 py-0.5 w-32"
                        />
                        <span className="text-xs text-slate-500 tabular-nums">
                          {scene.measuredDurationSec ? "" : "~"}
                          {estDur.toFixed(1)}s speech + {scene.pause_ms}ms pause
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={loadingSceneIdx === idx}
                          onClick={() => handleListenScene(idx)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-slate-100 text-slate-700 rounded-md hover:bg-slate-200 disabled:opacity-50 whitespace-nowrap shrink-0"
                        >
                          {loadingSceneIdx === idx ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Volume2 className="w-3 h-3" />
                          )}
                          ស្តាប់
                        </button>
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => moveScene(idx, -1)}
                          aria-label="Move scene up"
                          className="p-1.5 text-slate-500 hover:text-slate-900 disabled:opacity-30 rounded"
                        >
                          <ArrowUp className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === project.scenes.length - 1}
                          onClick={() => moveScene(idx, 1)}
                          aria-label="Move scene down"
                          className="p-1.5 text-slate-500 hover:text-slate-900 disabled:opacity-30 rounded"
                        >
                          <ArrowDown className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteScene(idx)}
                          aria-label="Delete scene"
                          className="p-1.5 text-slate-400 hover:text-red-600 rounded"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
                      <div className="sm:col-span-4 space-y-2">
                        <div className="aspect-video bg-slate-100 border border-slate-200 rounded-lg overflow-hidden flex items-center justify-center">
                          {scene.localMediaUrl ? (
                            scene.localMediaType === "video" ? (
                              <video
                                src={scene.localMediaUrl}
                                controls
                                onError={() =>
                                  updateScene(idx, {
                                    localMediaUrl: undefined,
                                    localMediaType: undefined,
                                  })
                                }
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <img
                                src={scene.localMediaUrl}
                                alt={scene.id}
                                referrerPolicy="no-referrer"
                                onError={() =>
                                  updateScene(idx, {
                                    localMediaUrl: undefined,
                                    localMediaType: undefined,
                                  })
                                }
                                className="w-full h-full object-cover"
                              />
                            )
                          ) : (
                            <div className="text-center p-3 text-slate-400 space-y-1">
                              {scene.media.endsWith(".mp4") ? (
                                <Film className="w-5 h-5 mx-auto" />
                              ) : (
                                <ImageIcon className="w-5 h-5 mx-auto" />
                              )}
                              <div className="text-[11px] font-mono truncate max-w-[140px]">
                                {scene.media}
                              </div>
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            value={scene.media}
                            onChange={(e) =>
                              updateScene(idx, { media: e.target.value })
                            }
                            className="flex-1 min-w-0 px-2 py-1 text-xs font-mono bg-slate-50 border border-slate-200 rounded"
                          />
                          <label className="cursor-pointer inline-flex items-center gap-1 px-2 py-1 text-xs font-medium bg-slate-100 text-slate-700 rounded hover:bg-slate-200 shrink-0">
                            <Upload className="w-3 h-3" />
                            <input
                              type="file"
                              accept="image/*,video/*"
                              className="hidden"
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                if (f) handleAttachMedia(idx, f);
                                e.target.value = "";
                              }}
                            />
                          </label>
                        </div>
                      </div>

                      <div className="sm:col-span-8 space-y-3">
                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="text-xs font-medium text-slate-600">
                              Khmer / English Narration
                            </label>
                            <button
                              type="button"
                              onClick={() =>
                                updateScene(idx, {
                                  text: normalizeKhmerText(scene.text),
                                })
                              }
                              className="text-[11px] font-medium text-blue-700 hover:underline"
                            >
                              Normalize digits
                            </button>
                          </div>
                          <textarea
                            rows={2}
                            value={scene.text}
                            onChange={(e) =>
                              updateScene(idx, { text: e.target.value })
                            }
                            className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg"
                            style={{ fontFamily: "var(--font-khmer)" }}
                          />
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                          <div>
                            <label className="block text-[11px] text-slate-500 mb-1">
                              Voice Profile
                            </label>
                            <select
                              value={scene.voice}
                              onChange={(e) =>
                                updateScene(idx, { voice: e.target.value })
                              }
                              className="w-full px-2 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md"
                            >
                              {voices.map((v) => (
                                <option key={v.id} value={v.name}>
                                  {v.name} ({v.language === "Khmer" ? "KM" : "EN"})
                                </option>
                              ))}
                            </select>
                          </div>

                          <div>
                            <label className="block text-[11px] text-slate-500 mb-1">
                              Style Preset
                            </label>
                            <select
                              value={scene.preset}
                              onChange={(e) =>
                                updateScene(idx, {
                                  preset: e.target.value as PresetKey,
                                })
                              }
                              className="w-full px-2 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md"
                            >
                              {(Object.keys(VOICE_PRESETS) as PresetKey[]).map(
                                (k) => (
                                  <option key={k} value={k}>
                                    {VOICE_PRESETS[k].label}
                                  </option>
                                )
                              )}
                            </select>
                          </div>

                          <div>
                            <label className="block text-[11px] text-slate-500 mb-1">
                              Clone Mode
                            </label>
                            <select
                              value={scene.clone_mode}
                              onChange={(e) =>
                                updateScene(idx, {
                                  clone_mode: e.target.value as
                                    | "continuation"
                                    | "zeroshot"
                                    | "style_only",
                                })
                              }
                              className="w-full px-2 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md"
                            >
                              <option value="continuation">Clone + RefText</option>
                              <option value="zeroshot">Zero-Shot WAV</option>
                              <option value="style_only">Style Only</option>
                            </select>
                          </div>

                          <div className="flex flex-col justify-between">
                            <div>
                              <label className="block text-[11px] text-slate-500 mb-1">
                                Pause (ms)
                              </label>
                              <input
                                type="number"
                                min={0}
                                max={3000}
                                step={50}
                                value={scene.pause_ms}
                                onChange={(e) =>
                                  updateScene(idx, {
                                    pause_ms: Number(e.target.value),
                                  })
                                }
                                className="w-full px-2 py-1 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md tabular-nums"
                              />
                            </div>
                            <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer mt-1.5">
                              <input
                                type="checkbox"
                                checked={scene.ken_burns}
                                onChange={(e) =>
                                  updateScene(idx, {
                                    ken_burns: e.target.checked,
                                  })
                                }
                                className="accent-blue-700"
                              />
                              Ken Burns
                            </label>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Live SRT, Storyboard JSON, and CLI Inspector */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden sticky top-6">
          <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setRightTab("srt")}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  rightTab === "srt"
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                subtitles.srt
              </button>
              <button
                type="button"
                onClick={() => setRightTab("json")}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  rightTab === "json"
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                storyboard.json
              </button>
              <button
                type="button"
                onClick={() => setRightTab("cli")}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  rightTab === "cli"
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Pipeline CLI
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleCopyOutput}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-slate-100 text-slate-700 rounded-md hover:bg-slate-200 whitespace-nowrap shrink-0"
              >
                {copiedRight ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedRight ? "Copied" : "Copy"}
              </button>
              {rightTab !== "cli" && (
                <button
                  type="button"
                  onClick={() =>
                    handleDownloadFile(
                      rightTab === "srt" ? "subtitles.srt" : "storyboard.json",
                      activeOutputText,
                      rightTab === "srt"
                        ? "text/plain;charset=utf-8"
                        : "application/json;charset=utf-8"
                    )
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium border border-slate-200 text-slate-700 rounded-md hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  Save
                </button>
              )}
            </div>
          </div>

          <pre className="p-4 bg-slate-950 text-slate-100 text-xs font-mono leading-relaxed max-h-[540px] overflow-auto">
            {activeOutputText}
          </pre>
        </div>
      </div>
    </div>
  );
};

