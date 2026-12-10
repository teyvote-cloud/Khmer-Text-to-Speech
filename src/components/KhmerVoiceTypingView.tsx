import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { User } from "firebase/auth";
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  FilePlus2,
  FileText,
  Film,
  FolderOpen,
  History,
  Languages,
  Link2,
  LogOut,
  Mic,
  MicOff,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Split,
  Trash2,
  Upload,
  Users,
  Volume2,
} from "lucide-react";
import type { ApsaraVoice } from "../data/unifiedCatalog";
import {
  clearCachedToken,
  getAccessToken,
  googleSignIn,
  initAuth,
  logout,
} from "../services/googleAuth";
import {
  appendTextToGoogleDoc,
  createGoogleDoc,
  type DriveDocItem,
  extractDocIdFromInput,
  getGoogleDoc,
  GoogleApiAuthError,
  listRecentGoogleDocs,
  type LoadedGoogleDoc,
  replaceGoogleDocContent,
} from "../services/googleDocs";
import {
  type ActiveSpeechSession,
  analyzeSpeakersInAudioBlob,
  analyzeSpeakersInMediaFile,
  formatDiarizedScript,
  formatDiarizedSrt,
  formatTimestampSec,
  isBrowserSpeechSupported,
  polishKhmerText,
  type SpeakerSegment,
  type SpeechEngineMode,
  type SpeechLanguageMode,
  startBrowserKhmerSpeech,
  startGeminiLiveSpeech,
  startWavClipRecorder,
  TARGET_TRANSLATION_LANGUAGES,
  transcribeAudioBlobDetailed,
  transcribeMediaFileDetailed,
  type TranslatedOutputItem,
  translateSpeakerSegments,
  translateTranscriptMultilingual,
  type WavClipRecorder,
} from "../services/khmerSpeech";
import {
  appendKhmerSegment,
  countKhmerWordsAndChars,
  KHMER_VOICE_COMMANDS,
  processKhmerVoiceText,
} from "../utils/khmerVoiceCommands";
import {
  buildSpeakerTranslationFilename,
  buildTranslationSubtitleFilename,
  formatSpeakerTranslationsSubtitle,
  formatSpeakerTranslationsTxt,
  formatTranslatedItemsSubtitle,
  hasTranslatedSpeakerSegments,
  type SpeakerTranslationExportMode,
  type SubtitleExportFormat,
} from "../utils/speakerBridge";
import { ConfirmDialog } from "./ConfirmDialog";
import { GoogleSignInButton } from "./GoogleSignInButton";
import { LiveAudioMeter } from "./LiveAudioMeter";

type VoiceTypingSubTab = "studio" | "docs" | "commands" | "history";

interface SavedDraft {
  id: string;
  title: string;
  content: string;
  updatedAt: string;
  googleDocId?: string;
}

interface PendingConfirmAction {
  type:
    | "append-doc"
    | "replace-doc"
    | "enable-autosync"
    | "clear-editor"
    | "delete-draft";
  title: string;
  description: string;
  previewText?: string;
  confirmLabel: string;
  tone: "primary" | "danger";
  payload?: string;
}

interface KhmerVoiceTypingViewProps {
  voices: ApsaraVoice[];
  incomingText?: string;
  onSendToTts: (text: string) => void;
  onSendToScriptNormalizer: (text: string) => void;
  onExportSpeakersToStoryboard: (
    segments: SpeakerSegment[],
    langView: string
  ) => void;
}

const DRAFT_STORAGE_KEY = "apsaravox_sorsap_current_draft_v1";
const HISTORY_STORAGE_KEY = "apsaravox_sorsap_draft_history_v1";

const QUICK_PUNCTUATION = [
  { label: "។", value: "។ ", title: "សញ្ញាខណ្ឌ" },
  { label: "ៗ", value: "ៗ", title: "លេខទោ" },
  { label: "?", value: "? ", title: "សញ្ញាសួរ" },
  { label: "!", value: "! ", title: "សញ្ញាឧទាន" },
  { label: "«»", value: "«»", title: "សញ្ញាអញ្ញប្រកាស" },
  { label: "↵", value: "\n", title: "ចុះបន្ទាត់ថ្មី" },
];

function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function formatIsoDate(iso?: string): string {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("km-KH", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 16).replace("T", " ");
  }
}

export const KhmerVoiceTypingView: React.FC<KhmerVoiceTypingViewProps> = ({
  incomingText,
  onSendToTts,
  onSendToScriptNormalizer,
  onExportSpeakersToStoryboard,
}) => {
  const browserSupported = useMemo(() => isBrowserSpeechSupported(), []);
  const [activeTab, setActiveTab] = useState<VoiceTypingSubTab>("studio");

  // Editor state
  const [docTitle, setDocTitle] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(DRAFT_STORAGE_KEY);
      if (saved) return JSON.parse(saved).title || "ឯកសារសំឡេងខ្មែរ";
    } catch {
      // ignore
    }
    return "ឯកសារសំឡេងខ្មែរ";
  });

  const [text, setText] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(DRAFT_STORAGE_KEY);
      if (saved) return JSON.parse(saved).content || "";
    } catch {
      // ignore
    }
    return "";
  });

  const [undoStack, setUndoStack] = useState<string[]>([]);
  const [interimText, setInterimText] = useState("");

  useEffect(() => {
    if (incomingText && incomingText.trim()) {
      setText(incomingText);
      setActiveTab("studio");
    }
  }, [incomingText]);

  // Speech engine state
  const [engineMode, setEngineMode] = useState<SpeechEngineMode>(() =>
    browserSupported ? "browser" : "gemini-live"
  );
  const [languageMode, setLanguageMode] =
    useState<SpeechLanguageMode>("translate-km");
  const [enableVoiceCommands, setEnableVoiceCommands] = useState(true);
  const [autoSpacePhrases, setAutoSpacePhrases] = useState(true);
  const [listenStatus, setListenStatus] = useState<
    "stopped" | "connecting" | "listening"
  >("stopped");
  const [audioLevel, setAudioLevel] = useState(0);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [speechError, setSpeechError] = useState<string | null>(null);
  const [speechErrorSource, setSpeechErrorSource] = useState<
    "dictation" | "ai" | null
  >(null);

  // Audio clip / file transcription state
  const [isRecordingClip, setIsRecordingClip] = useState(false);
  const [isTranscribingClip, setIsTranscribingClip] = useState(false);
  const [mediaProgress, setMediaProgress] = useState<string | null>(null);
  const [isPolishing, setIsPolishing] = useState(false);

  // Multilingual translation state
  const [selectedTargetLangs, setSelectedTargetLangs] = useState<string[]>([
    "km",
    "en",
    "zh",
    "vi",
  ]);
  const [autoTranslateUpload, setAutoTranslateUpload] = useState(true);
  const [isTranslating, setIsTranslating] = useState(false);
  const [translations, setTranslations] = useState<TranslatedOutputItem[]>([]);
  const [copiedLangCode, setCopiedLangCode] = useState<string | null>(null);

  // Speaker diarization (Male / Female by phrase & second) state
  const [autoAnalyzeSpeakers, setAutoAnalyzeSpeakers] = useState(false);
  const [isAnalyzingSpeakers, setIsAnalyzingSpeakers] = useState(false);
  const [isTranslatingSpeakers, setIsTranslatingSpeakers] = useState(false);
  const [speakerProgress, setSpeakerProgress] = useState<string | null>(null);
  const [speakerSegments, setSpeakerSegments] = useState<SpeakerSegment[]>([]);
  const [speakerFilter, setSpeakerFilter] = useState<"all" | "male" | "female">(
    "all"
  );
  const [speakerLangView, setSpeakerLangView] = useState<string>("all");
  const [lastMediaSource, setLastMediaSource] = useState<{
    blob: Blob;
    name: string;
  } | null>(null);
  const [mediaPreviewUrl, setMediaPreviewUrl] = useState<string | null>(null);
  const [activePlayingSegId, setActivePlayingSegId] = useState<string | null>(
    null
  );
  const [copiedDiarized, setCopiedDiarized] = useState(false);

  // Google Auth & Docs state
  const [user, setUser] = useState<User | null>(null);
  const [needsAuth, setNeedsAuth] = useState(true);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [recentDocs, setRecentDocs] = useState<DriveDocItem[]>([]);
  const [docsLoading, setDocsLoading] = useState(false);
  const [docSearchQuery, setDocSearchQuery] = useState("");
  const [connectedDoc, setConnectedDoc] = useState<LoadedGoogleDoc | null>(
    null
  );
  const [newDocTitle, setNewDocTitle] = useState("");
  const [docUrlInput, setDocUrlInput] = useState("");
  const [autoSyncToDoc, setAutoSyncToDoc] = useState(false);
  const [isSyncingDoc, setIsSyncingDoc] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [syncedCharLength, setSyncedCharLength] = useState(0);
  const [docsError, setDocsError] = useState<string | null>(null);

  const [copiedFeedback, setCopiedFeedback] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  // Local draft history
  const [drafts, setDrafts] = useState<SavedDraft[]>(() => {
    try {
      const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
      return raw ? (JSON.parse(raw) as SavedDraft[]) : [];
    } catch {
      return [];
    }
  });

  // Explicit confirmation dialog state
  const [confirmState, setConfirmState] =
    useState<PendingConfirmAction | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  // Mutable refs for live callbacks
  const activeSessionRef = useRef<ActiveSpeechSession | null>(null);
  const wavRecorderRef = useRef<WavClipRecorder | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const speakerFileInputRef = useRef<HTMLInputElement | null>(null);
  const translateSpeakerFileInputRef = useRef<HTMLInputElement | null>(null);
  const audioPlayerRef = useRef<HTMLAudioElement | null>(null);
  const segmentStopTimeRef = useRef<number | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const textRef = useRef(text);
  textRef.current = text;
  const engineModeRef = useRef(engineMode);
  engineModeRef.current = engineMode;
  const languageModeRef = useRef(languageMode);
  languageModeRef.current = languageMode;
  const enableCommandsRef = useRef(enableVoiceCommands);
  enableCommandsRef.current = enableVoiceCommands;
  const autoSpaceRef = useRef(autoSpacePhrases);
  autoSpaceRef.current = autoSpacePhrases;
  const autoSyncRef = useRef(autoSyncToDoc);
  autoSyncRef.current = autoSyncToDoc;
  const connectedDocRef = useRef(connectedDoc);
  connectedDocRef.current = connectedDoc;
  const docSyncChainRef = useRef<Promise<void>>(Promise.resolve());

  const stats = useMemo(() => countKhmerWordsAndChars(text), [text]);

  useEffect(() => {
    return () => {
      activeSessionRef.current?.stop();
      wavRecorderRef.current?.cancel();
      if (mediaPreviewUrl && mediaPreviewUrl.startsWith("blob:")) {
        URL.revokeObjectURL(mediaPreviewUrl);
      }
    };
  }, [mediaPreviewUrl]);

  useEffect(() => {
    try {
      localStorage.setItem(
        DRAFT_STORAGE_KEY,
        JSON.stringify({
          title: docTitle,
          content: text,
          updatedAt: new Date().toISOString(),
        })
      );
    } catch {
      // ignore
    }
  }, [docTitle, text]);

  useEffect(() => {
    try {
      localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(drafts));
    } catch {
      // ignore
    }
  }, [drafts]);

  useEffect(() => {
    if (listenStatus !== "listening") return;
    const id = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(id);
  }, [listenStatus]);

  useEffect(() => {
    if (!statusNotice) return;
    const t = window.setTimeout(() => setStatusNotice(null), 4000);
    return () => clearTimeout(t);
  }, [statusNotice]);

  const refreshRecentDocs = useCallback(async (tokenOverride?: string) => {
    const token = tokenOverride ?? getAccessToken();
    if (!token) {
      setNeedsAuth(true);
      return;
    }
    setDocsLoading(true);
    setDocsError(null);
    try {
      const files = await listRecentGoogleDocs(token);
      setRecentDocs(files);
    } catch (err) {
      if (err instanceof GoogleApiAuthError) {
        clearCachedToken();
        setNeedsAuth(true);
        setAutoSyncToDoc(false);
      }
      setDocsError(
        err instanceof Error
          ? err.message
          : "មិនអាចទាញបញ្ជី Google Docs បានទេ។"
      );
    } finally {
      setDocsLoading(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = initAuth(
      (authedUser, token) => {
        setUser(authedUser);
        setNeedsAuth(false);
        void refreshRecentDocs(token);
      },
      (maybeUser) => {
        setUser(maybeUser);
        setNeedsAuth(true);
        setAutoSyncToDoc(false);
      }
    );
    return () => unsubscribe();
  }, [refreshRecentDocs]);

  const handleGoogleLogin = async () => {
    setIsLoggingIn(true);
    setDocsError(null);
    try {
      const result = await googleSignIn();
      setUser(result.user);
      setNeedsAuth(false);
      setStatusNotice("បានភ្ជាប់គណនី Google ដោយជោគជ័យ។");
      await refreshRecentDocs(result.accessToken);
    } catch (err) {
      setDocsError(
        err instanceof Error
          ? err.message
          : "ការចុះឈ្មោះចូល Google មិនបានជោគជ័យទេ។"
      );
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleGoogleLogout = async () => {
    await logout();
    setUser(null);
    setNeedsAuth(true);
    setConnectedDoc(null);
    setRecentDocs([]);
    setAutoSyncToDoc(false);
    setStatusNotice("បានចាកចេញពីគណនី Google រួចរាល់។");
  };

  const enqueueDocAppend = useCallback((segmentToAppend: string) => {
    const targetDoc = connectedDocRef.current;
    const token = getAccessToken();
    if (!targetDoc || !token || !segmentToAppend) return;

    docSyncChainRef.current = docSyncChainRef.current
      .then(async () => {
        setIsSyncingDoc(true);
        await appendTextToGoogleDoc(
          token,
          targetDoc.documentId,
          segmentToAppend
        );
        setLastSyncedAt(new Date().toISOString());
        setSyncedCharLength((prev) => prev + segmentToAppend.length);
      })
      .catch((err) => {
        if (err instanceof GoogleApiAuthError) {
          clearCachedToken();
          setNeedsAuth(true);
          setAutoSyncToDoc(false);
        }
        setDocsError(
          err instanceof Error
            ? err.message
            : "មិនអាចបញ្ជូនអត្ថបទទៅ Google Doc បានទេ។"
        );
      })
      .finally(() => {
        setIsSyncingDoc(false);
      });
  }, []);

  const handleFinalTranscript = useCallback(
    (rawSpoken: string) => {
      const processed = processKhmerVoiceText(
        rawSpoken,
        enableCommandsRef.current
      );

      if (processed.action === "undo") {
        setUndoStack((prev) => {
          if (prev.length === 0) return prev;
          const previousText = prev[prev.length - 1];
          setText(previousText);
          return prev.slice(0, -1);
        });
        return;
      }

      if (!processed.text) return;

      const currentText = textRef.current;
      const nextText = appendKhmerSegment(
        currentText,
        processed.text,
        autoSpaceRef.current
      );
      const addedDelta = nextText.slice(currentText.length);

      setUndoStack((prev) => [...prev.slice(-29), currentText]);
      setText(nextText);

      if (autoSyncRef.current && connectedDocRef.current && addedDelta) {
        enqueueDocAppend(addedDelta);
      }
    },
    [enqueueDocAppend]
  );

  const stopLiveDictation = useCallback(() => {
    if (activeSessionRef.current) {
      activeSessionRef.current.stop();
      activeSessionRef.current = null;
    }
    setListenStatus("stopped");
    setInterimText("");
    setAudioLevel(0);
  }, []);

  const toggleLiveDictation = () => {
    if (listenStatus !== "stopped") {
      stopLiveDictation();
      return;
    }

    setSpeechError(null);
    setSpeechErrorSource(null);
    setElapsedSeconds(0);

    const callbacks = {
      onInterim: (interim: string) => setInterimText(interim),
      onFinal: (spokenText: string) => {
        if (
          engineModeRef.current === "browser" &&
          languageModeRef.current === "translate-km"
        ) {
          const trimmed = spokenText.trim();
          if (!trimmed) return;
          void translateTranscriptMultilingual(trimmed, ["km"])
            .then((res) => {
              const kmText = res[0]?.translatedText?.trim() || trimmed;
              handleFinalTranscript(kmText);
            })
            .catch(() => {
              handleFinalTranscript(trimmed);
            });
          return;
        }
        handleFinalTranscript(spokenText);
      },
      onStatusChange: (status: "connecting" | "listening" | "stopped") =>
        setListenStatus(status),
      onAudioLevel: (lvl: number) => setAudioLevel(lvl),
      onError: (msg: string) => {
        setSpeechError(msg);
        setSpeechErrorSource("dictation");
      },
    };

    if (engineMode === "browser") {
      activeSessionRef.current = startBrowserKhmerSpeech(
        languageMode,
        callbacks
      );
    } else {
      activeSessionRef.current = startGeminiLiveSpeech(
        languageMode,
        callbacks
      );
    }
  };

  const handleSelectEngine = (mode: SpeechEngineMode) => {
    if (listenStatus !== "stopped") stopLiveDictation();
    setSpeechError(null);
    setSpeechErrorSource(null);
    setEngineMode(mode);
  };

  const attachMediaPreview = useCallback((blob: Blob, name: string) => {
    setLastMediaSource({ blob, name });
    setMediaPreviewUrl((prev) => {
      if (prev && prev.startsWith("blob:")) URL.revokeObjectURL(prev);
      return URL.createObjectURL(blob);
    });
  }, []);

  const toggleTargetLang = (code: string) => {
    setSelectedTargetLangs((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  };

  const runMultilingualTranslation = useCallback(
    async (sourceText: string, langsOverride?: string[]) => {
      const trimmed = sourceText.trim();
      const langs = langsOverride ?? selectedTargetLangs;
      if (!trimmed || langs.length === 0) return;

      setSpeechError(null);
      setSpeechErrorSource(null);
      setIsTranslating(true);
      try {
        const result = await translateTranscriptMultilingual(trimmed, langs);
        setTranslations(result);
        setStatusNotice(`បានបកប្រែទៅ ${result.length} ភាសារួចរាល់។`);
      } catch (err) {
        setSpeechError(
          err instanceof Error
            ? err.message
            : "មិនអាចបកប្រែអត្ថបទទៅច្រើនភាសាបានទេ។"
        );
        setSpeechErrorSource("ai");
      } finally {
        setIsTranslating(false);
      }
    },
    [selectedTargetLangs]
  );

  const handleCopyTranslation = async (code: string, value: string) => {
    await navigator.clipboard.writeText(value);
    setCopiedLangCode(code);
    window.setTimeout(() => setCopiedLangCode(null), 1800);
  };

  const downloadTextFile = useCallback((filename: string, content: string) => {
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }, []);

  const translationLangLabels = useMemo(
    () =>
      Object.fromEntries(
        TARGET_TRANSLATION_LANGUAGES.map((l) => [
          l.code,
          `${l.labelKh} (${l.nativeLabel})`,
        ])
      ),
    []
  );

  const handleDownloadTranslations = () => {
    if (translations.length === 0) return;
    const sections = [
      `=== អត្ថបទដើម (${docTitle}) ===\n${text}`,
      ...translations.map((t) => {
        const label = translationLangLabels[t.code] || t.languageName;
        return `=== ${label} ===\n${t.translatedText}`;
      }),
    ];
    downloadTextFile(
      `${docTitle || "khmer-translations"}-multilingual.txt`,
      sections.join("\n\n")
    );
  };

  const handleDownloadTranslationsSubtitle = (
    format: SubtitleExportFormat,
    singleItem?: TranslatedOutputItem
  ) => {
    const itemsToExport = singleItem ? [singleItem] : translations;
    if (itemsToExport.length === 0) return;

    const targetCode = singleItem
      ? singleItem.code
      : itemsToExport.length === 1
      ? itemsToExport[0].code
      : "all";

    let content = "";
    if (
      speakerSegments.length > 0 &&
      hasTranslatedSpeakerSegments(speakerSegments) &&
      (targetCode === "all" ||
        speakerSegments.some((s) => Boolean(s.translations?.[targetCode]?.trim())))
    ) {
      const filtered = speakerSegments.filter((s) =>
        speakerFilter === "all" ? true : s.gender === speakerFilter
      );
      if (filtered.length > 0) {
        content = formatSpeakerTranslationsSubtitle(filtered, {
          format,
          langView: targetCode,
          languageLabels: translationLangLabels,
        });
      }
    }

    if (!content.trim()) {
      content = formatTranslatedItemsSubtitle(itemsToExport, {
        format,
        languageLabels: translationLangLabels,
      });
    }

    if (!content.trim()) return;
    downloadTextFile(
      buildTranslationSubtitleFilename(docTitle, targetCode, format),
      content
    );
    setStatusNotice(
      `បានទាញយកអត្ថបទបកប្រែជា .${format.toUpperCase()} រួចរាល់។`
    );
  };

  const syncCombinedTranslationsFromSegments = useCallback(
    (segs: SpeakerSegment[], langs: string[]) => {
      const items: TranslatedOutputItem[] = langs
        .map((code) => {
          const meta = TARGET_TRANSLATION_LANGUAGES.find(
            (l) => l.code === code
          );
          const joined = segs
            .map((s) => s.translations?.[code] || "")
            .filter(Boolean)
            .join(" ");
          return {
            code,
            languageName: meta?.nativeLabel || code,
            translatedText: joined,
          };
        })
        .filter((item) => item.translatedText.length > 0);
      if (items.length > 0) {
        setTranslations(items);
      }
    },
    []
  );

  const runTranslateExistingSpeakerSegments = useCallback(
    async (segsOverride?: SpeakerSegment[]) => {
      const targetSegs = segsOverride ?? speakerSegments;
      if (targetSegs.length === 0) return;
      if (selectedTargetLangs.length === 0) {
        setSpeechError("សូមជ្រើសរើសយ៉ាងហោចណាស់ ១ ភាសាសម្រាប់បកប្រែ។");
        return;
      }

      setSpeechError(null);
      setSpeechErrorSource(null);
      setIsTranslatingSpeakers(true);
      setSpeakerProgress("កំពុងបកប្រែឃ្លាតួអង្គទៅច្រើនភាសា...");
      try {
        const translatedSegs = await translateSpeakerSegments(
          targetSegs,
          selectedTargetLangs,
          (stage) => setSpeakerProgress(stage)
        );
        setSpeakerSegments(translatedSegs);
        setSpeakerLangView("all");
        syncCombinedTranslationsFromSegments(
          translatedSegs,
          selectedTargetLangs
        );
        setStatusNotice(
          `បានបកប្រែឃ្លាសំឡេងតួអង្គទាំង ${translatedSegs.length} ទៅ ${selectedTargetLangs.length} ភាសារួចរាល់។`
        );
      } catch (err) {
        setSpeechError(
          err instanceof Error
            ? err.message
            : "មិនអាចបកប្រែឃ្លាសំឡេងតួអង្គបានទេ។"
        );
        setSpeechErrorSource("ai");
      } finally {
        setIsTranslatingSpeakers(false);
        setSpeakerProgress(null);
      }
    },
    [
      speakerSegments,
      selectedTargetLangs,
      syncCombinedTranslationsFromSegments,
    ]
  );

  const runSpeakerAnalysisOnSource = useCallback(
    async (
      sourceBlob: Blob,
      labelName: string,
      translateToKhmerOverride = false
    ) => {
      const shouldTranslateKm =
        translateToKhmerOverride || languageMode === "translate-km";
      const effectiveMode: SpeechLanguageMode = shouldTranslateKm
        ? "translate-km"
        : languageMode;

      setSpeechError(null);
      setSpeechErrorSource(null);
      setIsAnalyzingSpeakers(true);
      setSpeakerProgress(
        shouldTranslateKm
          ? "កំពុងវិភាគ និងបកប្រែសំឡេងដើម → ខ្មែរ..."
          : "កំពុងវិភាគសំឡេង ប្រុស / ស្រី..."
      );
      try {
        let segs =
          sourceBlob instanceof File
            ? await analyzeSpeakersInMediaFile(
                sourceBlob,
                effectiveMode,
                (stage) => setSpeakerProgress(stage),
                shouldTranslateKm
              )
            : await analyzeSpeakersInAudioBlob(
                sourceBlob,
                effectiveMode,
                0,
                shouldTranslateKm
              );

        setSpeakerFilter("all");
        if (!textRef.current.trim() && segs.length > 0) {
          const combined = segs
            .map((s) =>
              shouldTranslateKm ? s.translations?.km || s.text : s.text
            )
            .join(" ")
            .trim();
          if (combined) {
            setUndoStack((prev) => [...prev.slice(-29), textRef.current]);
            setText(combined);
          }
        }

        const extraLangs = shouldTranslateKm
          ? selectedTargetLangs.filter((c) => c !== "km")
          : selectedTargetLangs;

        if (segs.length > 0 && autoTranslateUpload && extraLangs.length > 0) {
          setSpeakerProgress("កំពុងបកប្រែឃ្លាតួអង្គដោយស្វ័យប្រវត្តិ...");
          segs = await translateSpeakerSegments(
            segs,
            extraLangs,
            (stage) => setSpeakerProgress(stage)
          );
          const syncedLangs = shouldTranslateKm
            ? Array.from(new Set(["km", ...extraLangs]))
            : extraLangs;
          setSpeakerLangView("all");
          syncCombinedTranslationsFromSegments(segs, syncedLangs);
          setStatusNotice(
            shouldTranslateKm
              ? `បានបកប្រែសំឡេងដើម (${segs.length} ឃ្លា) ទៅជាភាសាខ្មែរ និង ${extraLangs.length} ភាសាទៀតរួចរាល់។`
              : `បានវិភាគឃ្លា ${segs.length} តួអង្គ និងបកប្រែទៅ ${extraLangs.length} ភាសាដោយស្វ័យប្រវត្តិ។`
          );
        } else if (
          shouldTranslateKm &&
          segs.some((s) => Boolean(s.translations?.km?.trim()))
        ) {
          setSpeakerLangView("all");
          syncCombinedTranslationsFromSegments(segs, ["km"]);
          setStatusNotice(
            `បានបកប្រែសំឡេងដើម (${segs.length} ឃ្លា) ពី "${labelName}" ទៅជាភាសាខ្មែររួចរាល់។`
          );
        } else {
          setStatusNotice(
            `បានវិភាគឃ្លា ${segs.length} តួអង្គពី "${labelName}" រួចរាល់។`
          );
        }
        setSpeakerSegments(segs);
      } catch (err) {
        setSpeechError(
          err instanceof Error
            ? err.message
            : "មិនអាចវិភាគសំឡេង ប្រុស / ស្រី បានទេ។"
        );
        setSpeechErrorSource("ai");
      } finally {
        setIsAnalyzingSpeakers(false);
        setSpeakerProgress(null);
      }
    },
    [
      languageMode,
      autoTranslateUpload,
      selectedTargetLangs,
      syncCombinedTranslationsFromSegments,
    ]
  );

  const handleToggleClipRecord = async () => {
    if (isRecordingClip && wavRecorderRef.current) {
      setIsRecordingClip(false);
      setIsTranscribingClip(true);
      setSpeechError(null);
      setSpeechErrorSource(null);
      try {
        const wavBlob = await wavRecorderRef.current.stopAndBuildWav();
        wavRecorderRef.current = null;
        if (!wavBlob) {
          setSpeechError("សំឡេងខ្លីពេក។ សូមនិយាយយ៉ាងតិច ១ វិនាទី រួចចុចឈប់។");
          setSpeechErrorSource("ai");
          return;
        }
        attachMediaPreview(wavBlob, "ថតសំឡេងផ្ទាល់ (.wav)");

        if (autoAnalyzeSpeakers) {
          await runSpeakerAnalysisOnSource(
            wavBlob,
            "ថតសំឡេងផ្ទាល់ (.wav)",
            languageMode === "translate-km"
          );
          return;
        }

        const res = await transcribeAudioBlobDetailed(wavBlob, languageMode);
        const transcript = res.transcript;
        if (transcript) {
          handleFinalTranscript(transcript);
          if (languageMode === "translate-km") {
            const kmItem: TranslatedOutputItem = {
              code: "km",
              languageName: "អក្សរខ្មែរ",
              translatedText: transcript,
            };
            const extraLangs = autoTranslateUpload
              ? selectedTargetLangs.filter((c) => c !== "km")
              : [];
            if (extraLangs.length > 0) {
              const extra = await translateTranscriptMultilingual(
                transcript,
                extraLangs
              );
              setTranslations([kmItem, ...extra]);
            } else {
              setTranslations([kmItem]);
            }
            setStatusNotice(
              res.detectedLanguage
                ? `បានបកប្រែសំឡេងដើម (${res.detectedLanguage}) ទៅជាភាសាខ្មែររួចរាល់។`
                : "បានបកប្រែសំឡេងដើមទៅជាភាសាខ្មែររួចរាល់។"
            );
          } else {
            if (autoTranslateUpload && selectedTargetLangs.length > 0) {
              await runMultilingualTranslation(transcript, selectedTargetLangs);
            }
            setStatusNotice("បានបម្លែងសំឡេងថតទុកជាអក្សរខ្មែររួចរាល់។");
          }
        } else {
          setSpeechError("មិនមានអត្ថបទត្រូវបានរកឃើញក្នុងសំឡេងនេះទេ។");
          setSpeechErrorSource("ai");
        }
      } catch (err) {
        setSpeechError(
          err instanceof Error ? err.message : "មិនអាចបម្លែងសំឡេងថតទុកបានទេ។"
        );
        setSpeechErrorSource("ai");
      } finally {
        setIsTranscribingClip(false);
      }
      return;
    }

    if (listenStatus !== "stopped") stopLiveDictation();

    setSpeechError(null);
    setSpeechErrorSource(null);
    try {
      const recorder = await startWavClipRecorder();
      wavRecorderRef.current = recorder;
      setIsRecordingClip(true);
    } catch (err) {
      setSpeechError(
        err instanceof Error
          ? `មិនអាចបើកមីក្រូហ្វូនបានទេ៖ ${err.message}`
          : "សូមអនុញ្ញាតឱ្យកម្មវិធីប្រើប្រាស់មីក្រូហ្វូនជាមុនសិន។"
      );
      setSpeechErrorSource("dictation");
    }
  };

  const handleUploadAudioFile = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size < 128) {
      setSpeechError("ឯកសារនេះទទេ ឬមានទំហំតូចពេកមិនអាចបម្លែងបានទេ។");
      return;
    }

    attachMediaPreview(file, file.name);
    setSpeechError(null);
    setSpeechErrorSource(null);
    setIsTranscribingClip(true);
    setMediaProgress("កំពុងអានឯកសារ...");

    const isTranslateKmMode = languageMode === "translate-km";
    let detectedLangLabel: string | undefined;

    try {
      let transcript = "";
      if (autoAnalyzeSpeakers) {
        let segs = await analyzeSpeakersInMediaFile(
          file,
          languageMode,
          (stage) => setMediaProgress(stage),
          isTranslateKmMode
        );
        setSpeakerFilter("all");
        transcript = segs
          .map((s) =>
            isTranslateKmMode ? s.translations?.km || s.text : s.text
          )
          .join(" ")
          .trim();

        const extraLangs = isTranslateKmMode
          ? selectedTargetLangs.filter((c) => c !== "km")
          : selectedTargetLangs;

        if (segs.length > 0 && autoTranslateUpload && extraLangs.length > 0) {
          setMediaProgress("កំពុងបកប្រែឃ្លាតួអង្គទៅច្រើនភាសា...");
          segs = await translateSpeakerSegments(
            segs,
            extraLangs,
            (stage) => setMediaProgress(stage)
          );
          const syncedLangs = isTranslateKmMode
            ? Array.from(new Set(["km", ...extraLangs]))
            : extraLangs;
          setSpeakerLangView("all");
          syncCombinedTranslationsFromSegments(segs, syncedLangs);
        } else if (
          isTranslateKmMode &&
          segs.some((s) => Boolean(s.translations?.km?.trim()))
        ) {
          setSpeakerLangView("all");
          syncCombinedTranslationsFromSegments(segs, ["km"]);
        }
        setSpeakerSegments(segs);
      } else {
        const res = await transcribeMediaFileDetailed(
          file,
          languageMode,
          (stage) => setMediaProgress(stage)
        );
        transcript = res.transcript;
        detectedLangLabel = res.detectedLanguage;
      }

      if (transcript) {
        handleFinalTranscript(transcript);
        if (!autoAnalyzeSpeakers && isTranslateKmMode) {
          const kmItem: TranslatedOutputItem = {
            code: "km",
            languageName: "អក្សរខ្មែរ",
            translatedText: transcript,
          };
          const extraLangs = autoTranslateUpload
            ? selectedTargetLangs.filter((c) => c !== "km")
            : [];
          if (extraLangs.length > 0) {
            setMediaProgress("កំពុងបកប្រែទៅច្រើនភាសា...");
            const extra = await translateTranscriptMultilingual(
              transcript,
              extraLangs
            );
            setTranslations([kmItem, ...extra]);
          } else {
            setTranslations([kmItem]);
          }
          setStatusNotice(
            detectedLangLabel
              ? `បានបកប្រែសំឡេងដើម (${detectedLangLabel}) ពី "${file.name}" ទៅជាភាសាខ្មែររួចរាល់។`
              : `បានបកប្រែសំឡេងដើមពី "${file.name}" ទៅជាភាសាខ្មែររួចរាល់។`
          );
        } else if (
          !autoAnalyzeSpeakers &&
          autoTranslateUpload &&
          selectedTargetLangs.length > 0
        ) {
          setMediaProgress("កំពុងបកប្រែទៅច្រើនភាសា...");
          await runMultilingualTranslation(transcript, selectedTargetLangs);
        } else {
          setStatusNotice(
            autoAnalyzeSpeakers
              ? isTranslateKmMode
                ? `បានវិភាគ និងបកប្រែសំឡេងដើមពី "${file.name}" ទៅជាភាសាខ្មែររួចរាល់។`
                : `បានវិភាគសំឡេង ប្រុស / ស្រី ពី "${file.name}" រួចរាល់។`
              : `បានបម្លែងសំឡេងពី "${file.name}" រួចរាល់។`
          );
        }
      } else {
        setSpeechError("មិនមានអត្ថបទត្រូវបានរកឃើញក្នុងឯកសារនេះទេ។");
        setSpeechErrorSource("ai");
      }
    } catch (err) {
      setSpeechError(
        err instanceof Error ? err.message : "មិនអាចបម្លែងឯកសារសំឡេងបានទេ។"
      );
      setSpeechErrorSource("ai");
    } finally {
      setIsTranscribingClip(false);
      setMediaProgress(null);
    }
  };

  const handleUploadForSpeakerAnalysis = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size < 128) {
      setSpeechError("ឯកសារនេះទទេ ឬមានទំហំតូចពេកមិនអាចវិភាគបានទេ។");
      return;
    }
    attachMediaPreview(file, file.name);
    await runSpeakerAnalysisOnSource(file, file.name);
  };

  const handleUploadTranslateToKhmer = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (file.size < 128) {
      setSpeechError("ឯកសារនេះទទេ ឬមានទំហំតូចពេកមិនអាចបកប្រែបានទេ។");
      return;
    }
    attachMediaPreview(file, file.name);
    await runSpeakerAnalysisOnSource(file, file.name, true);
  };

  const handlePlaySpeakerSegment = (seg: SpeakerSegment) => {
    const audio = audioPlayerRef.current;
    if (!audio || !mediaPreviewUrl) return;
    if (activePlayingSegId === seg.id && !audio.paused) {
      audio.pause();
      segmentStopTimeRef.current = null;
      setActivePlayingSegId(null);
      return;
    }
    segmentStopTimeRef.current = seg.endSec > seg.startSec ? seg.endSec : null;
    audio.currentTime = Math.max(0, seg.startSec);
    setActivePlayingSegId(seg.id);
    void audio.play().catch(() => {});
  };

  const handleCopyDiarized = async () => {
    if (speakerSegments.length === 0) return;
    const filtered = speakerSegments.filter((s) =>
      speakerFilter === "all" ? true : s.gender === speakerFilter
    );
    await navigator.clipboard.writeText(
      formatDiarizedScript(filtered, speakerLangView)
    );
    setCopiedDiarized(true);
    window.setTimeout(() => setCopiedDiarized(false), 1800);
  };

  const handleDownloadDiarizedSrt = () => {
    if (speakerSegments.length === 0) return;
    const filtered = speakerSegments.filter((s) =>
      speakerFilter === "all" ? true : s.gender === speakerFilter
    );
    const srt = formatDiarizedSrt(filtered, speakerLangView);
    const blob = new Blob([srt], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${docTitle || "khmer-speakers"}.srt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const triggerSpeakerTxtDownload = useCallback(
    (
      segmentsToExport: SpeakerSegment[],
      langView: string,
      mode: SpeakerTranslationExportMode
    ) => {
      const content = formatSpeakerTranslationsTxt(segmentsToExport, {
        langView,
        mode,
        languageLabels: translationLangLabels,
      });
      if (!content.trim()) return;
      downloadTextFile(
        buildSpeakerTranslationFilename(docTitle, langView, mode),
        content
      );
      setStatusNotice(
        mode === "plain"
          ? "បានទាញយកអត្ថបទបកប្រែសុទ្ធ (.TXT) ពីការវិភាគតួអង្គរួចរាល់។"
          : "បានទាញយកអត្ថបទបកប្រែតាមឃ្លា និងវិនាទី (.TXT) រួចរាល់។"
      );
    },
    [docTitle, downloadTextFile, translationLangLabels]
  );

  const ensureTranslatedSpeakerSegments = async (): Promise<{
    segments: SpeakerSegment[];
    langView: string;
  } | null> => {
    if (speakerSegments.length === 0) return null;
    let sourceSegments = speakerSegments;
    let exportLangView = speakerLangView;

    if (!hasTranslatedSpeakerSegments(sourceSegments)) {
      if (selectedTargetLangs.length === 0) {
        setSpeechError("សូមជ្រើសរើសយ៉ាងហោចណាស់ ១ ភាសាសម្រាប់បកប្រែ។");
        return null;
      }
      setSpeechError(null);
      setSpeechErrorSource(null);
      setIsTranslatingSpeakers(true);
      setSpeakerProgress("កំពុងបកប្រែឃ្លាតួអង្គដើម្បីទាញយក...");
      try {
        sourceSegments = await translateSpeakerSegments(
          speakerSegments,
          selectedTargetLangs,
          (stage) => setSpeakerProgress(stage)
        );
        setSpeakerSegments(sourceSegments);
        setSpeakerLangView("all");
        exportLangView = "all";
        syncCombinedTranslationsFromSegments(
          sourceSegments,
          selectedTargetLangs
        );
      } catch (err) {
        setSpeechError(
          err instanceof Error
            ? err.message
            : "មិនអាចបកប្រែឃ្លាសំឡេងតួអង្គបានទេ។"
        );
        setSpeechErrorSource("ai");
        return null;
      } finally {
        setIsTranslatingSpeakers(false);
        setSpeakerProgress(null);
      }
    }

    return { segments: sourceSegments, langView: exportLangView };
  };

  const handleDownloadSpeakerTranslations = async (
    mode: SpeakerTranslationExportMode
  ) => {
    const resolved = await ensureTranslatedSpeakerSegments();
    if (!resolved) return;

    const filtered = resolved.segments.filter((s) =>
      speakerFilter === "all" ? true : s.gender === speakerFilter
    );
    if (filtered.length === 0) return;

    triggerSpeakerTxtDownload(filtered, resolved.langView, mode);
  };

  const handleDownloadSpeakerSubtitle = async (
    format: SubtitleExportFormat
  ) => {
    const resolved = await ensureTranslatedSpeakerSegments();
    if (!resolved) return;

    const filtered = resolved.segments.filter((s) =>
      speakerFilter === "all" ? true : s.gender === speakerFilter
    );
    if (filtered.length === 0) return;

    const subtitleContent = formatSpeakerTranslationsSubtitle(filtered, {
      format,
      langView: resolved.langView,
      languageLabels: translationLangLabels,
    });
    if (!subtitleContent.trim()) return;

    downloadTextFile(
      buildTranslationSubtitleFilename(docTitle, resolved.langView, format),
      subtitleContent
    );
    setStatusNotice(
      `បានទាញយកអត្ថបទបកប្រែជា .${format.toUpperCase()} តាមវិនាទីតួអង្គរួចរាល់។`
    );
  };

  const handleInsertDiarizedToEditor = () => {
    if (speakerSegments.length === 0) return;
    const filtered = speakerSegments.filter((s) =>
      speakerFilter === "all" ? true : s.gender === speakerFilter
    );
    const formatted = formatDiarizedScript(filtered, speakerLangView);
    setUndoStack((prev) => [...prev.slice(-29), text]);
    setText((prev) => (prev.trim() ? `${prev}\n\n${formatted}` : formatted));
    setStatusNotice("បានបញ្ចូលអត្ថបទតួអង្គ ប្រុស / ស្រី ទៅផ្ទាំងសរសេររួចរាល់។");
  };

  const handlePolishText = async () => {
    if (!text.trim()) return;
    setSpeechError(null);
    setSpeechErrorSource(null);
    setIsPolishing(true);
    try {
      const polished = await polishKhmerText(text);
      if (polished && polished !== text) {
        setUndoStack((prev) => [...prev.slice(-29), text]);
        setText(polished);
        setStatusNotice("បានសម្រួលអក្ខរាវិរុទ្ធ និងសញ្ញាខណ្ឌខ្មែររួចរាល់។");
      }
    } catch (err) {
      setSpeechError(
        err instanceof Error
          ? err.message
          : "មិនអាចកែសម្រួលអក្ខរាវិរុទ្ធបានទេ។"
      );
      setSpeechErrorSource("ai");
    } finally {
      setIsPolishing(false);
    }
  };

  const handleInsertPunctuation = (val: string) => {
    const el = textareaRef.current;
    setUndoStack((prev) => [...prev.slice(-29), text]);

    if (!el) {
      setText((prev) => prev + val);
      return;
    }

    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? text.length;
    const next = text.slice(0, start) + val + text.slice(end);
    setText(next);

    const nextCursor = val === "«»" ? start + 1 : start + val.length;
    window.requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(nextCursor, nextCursor);
    });
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const previous = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    setText(previous);
  };

  const handleCopyText = async () => {
    if (!text) return;
    await navigator.clipboard.writeText(text);
    setCopiedFeedback(true);
    window.setTimeout(() => setCopiedFeedback(false), 1800);
  };

  const handleDownloadTxt = () => {
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${docTitle || "khmer-voice-doc"}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const saveCurrentToHistory = () => {
    if (!text.trim()) return;
    const entry: SavedDraft = {
      id: `${Date.now()}`,
      title: docTitle.trim() || "ឯកសារគ្មានចំណងជើង",
      content: text,
      updatedAt: new Date().toISOString(),
      googleDocId: connectedDoc?.documentId,
    };
    setDrafts((prev) => [entry, ...prev].slice(0, 20));
    setStatusNotice("បានរក្សាទុកអត្ថបទព្រាងទៅក្នុងប្រវត្តិ។");
  };

  const handleCreateGoogleDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    const token = getAccessToken();
    if (!token) {
      setNeedsAuth(true);
      return;
    }
    setDocsLoading(true);
    setDocsError(null);
    try {
      const titleToUse =
        newDocTitle.trim() || docTitle.trim() || "ឯកសារសំឡេងខ្មែរ";
      const created = await createGoogleDoc(token, titleToUse);
      setConnectedDoc(created);
      setDocTitle(created.title);
      setNewDocTitle("");
      setSyncedCharLength(0);
      setLastSyncedAt(new Date().toISOString());
      setStatusNotice(`បានបង្កើត "${created.title}" ក្នុង Google Docs។`);
      await refreshRecentDocs(token);
      setActiveTab("studio");
    } catch (err) {
      if (err instanceof GoogleApiAuthError) {
        clearCachedToken();
        setNeedsAuth(true);
      }
      setDocsError(
        err instanceof Error
          ? err.message
          : "មិនអាចបង្កើតឯកសារ Google Doc បានទេ។"
      );
    } finally {
      setDocsLoading(false);
    }
  };

  const handleConnectGoogleDoc = async (
    documentId: string,
    loadTextIntoEditor = false
  ) => {
    const token = getAccessToken();
    if (!token) {
      setNeedsAuth(true);
      return;
    }
    setDocsLoading(true);
    setDocsError(null);
    try {
      const loaded = await getGoogleDoc(token, documentId);
      setConnectedDoc(loaded);
      setDocTitle(loaded.title);
      setSyncedCharLength(loaded.plainText.length);
      if (loadTextIntoEditor) {
        setUndoStack((prev) => [...prev.slice(-29), text]);
        setText(loaded.plainText);
      }
      setLastSyncedAt(new Date().toISOString());
      setStatusNotice(`បានភ្ជាប់ជាមួយ "${loaded.title}"។`);
      setActiveTab("studio");
    } catch (err) {
      if (err instanceof GoogleApiAuthError) {
        clearCachedToken();
        setNeedsAuth(true);
      }
      setDocsError(
        err instanceof Error
          ? err.message
          : "មិនអាចបើក Google Doc នេះបានទេ។"
      );
    } finally {
      setDocsLoading(false);
    }
  };

  const handleConnectByUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    const id = extractDocIdFromInput(docUrlInput);
    if (!id) {
      setDocsError(
        "សូមបញ្ចូលតំណភ្ជាប់ Google Docs URL ឬ Document ID ឱ្យបានត្រឹមត្រូវ។"
      );
      return;
    }
    setDocUrlInput("");
    await handleConnectGoogleDoc(id, false);
  };

  const requestAppendToGoogleDoc = () => {
    if (!connectedDoc) {
      setActiveTab("docs");
      return;
    }
    const unsynced =
      syncedCharLength > 0 && text.length > syncedCharLength
        ? text.slice(syncedCharLength).trimStart()
        : text;
    const textToSend = unsynced || text;
    if (!textToSend.trim()) {
      setDocsError("មិនមានអត្ថបទសម្រាប់បញ្ជូនទៅ Google Docs ទេ។");
      return;
    }
    const formatted =
      connectedDoc.plainText.trim().length > 0 &&
      !textToSend.startsWith("\n") &&
      !textToSend.startsWith(" ")
        ? `\n${textToSend}`
        : textToSend;

    setConfirmState({
      type: "append-doc",
      title: "បញ្ជូនអត្ថបទទៅកាន់ Google Doc?",
      description: `អត្ថបទខាងក្រោមនឹងត្រូវបានបន្ថែមទៅខាងចុងឯកសារ "${connectedDoc.title}" ក្នុង Google Docs របស់អ្នក។`,
      previewText: formatted,
      confirmLabel: "បញ្ជូនទៅ Google Doc",
      tone: "primary",
      payload: formatted,
    });
  };

  const requestAppendTranslationToDoc = (
    langLabel: string,
    translatedText: string
  ) => {
    if (!connectedDoc) {
      setActiveTab("docs");
      return;
    }
    if (!translatedText.trim()) return;
    const formatted = `\n\n[${langLabel}]\n${translatedText.trim()}`;
    setConfirmState({
      type: "append-doc",
      title: `បញ្ចូលអត្ថបទបកប្រែ (${langLabel}) ទៅ Google Doc?`,
      description: `ខ្លឹមសារបកប្រែខាងក្រោមនឹងត្រូវបានបន្ថែមទៅខាងចុងឯកសារ "${connectedDoc.title}"។`,
      previewText: formatted,
      confirmLabel: "បញ្ជូនទៅ Google Doc",
      tone: "primary",
      payload: formatted,
    });
  };

  const requestReplaceGoogleDoc = () => {
    if (!connectedDoc) {
      setActiveTab("docs");
      return;
    }
    setConfirmState({
      type: "replace-doc",
      title: "ជំនួសអត្ថបទទាំងអស់ក្នុង Google Doc?",
      description: `ខ្លឹមសារចាស់ទាំងអស់នៅក្នុង "${connectedDoc.title}" នឹងត្រូវជំនួសដោយអត្ថបទបច្ចុប្បន្ន (${stats.chars} តួអក្សរ)។`,
      previewText: text || "(ឯកសារទទេ)",
      confirmLabel: "បញ្ជាក់ និងជំនួសអត្ថបទ",
      tone: "danger",
      payload: text,
    });
  };

  const handleToggleAutoSync = () => {
    if (autoSyncToDoc) {
      setAutoSyncToDoc(false);
      return;
    }
    if (!connectedDoc) {
      setDocsError("សូមជ្រើសរើស ឬបង្កើតឯកសារ Google Doc ជាមុនសិន។");
      setActiveTab("docs");
      return;
    }
    setConfirmState({
      type: "enable-autosync",
      title: "បើកការសរសេរផ្ទាល់ទៅកាន់ Google Doc?",
      description: `រាល់ប្រយោគដែលអ្នកនិយាយរួចរាល់នឹងត្រូវបានបញ្ចូលដោយស្វ័យប្រវត្តិទៅកាន់ឯកសារ "${connectedDoc.title}" ក្នុង Google Docs។`,
      confirmLabel: "បើកការសរសេរផ្ទាល់",
      tone: "primary",
    });
  };

  const handleExecuteConfirm = async () => {
    if (!confirmState) return;
    setConfirmBusy(true);
    setDocsError(null);

    try {
      if (confirmState.type === "enable-autosync") {
        setAutoSyncToDoc(true);
        setStatusNotice("បានបើកការបញ្ចូលអត្ថបទផ្ទាល់ទៅ Google Docs។");
        setConfirmState(null);
        return;
      }

      if (confirmState.type === "clear-editor") {
        setUndoStack((prev) => [...prev.slice(-29), text]);
        setText("");
        setSyncedCharLength(0);
        setConfirmState(null);
        return;
      }

      if (confirmState.type === "delete-draft" && confirmState.payload) {
        setDrafts((prev) => prev.filter((d) => d.id !== confirmState.payload));
        setConfirmState(null);
        return;
      }

      const token = getAccessToken();
      if (!token || !connectedDoc) {
        setNeedsAuth(true);
        setConfirmState(null);
        return;
      }

      if (confirmState.type === "append-doc" && confirmState.payload) {
        setIsSyncingDoc(true);
        await appendTextToGoogleDoc(
          token,
          connectedDoc.documentId,
          confirmState.payload
        );
        const refreshed = await getGoogleDoc(token, connectedDoc.documentId);
        setConnectedDoc(refreshed);
        setSyncedCharLength(text.length);
        setLastSyncedAt(new Date().toISOString());
        setStatusNotice(
          `បានបញ្ជូនអត្ថបទទៅ "${connectedDoc.title}" រួចរាល់។`
        );
      } else if (confirmState.type === "replace-doc") {
        setIsSyncingDoc(true);
        await replaceGoogleDocContent(
          token,
          connectedDoc.documentId,
          confirmState.payload ?? ""
        );
        const refreshed = await getGoogleDoc(token, connectedDoc.documentId);
        setConnectedDoc(refreshed);
        setSyncedCharLength(text.length);
        setLastSyncedAt(new Date().toISOString());
        setStatusNotice(
          `បានធ្វើបច្ចុប្បន្នភាព "${connectedDoc.title}" រួចរាល់។`
        );
      }
      setConfirmState(null);
    } catch (err) {
      if (err instanceof GoogleApiAuthError) {
        clearCachedToken();
        setNeedsAuth(true);
        setAutoSyncToDoc(false);
      }
      setDocsError(
        err instanceof Error ? err.message : "ប្រតិបត្តិការ Google Docs មានបញ្ហា។"
      );
      setConfirmState(null);
    } finally {
      setIsSyncingDoc(false);
      setConfirmBusy(false);
    }
  };

  const filteredDocs = useMemo(() => {
    const q = docSearchQuery.trim().toLowerCase();
    if (!q) return recentDocs;
    return recentDocs.filter((d) => d.name.toLowerCase().includes(q));
  }, [recentDocs, docSearchQuery]);

  const engineLabel =
    engineMode === "browser"
      ? languageMode === "translate-km"
        ? "Google Voice → ខ្មែរ"
        : "Google Voice (km-KH)"
      : languageMode === "translate-km"
      ? "Gemini Live → ខ្មែរ"
      : "Gemini Live AI";

  return (
    <div className="space-y-5">
      {/* Sub-navigation Toolbar inside Voice Typing Studio */}
      <div className="bg-white border border-slate-200 rounded-xl px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-3 sm:gap-4">
        <div className="grid grid-cols-2 sm:inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-full sm:w-auto">
          {(
            [
              { id: "studio", label: "ការសរសេរដោយសំឡេង" },
              { id: "docs", label: "Google Docs" },
              { id: "commands", label: "ពាក្យបញ្ជា" },
              { id: "history", label: `ប្រវត្តិ (${drafts.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 text-center ${
                activeTab === tab.id
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Cross-Module Auto-Bridge Actions into ApsaraVox TTS & Storyboard */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!text.trim()}
            onClick={() => onSendToTts(text)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
          >
            <Volume2 className="w-3.5 h-3.5" />
            ស្តាប់ជាសំឡេង Apsara
          </button>
          <button
            type="button"
            disabled={!text.trim()}
            onClick={() => onSendToScriptNormalizer(text)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-slate-200 bg-white text-slate-700 rounded-lg hover:bg-slate-50 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
          >
            <Split className="w-3.5 h-3.5" />
            បញ្ជូនទៅ Script Normalizer
          </button>
        </div>
      </div>

      {/* Transient Status / Error Banner */}
      {statusNotice ? (
        <div className="flex items-center justify-between rounded-lg border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs font-medium text-blue-900">
          <span>{statusNotice}</span>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            className="text-blue-700 hover:underline whitespace-nowrap"
          >
            បិទ
          </button>
        </div>
      ) : null}

      {speechError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800"
        >
          <span>{speechError}</span>
          <div className="flex items-center gap-3 shrink-0">
            {speechErrorSource === "dictation" && engineMode === "gemini-live" ? (
              <button
                type="button"
                onClick={() => handleSelectEngine("browser")}
                className="font-semibold text-blue-700 underline whitespace-nowrap"
              >
                ប្តូរទៅ Google Voice (km-KH)
              </button>
            ) : speechErrorSource === "dictation" && engineMode === "browser" ? (
              <button
                type="button"
                onClick={() => handleSelectEngine("gemini-live")}
                className="font-semibold text-blue-700 underline whitespace-nowrap"
              >
                សាកល្បង Gemini Live AI
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => {
                setSpeechError(null);
                setSpeechErrorSource(null);
              }}
              className="font-medium underline"
            >
              បិទ
            </button>
          </div>
        </div>
      ) : null}

      {/* TAB 1: STUDIO */}
      {activeTab === "studio" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Primary Editor Column */}
          <div className="lg:col-span-8 space-y-5">
            {/* Speaker Gender & Timestamp Analysis + Storyboard Bridge Section */}
            <section className="rounded-xl border border-slate-200 bg-white px-5 py-5">
              <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                <div>
                  <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <Users className="h-4 w-4 text-blue-700" />
                    វិភាគចាប់សំឡេង ប្រុស / ស្រី តាមឃ្លា និងវិនាទីតួអង្គ
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    បែងចែកសំឡេងតួអង្គប្រុស និងស្រី តាមឃ្លានីមួយៗ រួចបញ្ជូនទៅ Storyboard ជាមួយសំឡេង Apsara ប្រុស/ស្រី ដោយស្វ័យប្រវត្តិ។
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <input
                    ref={speakerFileInputRef}
                    type="file"
                    accept="audio/*,video/mp4,video/quicktime,video/webm,.mp4,.m4a,.mov,.mp3,.wav,.ogg,.aac,.flac"
                    onChange={handleUploadForSpeakerAnalysis}
                    className="hidden"
                  />
                  <input
                    ref={translateSpeakerFileInputRef}
                    type="file"
                    accept="audio/*,video/mp4,video/quicktime,video/webm,.mp4,.m4a,.mov,.mp3,.wav,.ogg,.aac,.flac"
                    onChange={handleUploadTranslateToKhmer}
                    className="hidden"
                  />
                  {lastMediaSource ? (
                    <button
                      type="button"
                      onClick={() =>
                        runSpeakerAnalysisOnSource(
                          lastMediaSource.blob,
                          lastMediaSource.name
                        )
                      }
                      disabled={isAnalyzingSpeakers || isTranscribingClip}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <RefreshCw
                        className={`h-3.5 w-3.5 ${
                          isAnalyzingSpeakers ? "animate-spin" : ""
                        }`}
                      />
                      {isAnalyzingSpeakers
                        ? speakerProgress || "កំពុងវិភាគ..."
                        : "វិភាគពីឯកសារបច្ចុប្បន្ន"}
                    </button>
                  ) : null}

                  <button
                    type="button"
                    onClick={() => {
                      if (lastMediaSource) {
                        void runSpeakerAnalysisOnSource(
                          lastMediaSource.blob,
                          lastMediaSource.name,
                          true
                        );
                      } else {
                        translateSpeakerFileInputRef.current?.click();
                      }
                    }}
                    disabled={isAnalyzingSpeakers || isTranscribingClip}
                    title="វិភាគសំឡេងនិយាយភាសាបរទេស ហើយបកប្រែជាភាសាខ្មែរតាមឃ្លា និងតួអង្គ"
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 text-xs font-medium text-emerald-800 transition-colors hover:bg-emerald-100 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <Languages className="h-3.5 w-3.5" />
                    បកប្រែសំឡេងដើម → ខ្មែរ
                  </button>

                  <button
                    type="button"
                    onClick={() => speakerFileInputRef.current?.click()}
                    disabled={isAnalyzingSpeakers || isTranscribingClip}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-700 px-4 text-xs font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    {isAnalyzingSpeakers && !lastMediaSource
                      ? speakerProgress || "កំពុងវិភាគ..."
                      : "ផ្ទុក MP4 / សំឡេង វិភាគតួអង្គ"}
                  </button>
                </div>
              </div>

              {mediaPreviewUrl ? (
                <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                  <div className="mb-1.5 flex items-center justify-between gap-2 text-xs text-slate-600">
                    <span className="truncate font-medium text-slate-800">
                      សំឡេងបច្ចុប្បន្ន៖ {lastMediaSource?.name}
                    </span>
                    <span className="tabular-nums text-slate-500">
                      ចុចស្តាប់នៅលើឃ្លានីមួយៗដើម្បីលោតទៅវិនាទីនោះ
                    </span>
                  </div>
                  <audio
                    ref={audioPlayerRef}
                    src={mediaPreviewUrl}
                    controls
                    onTimeUpdate={(e) => {
                      const t = e.currentTarget.currentTime;
                      const stopAt = segmentStopTimeRef.current;
                      if (stopAt !== null && t >= stopAt) {
                        e.currentTarget.pause();
                        segmentStopTimeRef.current = null;
                        setActivePlayingSegId(null);
                        return;
                      }
                      if (!e.currentTarget.paused) {
                        const current = speakerSegments.find(
                          (s) => t >= s.startSec && t <= s.endSec + 0.15
                        );
                        if (current && current.id !== activePlayingSegId) {
                          setActivePlayingSegId(current.id);
                        }
                      }
                    }}
                    onPause={() => {
                      if (segmentStopTimeRef.current === null) {
                        setActivePlayingSegId(null);
                      }
                    }}
                    onEnded={() => {
                      segmentStopTimeRef.current = null;
                      setActivePlayingSegId(null);
                    }}
                    className="h-9 w-full"
                  />
                </div>
              ) : null}

              {speakerSegments.length > 0 ? (
                (() => {
                  const maleSpeakersCount = new Set(
                    speakerSegments
                      .filter((s) => s.gender === "male")
                      .map((s) => s.speakerId)
                  ).size;
                  const femaleSpeakersCount = new Set(
                    speakerSegments
                      .filter((s) => s.gender === "female")
                      .map((s) => s.speakerId)
                  ).size;
                  const totalSpeakersCount = new Set(
                    speakerSegments.map((s) => s.speakerId)
                  ).size;
                  const filteredSegments = speakerSegments.filter((s) =>
                    speakerFilter === "all" ? true : s.gender === speakerFilter
                  );
                  const availableLangCodes = Array.from(
                    new Set(
                      speakerSegments.flatMap((s) =>
                        Object.keys(s.translations ?? {})
                      )
                    )
                  );

                  return (
                    <div className="mt-4 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-600 tabular-nums">
                          <span>តួអង្គសរុប {totalSpeakersCount}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-blue-700">
                            ប្រុស {maleSpeakersCount}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-rose-700">
                            ស្រី {femaleSpeakersCount}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{speakerSegments.length} ឃ្លា</span>
                        </div>

                        <div
                          className="flex items-center gap-1 rounded-lg bg-slate-100 p-1"
                          role="tablist"
                          aria-label="ត្រងតាមភេទសំឡេង"
                        >
                          {(
                            [
                              { id: "all", label: "ទាំងអស់" },
                              { id: "male", label: "សំឡេងប្រុស" },
                              { id: "female", label: "សំឡេងស្រី" },
                            ] as const
                          ).map((tab) => (
                            <button
                              key={tab.id}
                              type="button"
                              role="tab"
                              aria-selected={speakerFilter === tab.id}
                              onClick={() => setSpeakerFilter(tab.id)}
                              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                                speakerFilter === tab.id
                                  ? "bg-white text-slate-900 shadow-xs"
                                  : "text-slate-600 hover:text-slate-900"
                              }`}
                            >
                              {tab.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => runTranslateExistingSpeakerSegments()}
                            disabled={
                              isTranslatingSpeakers ||
                              isAnalyzingSpeakers ||
                              selectedTargetLangs.length === 0
                            }
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                          >
                            <Languages className="h-3.5 w-3.5" />
                            {isTranslatingSpeakers
                              ? speakerProgress || "កំពុងបកប្រែ..."
                              : `បកប្រែឃ្លាតួអង្គ (${selectedTargetLangs.length})`}
                          </button>

                          {availableLangCodes.length > 0 ? (
                            <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
                              <button
                                type="button"
                                onClick={() => setSpeakerLangView("all")}
                                className={`rounded-md px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                                  speakerLangView === "all"
                                    ? "bg-white text-slate-900 shadow-xs"
                                    : "text-slate-600 hover:text-slate-900"
                                }`}
                              >
                                ដើម + បកប្រែ
                              </button>
                              <button
                                type="button"
                                onClick={() => setSpeakerLangView("original")}
                                className={`rounded-md px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                                  speakerLangView === "original"
                                    ? "bg-white text-slate-900 shadow-xs"
                                    : "text-slate-600 hover:text-slate-900"
                                }`}
                              >
                                អត្ថបទដើម
                              </button>
                              {availableLangCodes.map((code) => {
                                const meta = TARGET_TRANSLATION_LANGUAGES.find(
                                  (l) => l.code === code
                                );
                                return (
                                  <button
                                    key={code}
                                    type="button"
                                    onClick={() => setSpeakerLangView(code)}
                                    className={`rounded-md px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                                      speakerLangView === code
                                        ? "bg-white text-slate-900 shadow-xs"
                                        : "text-slate-600 hover:text-slate-900"
                                    }`}
                                  >
                                    {meta?.labelKh || code.toUpperCase()}
                                  </button>
                                );
                              })}
                            </div>
                          ) : null}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              onExportSpeakersToStoryboard(
                                filteredSegments,
                                speakerLangView
                              )
                            }
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-medium text-white transition-colors hover:bg-emerald-700 whitespace-nowrap shrink-0"
                          >
                            <Film className="h-3.5 w-3.5" />
                            បញ្ជូនតួអង្គទៅ Storyboard ({filteredSegments.length})
                          </button>
                          <button
                            type="button"
                            onClick={handleInsertDiarizedToEditor}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
                          >
                            បញ្ចូលទៅផ្ទាំងសរសេរ
                          </button>
                          <button
                            type="button"
                            onClick={handleCopyDiarized}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
                          >
                            {copiedDiarized ? (
                              <>
                                <Check className="h-3.5 w-3.5 text-emerald-600" />
                                បានចម្លង
                              </>
                            ) : (
                              <>
                                <Copy className="h-3.5 w-3.5" />
                                ចម្លង Script
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handleDownloadSpeakerTranslations(
                                "timestamped"
                              )
                            }
                            disabled={
                              isTranslatingSpeakers ||
                              isAnalyzingSpeakers ||
                              filteredSegments.length === 0
                            }
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-blue-700 px-3 text-xs font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                          >
                            <Download className="h-3.5 w-3.5" />
                            {isTranslatingSpeakers
                              ? "កំពុងរៀបចំ..."
                              : "ទាញយកអត្ថបទបកប្រែ (.TXT)"}
                          </button>
                          {availableLangCodes.length > 0 ? (
                            <button
                              type="button"
                              onClick={() =>
                                void handleDownloadSpeakerTranslations("plain")
                              }
                              disabled={
                                isTranslatingSpeakers ||
                                isAnalyzingSpeakers ||
                                filteredSegments.length === 0
                              }
                              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                            >
                              <Download className="h-3.5 w-3.5" />
                              ទាញយកបកប្រែសុទ្ធ (.TXT)
                            </button>
                          ) : null}
                          <button
                            type="button"
                            onClick={() =>
                              void handleDownloadSpeakerSubtitle("srt")
                            }
                            disabled={
                              isTranslatingSpeakers ||
                              isAnalyzingSpeakers ||
                              filteredSegments.length === 0
                            }
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                          >
                            <Download className="h-3.5 w-3.5" />
                            ទាញយកបកប្រែ .SRT
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void handleDownloadSpeakerSubtitle("vtt")
                            }
                            disabled={
                              isTranslatingSpeakers ||
                              isAnalyzingSpeakers ||
                              filteredSegments.length === 0
                            }
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                          >
                            <Download className="h-3.5 w-3.5" />
                            ទាញយកបកប្រែ .VTT
                          </button>
                          {(availableLangCodes.length === 0 ||
                            speakerLangView === "original") && (
                            <button
                              type="button"
                              onClick={handleDownloadDiarizedSrt}
                              disabled={filteredSegments.length === 0}
                              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                            >
                              <Download className="h-3.5 w-3.5" />
                              ទាញយកដើម .SRT
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
                        {filteredSegments.map((seg) => {
                          const isPlaying = activePlayingSegId === seg.id;
                          const genderColor =
                            seg.gender === "male"
                              ? "text-blue-700"
                              : seg.gender === "female"
                              ? "text-rose-700"
                              : "text-slate-600";
                          const genderName =
                            seg.gender === "male"
                              ? "ប្រុស"
                              : seg.gender === "female"
                              ? "ស្រី"
                              : "មិនច្បាស់";

                          return (
                            <div
                              key={seg.id}
                              className={`px-4 py-3.5 transition-colors ${
                                isPlaying ? "bg-blue-50/70" : "hover:bg-slate-50/60"
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
                                  <span className={`font-semibold ${genderColor}`}>
                                    {seg.speakerLabel}
                                  </span>
                                  <span aria-hidden="true" className="text-slate-300">
                                    ·
                                  </span>
                                  <span className="text-slate-500">
                                    សំឡេង{genderName}
                                  </span>
                                  <span aria-hidden="true" className="text-slate-300">
                                    ·
                                  </span>
                                  <span className="font-mono tabular-nums text-slate-600">
                                    {formatTimestampSec(seg.startSec)} –{" "}
                                    {formatTimestampSec(seg.endSec)}
                                  </span>
                                </div>

                                {mediaPreviewUrl ? (
                                  <button
                                    type="button"
                                    onClick={() => handlePlaySpeakerSegment(seg)}
                                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 whitespace-nowrap shrink-0"
                                  >
                                    {isPlaying ? (
                                      <>
                                        <Pause className="h-3 w-3 text-blue-700" />
                                        ផ្អាក
                                      </>
                                    ) : (
                                      <>
                                        <Play className="h-3 w-3 text-blue-700" />
                                        ស្តាប់ឃ្លានេះ
                                      </>
                                    )}
                                  </button>
                                ) : null}
                              </div>

                              <div className="mt-1.5 space-y-1.5">
                                {(speakerLangView === "all" ||
                                  speakerLangView === "original") && (
                                  <div className="text-sm leading-relaxed text-slate-900 khmer-prose">
                                    {seg.text}
                                  </div>
                                )}

                                {speakerLangView === "all" &&
                                  seg.translations &&
                                  Object.keys(seg.translations).length > 0 && (
                                    <div className="space-y-1 border-t border-slate-100 pt-1.5">
                                      {Object.entries(seg.translations).map(
                                        ([code, trText]) => {
                                          const meta =
                                            TARGET_TRANSLATION_LANGUAGES.find(
                                              (l) => l.code === code
                                            );
                                          return (
                                            <div
                                              key={code}
                                              className="text-xs leading-relaxed text-slate-700"
                                            >
                                              <span className="font-semibold text-slate-500">
                                                {meta?.labelKh || code.toUpperCase()}
                                                ៖{" "}
                                              </span>
                                              <span className="khmer-prose">
                                                {trText}
                                              </span>
                                            </div>
                                          );
                                        }
                                      )}
                                    </div>
                                  )}

                                {speakerLangView !== "all" &&
                                  speakerLangView !== "original" && (
                                    <div className="text-sm leading-relaxed text-slate-900 khmer-prose">
                                      {seg.translations?.[speakerLangView] ||
                                        seg.text}
                                    </div>
                                  )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()
              ) : null}
            </section>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {/* Document Title + Live Status Header */}
            <div className="border-b border-slate-200 px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <input
                type="text"
                value={docTitle}
                onChange={(e) => setDocTitle(e.target.value)}
                aria-label="ចំណងជើងឯកសារ"
                placeholder="ចំណងជើងឯកសារ..."
                className="w-full sm:max-w-sm border-b border-transparent bg-transparent text-base font-semibold text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
              />

              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500 tabular-nums">
                <span className="font-medium text-slate-700">{engineLabel}</span>
                <span aria-hidden="true">·</span>
                <span>
                  {listenStatus === "listening"
                    ? `កំពុងស្តាប់ ${formatDuration(elapsedSeconds)}`
                    : listenStatus === "connecting"
                    ? "កំពុងភ្ជាប់..."
                    : "ត្រៀមស្តាប់"}
                </span>
                {connectedDoc ? (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-medium text-blue-700">
                      {isSyncingDoc
                        ? "កំពុងផ្ញើទៅ Doc..."
                        : `Doc: ${connectedDoc.title}`}
                    </span>
                  </>
                ) : null}
              </div>
            </div>

            {/* Live Microphone Control Strip */}
            <div className="border-b border-slate-100 bg-slate-50/70 px-5 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={toggleLiveDictation}
                  className={`inline-flex h-10 items-center gap-2 rounded-lg px-4 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0 ${
                    listenStatus === "listening" || listenStatus === "connecting"
                      ? "bg-red-600 hover:bg-red-700"
                      : "bg-blue-700 hover:bg-blue-800"
                  }`}
                >
                  {listenStatus === "listening" ||
                  listenStatus === "connecting" ? (
                    <>
                      <MicOff className="h-4 w-4" />
                      <span>ឈប់ស្តាប់</span>
                    </>
                  ) : (
                    <>
                      <Mic className="h-4 w-4" />
                      <span>ចាប់ផ្តើមនិយាយ</span>
                    </>
                  )}
                </button>

                <LiveAudioMeter
                  level={audioLevel}
                  active={listenStatus === "listening"}
                />

                <button
                  type="button"
                  onClick={handleToggleClipRecord}
                  disabled={isTranscribingClip}
                  title="ថតសំឡេងមួយភ្លែត ហើយឱ្យ AI បម្លែងជាអក្សរខ្មែរច្បាស់លាស់"
                  className={`inline-flex h-10 items-center gap-2 rounded-lg border px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    isRecordingClip
                      ? "border-red-300 bg-red-50 text-red-700 hover:bg-red-100"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  } disabled:opacity-50`}
                >
                  <Mic className="h-3.5 w-3.5" />
                  {isTranscribingClip
                    ? mediaProgress || "កំពុងបម្លែង..."
                    : isRecordingClip
                    ? "ឈប់ថត និងបម្លែង"
                    : "ថតសំឡេង AI"}
                </button>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="audio/*,video/mp4,video/quicktime,video/webm,.mp4,.m4a,.mov,.mp3,.wav,.ogg,.aac,.flac"
                  onChange={handleUploadAudioFile}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isTranscribingClip || isRecordingClip}
                  className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Upload className="h-3.5 w-3.5" />
                  បញ្ចូល MP4 / សំឡេង
                </button>

                <button
                  type="button"
                  aria-pressed={languageMode === "translate-km"}
                  onClick={() =>
                    setLanguageMode((prev) =>
                      prev === "translate-km" ? "km" : "translate-km"
                    )
                  }
                  title="បើកការបកប្រែសំឡេងដើមគ្រប់ភាសា (អង់គ្លេស ចិន ថៃ...) ទៅជាអក្សរខ្មែរដោយស្វ័យប្រវត្តិ"
                  className={`inline-flex h-10 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    languageMode === "translate-km"
                      ? "border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <Languages className="h-3.5 w-3.5" />
                  សំឡេងដើម → ខ្មែរ
                </button>
              </div>

              <button
                type="button"
                onClick={handlePolishText}
                disabled={isPolishing || !text.trim()}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Sparkles className="h-3.5 w-3.5 text-blue-700" />
                {isPolishing ? "កំពុងសម្រួល..." : "សម្រួលអក្ខរាវិរុទ្ធ AI"}
              </button>
            </div>

            {/* Live Interim Caption Bar */}
            {interimText ? (
              <div className="border-b border-blue-100 bg-blue-50/70 px-5 py-2 text-xs text-blue-900">
                <span className="font-medium text-blue-700">កំពុងស្តាប់៖ </span>
                <span className="khmer-prose">{interimText}</span>
              </div>
            ) : null}

            {/* Primary Khmer Editor */}
            <div className="px-5 py-4">
              <textarea
                ref={textareaRef}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="ចុចប៊ូតុង «ចាប់ផ្តើមនិយាយ» ហើយនិយាយភាសាខ្មែរ... អត្ថបទនឹងលេចឡើងនៅទីនេះដោយស្វ័យប្រវត្តិ។ អ្នកក៏អាចវាយបន្ថែម ឬកែសម្រួលដោយផ្ទាល់បានដែរ។"
                rows={12}
                className="min-h-[300px] w-full resize-y border-0 bg-transparent text-base text-slate-900 placeholder:text-slate-400 focus:outline-none khmer-prose"
              />
            </div>

            {/* Quick Punctuation & Editor Action Bar */}
            <div className="border-t border-slate-100 bg-slate-50/60 px-5 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {QUICK_PUNCTUATION.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    title={item.title}
                    onClick={() => handleInsertPunctuation(item.value)}
                    className="inline-flex h-8 min-w-8 items-center justify-center rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 whitespace-nowrap"
                  >
                    {item.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={handleUndo}
                  disabled={undoStack.length === 0}
                  className="ml-1 inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  ថយក្រោយ
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setConfirmState({
                      type: "clear-editor",
                      title: "សម្អាតអត្ថបទទាំងអស់?",
                      description:
                        "អត្ថបទនៅក្នុងផ្ទាំងសរសេរនឹងត្រូវសម្អាត (អ្នកអាចចុច «ថយក្រោយ» ដើម្បីទាញមកវិញបាន)។",
                      confirmLabel: "សម្អាតអត្ថបទ",
                      tone: "danger",
                    })
                  }
                  disabled={!text}
                  className="inline-flex h-8 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-red-600 transition-colors hover:bg-red-50 disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  សម្អាត
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums text-slate-500">
                <span>{stats.words} ពាក្យ</span>
                <span aria-hidden="true">·</span>
                <span>{stats.chars} តួអក្សរ</span>
                <span aria-hidden="true">·</span>
                <span>{stats.lines} បន្ទាត់</span>
              </div>
            </div>

            {/* Output & Google Docs Actions Footer */}
            <div className="border-t border-slate-200 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyText}
                  disabled={!text}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  {copiedFeedback ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600" />
                      បានចម្លង
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      ចម្លងអត្ថបទ
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleDownloadTxt}
                  disabled={!text}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  <Download className="h-3.5 w-3.5" />
                  ទាញយក .TXT
                </button>

                <button
                  type="button"
                  onClick={saveCurrentToHistory}
                  disabled={!text.trim()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  <History className="h-3.5 w-3.5" />
                  រក្សាទុកជាព្រាង
                </button>
              </div>

              {connectedDoc ? (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={requestAppendToGoogleDoc}
                    disabled={!text.trim() || isSyncingDoc}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 text-xs font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-40 whitespace-nowrap shrink-0"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    បញ្ជូនបន្ថែមទៅ Google Doc
                  </button>
                  <button
                    type="button"
                    onClick={requestReplaceGoogleDoc}
                    disabled={isSyncingDoc}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap shrink-0"
                  >
                    ជំនួសអត្ថបទក្នុង Doc
                  </button>
                </div>
              ) : null}
            </div>

            </div>
          </div>

          {/* Right Settings, Translation & Google Docs Panel */}
          <aside className="lg:col-span-4 space-y-5">
            {/* Multilingual Speech Translation Card */}
            <section className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="space-y-3">
                <div>
                  <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <Languages className="h-4 w-4 text-blue-700" />
                    បកប្រែសំឡេងទៅជាច្រើនភាសា
                  </h2>
                  <p className="mt-1 text-xs leading-relaxed text-slate-500">
                    ជ្រើសរើសភាសាគោលដៅ រួចចុចបកប្រែដើម្បីបង្កើតអត្ថបទច្រើនភាសាពីសំឡេងរបស់អ្នក។
                  </p>
                </div>

                <div
                  className="flex flex-wrap gap-1.5"
                  role="group"
                  aria-label="ជ្រើសរើសភាសាគោលដៅសម្រាប់បកប្រែ"
                >
                  {TARGET_TRANSLATION_LANGUAGES.map((lang) => {
                    const selected = selectedTargetLangs.includes(lang.code);
                    return (
                      <button
                        key={lang.code}
                        type="button"
                        onClick={() => toggleTargetLang(lang.code)}
                        aria-pressed={selected}
                        className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                          selected
                            ? "border-blue-700 bg-blue-700 text-white"
                            : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        {lang.labelKh} · {lang.nativeLabel}
                      </button>
                    );
                  })}
                </div>

                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => runMultilingualTranslation(text)}
                    disabled={
                      isTranslating ||
                      !text.trim() ||
                      selectedTargetLangs.length === 0
                    }
                    className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-3.5 text-xs font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Languages className="h-3.5 w-3.5" />
                    {isTranslating
                      ? "កំពុងបកប្រែ..."
                      : `បកប្រែទៅ ${selectedTargetLangs.length} ភាសា`}
                  </button>
                  {translations.length > 0 ? (
                    <div className="grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        onClick={handleDownloadTranslations}
                        className="inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap"
                      >
                        <Download className="h-3 w-3" />
                        .TXT
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadTranslationsSubtitle("srt")}
                        className="inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap"
                      >
                        <Download className="h-3 w-3" />
                        .SRT
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadTranslationsSubtitle("vtt")}
                        className="inline-flex h-8 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap"
                      >
                        <Download className="h-3 w-3" />
                        .VTT
                      </button>
                    </div>
                  ) : null}
                </div>
              </div>

              {translations.length > 0 ? (
                <div className="mt-4 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-slate-50/40">
                  {translations.map((item) => {
                    const meta = TARGET_TRANSLATION_LANGUAGES.find(
                      (l) => l.code === item.code
                    );
                    const displayLabel = meta
                      ? `${meta.labelKh} (${meta.nativeLabel})`
                      : item.languageName;

                    return (
                      <div key={item.code} className="p-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-900">
                            {displayLabel}
                          </span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                handleCopyTranslation(
                                  item.code,
                                  item.translatedText
                                )
                              }
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
                            >
                              {copiedLangCode === item.code ? (
                                <>
                                  <Check className="h-3 w-3 text-emerald-600" />
                                  បានចម្លង
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3 w-3" />
                                  ចម្លង
                                </>
                              )}
                            </button>
                            <button
                              type="button"
                              aria-label={`ទាញយក ${displayLabel} ទម្រង់ SRT`}
                              onClick={() =>
                                handleDownloadTranslationsSubtitle("srt", item)
                              }
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
                            >
                              <Download className="h-3 w-3" />
                              SRT
                            </button>
                            <button
                              type="button"
                              aria-label={`ទាញយក ${displayLabel} ទម្រង់ VTT`}
                              onClick={() =>
                                handleDownloadTranslationsSubtitle("vtt", item)
                              }
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
                            >
                              <Download className="h-3 w-3" />
                              VTT
                            </button>
                            {item.code === "km" && item.translatedText.trim() ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setUndoStack((prev) => [
                                    ...prev.slice(-29),
                                    textRef.current,
                                  ]);
                                  setText(item.translatedText.trim());
                                  setStatusNotice(
                                    "បានដាក់អក្សរខ្មែរចូលទៅក្នុងផ្ទាំងសរសេររួចរាល់។"
                                  );
                                }}
                                className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-800 transition-colors hover:bg-emerald-100 whitespace-nowrap shrink-0"
                              >
                                ដាក់ចូលផ្ទាំងសរសេរ
                              </button>
                            ) : null}
                            {connectedDoc ? (
                              <button
                                type="button"
                                onClick={() =>
                                  requestAppendTranslationToDoc(
                                    displayLabel,
                                    item.translatedText
                                  )
                                }
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-blue-700 transition-colors hover:bg-blue-50 whitespace-nowrap shrink-0"
                              >
                                <FileText className="h-3 w-3" />
                                បញ្ចូលទៅ Google Doc
                              </button>
                            ) : null}
                          </div>
                        </div>
                        <div className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-slate-800 khmer-prose">
                          {item.translatedText}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </section>

            {/* Google Docs Connection Card */}
            <section className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-slate-900">
                  ភ្ជាប់ Google Docs
                </h2>
                {!needsAuth && user ? (
                  <button
                    type="button"
                    onClick={handleGoogleLogout}
                    className="text-xs font-medium text-slate-500 transition-colors hover:text-slate-900 whitespace-nowrap shrink-0"
                  >
                    <span className="inline-flex items-center gap-1">
                      <LogOut className="h-3.5 w-3.5" />
                      ចាកចេញ
                    </span>
                  </button>
                ) : null}
              </div>

              {needsAuth ? (
                <div className="mt-3 space-y-3">
                  <p className="text-xs leading-relaxed text-slate-600">
                    ភ្ជាប់គណនី Google របស់អ្នក ដើម្បីបង្កើត ឬបញ្ចូលអត្ថបទសំឡេងខ្មែរទៅក្នុងឯកសារ Google Docs ដោយផ្ទាល់។
                  </p>
                  <GoogleSignInButton
                    onClick={handleGoogleLogin}
                    disabled={isLoggingIn}
                    label={
                      isLoggingIn ? "កំពុងភ្ជាប់គណនី..." : "Sign in with Google"
                    }
                  />
                </div>
              ) : (
                <div className="mt-3 space-y-3">
                  <div className="text-xs text-slate-500">
                    <div className="truncate font-medium text-slate-800">
                      {user?.displayName || "គណនី Google"}
                    </div>
                    <div className="truncate">{user?.email}</div>
                  </div>

                  <div className="border-t border-slate-100 pt-3">
                    {connectedDoc ? (
                      <div className="space-y-2.5">
                        <div>
                          <div className="text-xs text-slate-500">
                            ឯកសារកំពុងភ្ជាប់
                          </div>
                          <div className="mt-0.5 truncate text-sm font-semibold text-slate-900">
                            {connectedDoc.title}
                          </div>
                        </div>

                        <label className="flex cursor-pointer items-start justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5">
                          <span className="text-xs leading-relaxed text-slate-700">
                            បញ្ចូលផ្ទាល់ទៅ Google Doc ពេលនិយាយចប់ប្រយោគ
                          </span>
                          <input
                            type="checkbox"
                            checked={autoSyncToDoc}
                            onChange={handleToggleAutoSync}
                            className="mt-0.5 h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                          />
                        </label>

                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <a
                            href={connectedDoc.webViewLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                            បើក Doc
                          </a>
                          <button
                            type="button"
                            onClick={() => setActiveTab("docs")}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
                          >
                            <FolderOpen className="h-3.5 w-3.5" />
                            ប្តូរឯកសារ
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        <p className="text-xs text-slate-600">
                          មិនទាន់មានឯកសារ Google Doc ត្រូវបានជ្រើសរើសទេ។
                        </p>
                        <button
                          type="button"
                          onClick={() => setActiveTab("docs")}
                          className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-800 transition-colors hover:bg-slate-100 whitespace-nowrap"
                        >
                          <FolderOpen className="h-3.5 w-3.5" />
                          ជ្រើសរើស ឬបង្កើត Google Doc
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {docsError ? (
                <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-700">
                  {docsError}
                </div>
              ) : null}
            </section>

            {/* Speech Engine Settings Panel */}
            <section className="rounded-xl border border-slate-200 bg-white p-5">
              <h2 className="text-sm font-semibold text-slate-900">
                ម៉ាស៊ីនបម្លែងសំឡេង
              </h2>

              <div
                className="mt-3 grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1"
                role="tablist"
                aria-label="ជ្រើសរើសម៉ាស៊ីនស្តាប់សំឡេង"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={engineMode === "browser"}
                  onClick={() => handleSelectEngine("browser")}
                  className={`rounded-md px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                    engineMode === "browser"
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Google Voice
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={engineMode === "gemini-live"}
                  onClick={() => handleSelectEngine("gemini-live")}
                  className={`rounded-md px-2.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                    engineMode === "gemini-live"
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Gemini Live
                </button>
              </div>

              <p className="mt-2.5 text-xs leading-relaxed text-slate-500">
                {engineMode === "browser"
                  ? "ប្រើ Google Docs Voice Typing (km-KH) ដោយឥតគិតថ្លៃ ១០០% មិនប្រើ API Key ទេ (ល្អបំផុតលើ Chrome ឬ Edge)។"
                  : "ប្រើ AI ស្ទ្រីមសំឡេងផ្ទាល់ (ប្រើកូតា Gemini API) ដំណើរការបានគ្រប់ Browser ។"}
              </p>

              {!browserSupported && engineMode === "browser" ? (
                <div className="mt-2.5 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-800">
                  Browser នេះមិនគាំទ្រ Google Web Speech ទេ។{" "}
                  <button
                    type="button"
                    onClick={() => handleSelectEngine("gemini-live")}
                    className="font-semibold underline"
                  >
                    ប្តូរទៅ Gemini Live
                  </button>
                </div>
              ) : null}

              <div className="mt-4 space-y-3 border-t border-slate-100 pt-4">
                <div>
                  <label
                    htmlFor="speech-lang-select"
                    className="block text-xs font-medium text-slate-700"
                  >
                    ភាសានិយាយ
                  </label>
                  <select
                    id="speech-lang-select"
                    value={languageMode}
                    onChange={(e) =>
                      setLanguageMode(e.target.value as SpeechLanguageMode)
                    }
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 focus:border-blue-600 focus:outline-none"
                  >
                    <option value="translate-km">
                      សំឡេងដើមគ្រប់ភាសា → បកប្រែជាខ្មែរ
                    </option>
                    <option value="km">ភាសាខ្មែរសុទ្ធ (km-KH)</option>
                    <option value="auto">ខ្មែរ + អង់គ្លេស (លាយគ្នា)</option>
                  </select>
                  {languageMode === "translate-km" ? (
                    <p className="mt-1.5 text-xs leading-relaxed text-emerald-700">
                      កំពុងបើកការបកប្រែសំឡេងដើមគ្រប់ភាសា (អង់គ្លេស ចិន ថៃ វៀតណាម...) ទៅជាអក្សរខ្មែរ។
                    </p>
                  ) : null}
                </div>

                <label className="flex cursor-pointer items-center justify-between gap-3">
                  <span className="text-xs text-slate-700">
                    បម្លែងពាក្យបញ្ជាខ្មែរ (ខណ្ឌ, ចុះបន្ទាត់)
                  </span>
                  <input
                    type="checkbox"
                    checked={enableVoiceCommands}
                    onChange={(e) => setEnableVoiceCommands(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between gap-3">
                  <span className="text-xs text-slate-700">
                    ដកឃ្លាស្វ័យប្រវត្តិរវាងប្រយោគ
                  </span>
                  <input
                    type="checkbox"
                    checked={autoSpacePhrases}
                    onChange={(e) => setAutoSpacePhrases(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between gap-3">
                  <span className="text-xs text-slate-700">
                    បកប្រែស្វ័យប្រវត្តិក្រោយបញ្ចូល MP4/សំឡេង
                  </span>
                  <input
                    type="checkbox"
                    checked={autoTranslateUpload}
                    onChange={(e) => setAutoTranslateUpload(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between gap-3">
                  <span className="text-xs text-slate-700">
                    វិភាគតួអង្គ ប្រុស / ស្រី ស្វ័យប្រវត្តិ (MP4/សំឡេង)
                  </span>
                  <input
                    type="checkbox"
                    checked={autoAnalyzeSpeakers}
                    onChange={(e) => setAutoAnalyzeSpeakers(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                </label>
              </div>
            </section>

            {/* Quick Voice Commands Cheat Sheet */}
            <section className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900">
                  ពាក្យបញ្ជាសំឡេងរហ័ស
                </h2>
                <button
                  type="button"
                  onClick={() => setActiveTab("commands")}
                  className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
                >
                  មើលទាំងអស់
                </button>
              </div>
              <div className="mt-3 divide-y divide-slate-100 text-xs">
                {KHMER_VOICE_COMMANDS.slice(0, 5).map((cmd) => (
                  <div
                    key={cmd.labelKh}
                    className="flex items-center justify-between py-2"
                  >
                    <span className="text-slate-700">{cmd.triggers[0]}</span>
                    <span className="font-mono font-semibold text-slate-900">
                      {cmd.preview}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          </aside>
        </div>
      )}

      {/* TAB 2: GOOGLE DOCS MANAGER */}
      {activeTab === "docs" && (
        <div className="mx-auto max-w-4xl space-y-6">
          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  ការគ្រប់គ្រងឯកសារ Google Docs
                </h2>
                <p className="mt-1 text-xs text-slate-600">
                  ភ្ជាប់គណនី Google ដើម្បីបង្កើតឯកសារថ្មី ឬជ្រើសរើស Google Doc ដែលមានស្រាប់សម្រាប់សរសេរដោយសំឡេង។
                </p>
              </div>
              {!needsAuth && user ? (
                <button
                  type="button"
                  onClick={() => refreshRecentDocs()}
                  disabled={docsLoading}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${
                      docsLoading ? "animate-spin" : ""
                    }`}
                  />
                  ផ្ទុកឡើងវិញ
                </button>
              ) : null}
            </div>

            {docsError ? (
              <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
                {docsError}
              </div>
            ) : null}

            {needsAuth ? (
              <div className="mt-6 max-w-sm space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-5">
                <p className="text-xs leading-relaxed text-slate-700">
                  សូមចូលគណនី Google ដើម្បីអនុញ្ញាតឱ្យកម្មវិធីបង្កើត និងបញ្ចូលអត្ថបទទៅក្នុង Google Docs របស់អ្នក។
                </p>
                <GoogleSignInButton
                  onClick={handleGoogleLogin}
                  disabled={isLoggingIn}
                  label={
                    isLoggingIn ? "កំពុងភ្ជាប់..." : "Sign in with Google"
                  }
                />
              </div>
            ) : (
              <div className="mt-6 space-y-6">
                <div className="grid gap-5 md:grid-cols-2">
                  <form
                    onSubmit={handleCreateGoogleDoc}
                    className="rounded-xl border border-slate-200 p-4"
                  >
                    <label
                      htmlFor="new-doc-title"
                      className="block text-sm font-semibold text-slate-900"
                    >
                      បង្កើត Google Doc ថ្មី
                    </label>
                    <div className="mt-2.5 flex gap-2">
                      <input
                        id="new-doc-title"
                        type="text"
                        value={newDocTitle}
                        onChange={(e) => setNewDocTitle(e.target.value)}
                        placeholder="ចំណងជើងឯកសារថ្មី..."
                        className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={docsLoading}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <FilePlus2 className="h-3.5 w-3.5" />
                        បង្កើត
                      </button>
                    </div>
                  </form>

                  <form
                    onSubmit={handleConnectByUrl}
                    className="rounded-xl border border-slate-200 p-4"
                  >
                    <label
                      htmlFor="doc-url-input"
                      className="block text-sm font-semibold text-slate-900"
                    >
                      ភ្ជាប់តាម Google Docs URL ឬ ID
                    </label>
                    <div className="mt-2.5 flex gap-2">
                      <input
                        id="doc-url-input"
                        type="text"
                        value={docUrlInput}
                        onChange={(e) => setDocUrlInput(e.target.value)}
                        placeholder="https://docs.google.com/document/d/..."
                        className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={docsLoading || !docUrlInput.trim()}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <Link2 className="h-3.5 w-3.5" />
                        ភ្ជាប់
                      </button>
                    </div>
                  </form>
                </div>

                <div>
                  <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                    <h3 className="text-sm font-semibold text-slate-900">
                      ឯកសារ Google Docs ថ្មីៗរបស់អ្នក ({filteredDocs.length})
                    </h3>
                    <div className="relative w-full sm:w-64">
                      <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                      <input
                        type="search"
                        value={docSearchQuery}
                        onChange={(e) => setDocSearchQuery(e.target.value)}
                        placeholder="ស្វែងរកឯកសារ..."
                        aria-label="ស្វែងរកឯកសារ Google Docs"
                        className="w-full rounded-lg border border-slate-200 py-1.5 pl-8 pr-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                  </div>

                  {docsLoading && recentDocs.length === 0 ? (
                    <div className="mt-4 space-y-2">
                      {[1, 2, 3].map((i) => (
                        <div
                          key={i}
                          className="h-12 animate-pulse rounded-lg bg-slate-100"
                        />
                      ))}
                    </div>
                  ) : filteredDocs.length === 0 ? (
                    <div className="mt-4 rounded-lg border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500">
                      មិនមានឯកសារ Google Docs ត្រូវតាមការស្វែងរកទេ។
                    </div>
                  ) : (
                    <div className="mt-3 divide-y divide-slate-100 rounded-xl border border-slate-200">
                      {filteredDocs.map((doc) => {
                        const isConnected =
                          connectedDoc?.documentId === doc.id;
                        return (
                          <div
                            key={doc.id}
                            className="flex flex-col justify-between gap-3 px-4 py-3 sm:flex-row sm:items-center hover:bg-slate-50/70"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <FileText className="h-4 w-4 shrink-0 text-blue-700" />
                                <span className="truncate text-sm font-medium text-slate-900">
                                  {doc.name}
                                </span>
                                {isConnected ? (
                                  <span className="text-xs font-medium text-emerald-700 whitespace-nowrap">
                                    · កំពុងភ្ជាប់
                                  </span>
                                ) : null}
                              </div>
                              <div className="mt-0.5 pl-6 text-xs tabular-nums text-slate-500">
                                កែប្រែចុងក្រោយ៖ {formatIsoDate(doc.modifiedTime)}
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0 pl-6 sm:pl-0">
                              <button
                                type="button"
                                onClick={() =>
                                  handleConnectGoogleDoc(doc.id, false)
                                }
                                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
                              >
                                ភ្ជាប់សម្រាប់បន្ថែមអត្ថបទ
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handleConnectGoogleDoc(doc.id, true)
                                }
                                className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
                              >
                                ទាញមកកែសម្រួល
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {lastSyncedAt && connectedDoc ? (
                    <div className="mt-3 text-xs text-slate-500 tabular-nums">
                      បានផ្ញើចុងក្រោយទៅ "{connectedDoc.title}" នៅ{" "}
                      {formatIsoDate(lastSyncedAt)}
                    </div>
                  ) : null}
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {/* TAB 3: KHMER VOICE COMMANDS */}
      {activeTab === "commands" && (
        <div className="mx-auto max-w-4xl">
          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <h2 className="text-lg font-bold text-slate-900">
              ពាក្យបញ្ជាសំឡេងភាសាខ្មែរ (Voice Commands)
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              អ្នកអាចនិយាយពាក្យបញ្ជាទាំងនេះក្នុងពេលកំពុងនិយាយ ដើម្បីដាក់សញ្ញាខណ្ឌ ចុះបន្ទាត់ ឬលុបប្រយោគចុងក្រោយដោយមិនបាច់ប៉ះក្តារចុច។
            </p>

            <div className="mt-5 overflow-hidden rounded-xl border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <tr>
                    <th className="px-4 py-3">ពាក្យដែលត្រូវនិយាយ</th>
                    <th className="px-4 py-3">មុខងារ</th>
                    <th className="px-4 py-3 text-right">លទ្ធផល</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {KHMER_VOICE_COMMANDS.map((cmd) => (
                    <tr key={cmd.labelKh} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-medium text-slate-900">
                        {cmd.triggers.join(" / ")}
                      </td>
                      <td className="px-4 py-3 text-slate-600">{cmd.labelKh}</td>
                      <td className="px-4 py-3 text-right font-mono text-base font-semibold text-blue-700">
                        {cmd.preview}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* TAB 4: LOCAL DRAFTS HISTORY */}
      {activeTab === "history" && (
        <div className="mx-auto max-w-4xl">
          <section className="rounded-xl border border-slate-200 bg-white p-6">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  ប្រវត្តិឯកសារព្រាង (Local Drafts)
                </h2>
                <p className="mt-1 text-xs text-slate-600">
                  ឯកសារដែលអ្នកបានរក្សាទុកក្នុងឧបករណ៍នេះ អាចបើកយកមកកែសម្រួល បញ្ចូលទៅ Google Docs ឬបញ្ជូនទៅ Apsara TTS បាន។
                </p>
              </div>
              <button
                type="button"
                onClick={saveCurrentToHistory}
                disabled={!text.trim()}
                className="rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                រក្សាទុកអត្ថបទបច្ចុប្បន្ន
              </button>
            </div>

            {drafts.length === 0 ? (
              <div className="mt-6 rounded-lg border border-dashed border-slate-200 p-10 text-center">
                <History className="mx-auto h-8 w-8 text-slate-300" />
                <p className="mt-2 text-xs text-slate-600">
                  មិនទាន់មានឯកសារព្រាងនៅក្នុងប្រវត្តិទេ។
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab("studio")}
                  className="mt-3 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  ត្រឡប់ទៅផ្ទាំងសរសេរ
                </button>
              </div>
            ) : (
              <div className="mt-5 divide-y divide-slate-100 border-t border-slate-100">
                {drafts.map((draft) => {
                  const counts = countKhmerWordsAndChars(draft.content);
                  return (
                    <div
                      key={draft.id}
                      className="flex flex-col justify-between gap-3 py-4 sm:flex-row sm:items-center"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-semibold text-slate-900">
                          {draft.title}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs tabular-nums text-slate-500">
                          <span>{formatIsoDate(draft.updatedAt)}</span>
                          <span aria-hidden="true">·</span>
                          <span>{counts.words} ពាក្យ</span>
                          <span aria-hidden="true">·</span>
                          <span>{counts.chars} តួអក្សរ</span>
                        </div>
                        <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-slate-600 khmer-prose">
                          {draft.content}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setUndoStack((prev) => [...prev.slice(-29), text]);
                            setDocTitle(draft.title);
                            setText(draft.content);
                            setActiveTab("studio");
                          }}
                          className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
                        >
                          បើកកែសម្រួល
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmState({
                              type: "delete-draft",
                              title: "លុបឯកសារព្រាងនេះ?",
                              description: `តើអ្នកប្រាកដជាចង់លុប "${draft.title}" ចេញពីប្រវត្តិឬ?`,
                              confirmLabel: "លុបចោល",
                              tone: "danger",
                              payload: draft.id,
                            })
                          }
                          aria-label={`លុប ${draft.title}`}
                          className="rounded-lg border border-slate-200 p-1.5 text-red-600 transition-colors hover:bg-red-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmState)}
        title={confirmState?.title ?? ""}
        description={confirmState?.description ?? ""}
        previewText={confirmState?.previewText}
        confirmLabel={confirmState?.confirmLabel}
        tone={confirmState?.tone}
        isLoading={confirmBusy}
        onConfirm={handleExecuteConfirm}
        onCancel={() => {
          if (!confirmBusy) setConfirmState(null);
        }}
      />
    </div>
  );
};
