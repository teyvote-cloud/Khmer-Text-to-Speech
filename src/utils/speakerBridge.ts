import type { ApsaraVoice, StoryboardScene } from "../data/unifiedCatalog";

export type SpeakerGender = "male" | "female" | "unknown";

export interface SpeakerSegment {
  id: string;
  speakerId: string;
  speakerLabel: string;
  gender: SpeakerGender;
  startSec: number;
  endSec: number;
  text: string;
  translations?: Record<string, string>;
}

/**
 * Automatically maps each distinct speakerId + gender from diarized voice typing
 * into matching Khmer Apsara voice profiles for Storyboard / VoxCPM2 synthesis.
 */
export function buildStoryboardScenesFromSpeakers(
  segments: SpeakerSegment[],
  voices: ApsaraVoice[],
  langView: string = "original"
): StoryboardScene[] {
  const khmerMale = voices.filter(
    (v) => v.language === "Khmer" && v.gender === "male"
  );
  const khmerFemale = voices.filter(
    (v) => v.language === "Khmer" && v.gender === "female"
  );
  const fallbackMale = khmerMale.length ? khmerMale : voices.filter((v) => v.gender === "male");
  const fallbackFemale = khmerFemale.length ? khmerFemale : voices.filter((v) => v.gender === "female");

  const speakerVoiceMap = new Map<string, ApsaraVoice>();
  let maleIdx = 0;
  let femaleIdx = 0;

  return segments
    .filter((seg) => seg.text.trim().length > 0)
    .map((seg, index) => {
      const key = `${seg.speakerId}:${seg.gender}`;
      let assigned = speakerVoiceMap.get(key);

      if (!assigned) {
        if (seg.gender === "male" && fallbackMale.length > 0) {
          assigned = fallbackMale[maleIdx % fallbackMale.length];
          maleIdx += 1;
        } else if (fallbackFemale.length > 0) {
          assigned = fallbackFemale[femaleIdx % fallbackFemale.length];
          femaleIdx += 1;
        } else {
          assigned = voices[0];
        }
        if (assigned) {
          speakerVoiceMap.set(key, assigned);
        }
      }

      const nextSeg = segments[index + 1];
      const rawGapMs = nextSeg
        ? Math.round((nextSeg.startSec - seg.endSec) * 1000)
        : 350;
      const pauseMs = Math.max(150, Math.min(2000, Number.isFinite(rawGapMs) ? rawGapMs : 350));

      const lineText =
        langView !== "original" && langView !== "all" && seg.translations?.[langView]
          ? seg.translations[langView]
          : langView === "all" && seg.translations?.km
          ? seg.translations.km
          : seg.text;

      return {
        id: `scene_${String(index + 1).padStart(2, "0")}`,
        media: `assets/slide${index + 1}.png`,
        text: lineText.trim(),
        voice: assigned?.name || "Sophon",
        preset: assigned?.recommendedPreset || "storyteller",
        clone_mode: "continuation",
        pause_ms: pauseMs,
        ken_burns: true,
        measuredDurationSec:
          seg.endSec > seg.startSec
            ? Number((seg.endSec - seg.startSec).toFixed(2))
            : undefined,
      };
    });
}

export type SpeakerTranslationExportMode = "timestamped" | "plain";

function formatSpeakerTimestampSec(seconds: number): string {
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

export function hasTranslatedSpeakerSegments(
  segments: SpeakerSegment[]
): boolean {
  return segments.some(
    (s) =>
      s.translations &&
      Object.values(s.translations).some((v) => typeof v === "string" && v.trim().length > 0)
  );
}

export function formatSpeakerTranslationsTxt(
  segments: SpeakerSegment[],
  options: {
    langView?: string;
    mode?: SpeakerTranslationExportMode;
    languageLabels?: Record<string, string>;
  } = {}
): string {
  const validSegments = segments.filter((s) => s.text.trim().length > 0);
  if (validSegments.length === 0) return "";

  const availableLangs = Array.from(
    new Set(
      validSegments.flatMap((s) =>
        Object.entries(s.translations ?? {})
          .filter(([, value]) => typeof value === "string" && value.trim().length > 0)
          .map(([code]) => code)
      )
    )
  );

  const requestedView = options.langView || "all";
  const effectiveLang =
    requestedView === "original" && availableLangs.length > 0
      ? "all"
      : requestedView;
  const mode = options.mode || "timestamped";
  const labels = options.languageLabels ?? {};

  if (mode === "plain") {
    if (effectiveLang !== "all" && effectiveLang !== "original") {
      return validSegments
        .map((s) => s.translations?.[effectiveLang]?.trim() || "")
        .filter(Boolean)
        .join("\n");
    }

    if (availableLangs.length === 0) {
      return validSegments.map((s) => s.text.trim()).join("\n");
    }

    if (availableLangs.length === 1) {
      const code = availableLangs[0];
      return validSegments
        .map((s) => s.translations?.[code]?.trim() || "")
        .filter(Boolean)
        .join("\n");
    }

    return availableLangs
      .map((code) => {
        const label = labels[code] || code.toUpperCase();
        const lines = validSegments
          .map((s) => s.translations?.[code]?.trim() || "")
          .filter(Boolean);
        return lines.length > 0 ? `=== ${label} ===\n${lines.join("\n")}` : "";
      })
      .filter(Boolean)
      .join("\n\n");
  }

  return validSegments
    .map((s) => {
      const genderText =
        s.gender === "male"
          ? "ប្រុស"
          : s.gender === "female"
          ? "ស្រី"
          : "មិនច្បាស់";
      const header = `[${formatSpeakerTimestampSec(
        s.startSec
      )} – ${formatSpeakerTimestampSec(s.endSec)}] ${
        s.speakerLabel
      } (${genderText}):`;

      if (effectiveLang === "original") {
        return `${header} ${s.text.trim()}`;
      }

      if (effectiveLang === "all") {
        const trLines = Object.entries(s.translations ?? {})
          .filter(([, value]) => typeof value === "string" && value.trim().length > 0)
          .map(([code, txt]) => {
            const label = labels[code] || code.toUpperCase();
            return `  - ${label}: ${txt.trim()}`;
          })
          .join("\n");
        return trLines
          ? `${header} ${s.text.trim()}\n${trLines}`
          : `${header} ${s.text.trim()}`;
      }

      const translated = s.translations?.[effectiveLang]?.trim();
      return `${header} ${translated || s.text.trim()}`;
    })
    .join("\n");
}

export type SubtitleExportFormat = "srt" | "vtt";

export function formatSrtTimestamp(seconds: number): string {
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

export function formatVttTimestamp(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalMs = Math.round(safe * 1000);
  const hrs = Math.floor(totalMs / 3600000);
  const mins = Math.floor((totalMs % 3600000) / 60000);
  const secs = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(
    2,
    "0"
  )}:${String(secs).padStart(2, "0")}.${String(ms).padStart(3, "0")}`;
}

interface TimedSubtitleCue {
  startSec: number;
  endSec: number;
  body: string;
}

function renderTimedCues(
  cues: TimedSubtitleCue[],
  format: SubtitleExportFormat
): string {
  if (cues.length === 0) return "";
  const formatTime = format === "vtt" ? formatVttTimestamp : formatSrtTimestamp;
  const blocks = cues.map((cue, index) => {
    const start = Math.max(0, cue.startSec);
    const end = Math.max(start + 0.2, cue.endSec);
    return `${index + 1}\n${formatTime(start)} --> ${formatTime(end)}\n${cue.body}`;
  });
  return format === "vtt"
    ? `WEBVTT\n\n${blocks.join("\n\n")}\n`
    : `${blocks.join("\n\n")}\n`;
}

export function formatSpeakerTranslationsSubtitle(
  segments: SpeakerSegment[],
  options: {
    format: SubtitleExportFormat;
    langView?: string;
    includeSpeakerLabels?: boolean;
    languageLabels?: Record<string, string>;
  }
): string {
  const validSegments = segments.filter((s) => s.text.trim().length > 0);
  if (validSegments.length === 0) return "";

  const availableLangs = Array.from(
    new Set(
      validSegments.flatMap((s) =>
        Object.entries(s.translations ?? {})
          .filter(([, value]) => typeof value === "string" && value.trim().length > 0)
          .map(([code]) => code)
      )
    )
  );

  const requestedView = options.langView || "all";
  const effectiveLang =
    requestedView === "original" && availableLangs.length > 0
      ? "all"
      : requestedView;
  const labels = options.languageLabels ?? {};
  const includeSpeaker = Boolean(options.includeSpeakerLabels);

  const cues: TimedSubtitleCue[] = [];
  for (const s of validSegments) {
    let body = "";
    if (effectiveLang !== "all" && effectiveLang !== "original") {
      body = s.translations?.[effectiveLang]?.trim() || s.text.trim();
    } else if (effectiveLang === "original") {
      body = s.text.trim();
    } else {
      const trEntries = Object.entries(s.translations ?? {}).filter(
        ([, value]) => typeof value === "string" && value.trim().length > 0
      );
      if (trEntries.length === 1) {
        body = trEntries[0][1].trim();
      } else if (trEntries.length > 1) {
        body = trEntries
          .map(([code, txt]) => {
            const label = labels[code] || code.toUpperCase();
            return `${label}: ${txt.trim()}`;
          })
          .join("\n");
      } else {
        body = s.text.trim();
      }
    }

    if (!body) continue;
    const prefix = includeSpeaker && s.speakerLabel ? `[${s.speakerLabel}] ` : "";
    cues.push({
      startSec: s.startSec,
      endSec: s.endSec,
      body: `${prefix}${body}`,
    });
  }

  return renderTimedCues(cues, options.format);
}

export function splitTextIntoSubtitleCues(text: string): string[] {
  const normalized = text.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];

  const rawLines = normalized
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);

  const sentences: string[] = [];
  for (const line of rawLines) {
    // Split on English/Khmer punctuation followed by whitespace or CJK sentence marks
    const parts = line
      .replace(/([។៕。！？])/g, "$1\n")
      .replace(/([.!?]+)\s+/g, "$1\n")
      .split("\n")
      .map((p) => p.trim())
      .filter(Boolean);

    for (const part of parts) {
      if (part.length <= 110 || !part.includes(" ")) {
        sentences.push(part);
        continue;
      }
      // Wrap very long spaced sentences into ~85 char subtitle lines
      const words = part.split(/\s+/);
      let current = "";
      for (const word of words) {
        if (!current) {
          current = word;
        } else if (current.length + 1 + word.length <= 85) {
          current += ` ${word}`;
        } else {
          sentences.push(current);
          current = word;
        }
      }
      if (current) sentences.push(current);
    }
  }

  return sentences;
}

export interface TranslationSubtitleSourceItem {
  code: string;
  languageName: string;
  translatedText: string;
}

export function formatTranslatedItemsSubtitle(
  items: TranslationSubtitleSourceItem[],
  options: {
    format: SubtitleExportFormat;
    languageLabels?: Record<string, string>;
  }
): string {
  const validItems = items.filter((item) => item.translatedText.trim().length > 0);
  if (validItems.length === 0) return "";

  const labels = options.languageLabels ?? {};
  const splitPerLang = validItems.map((item) => ({
    code: item.code,
    label: labels[item.code] || item.languageName || item.code.toUpperCase(),
    cues: splitTextIntoSubtitleCues(item.translatedText),
  }));

  const maxCueCount = Math.max(...splitPerLang.map((entry) => entry.cues.length), 0);
  if (maxCueCount === 0) return "";

  const timedCues: TimedSubtitleCue[] = [];
  let cursor = 0;

  for (let i = 0; i < maxCueCount; i++) {
    let body = "";
    let charLength = 0;

    if (splitPerLang.length === 1) {
      body = splitPerLang[0].cues[i] || "";
      charLength = body.length;
    } else {
      const lines = splitPerLang
        .map((entry) => {
          const line = entry.cues[i];
          return line ? `${entry.label}: ${line}` : "";
        })
        .filter(Boolean);
      body = lines.join("\n");
      charLength = splitPerLang.reduce(
        (maxLen, entry) => Math.max(maxLen, (entry.cues[i] || "").length),
        0
      );
    }

    if (!body) continue;
    const duration = Math.max(1.8, Math.min(6.5, Number((charLength / 13).toFixed(2))));
    const startSec = Number(cursor.toFixed(3));
    const endSec = Number((cursor + duration).toFixed(3));
    timedCues.push({ startSec, endSec, body });
    cursor = Number((endSec + 0.1).toFixed(3));
  }

  return renderTimedCues(timedCues, options.format);
}

export function buildSpeakerTranslationFilename(
  docTitle: string,
  langView: string,
  mode: SpeakerTranslationExportMode
): string {
  const base = (docTitle || "khmer-speakers")
    .trim()
    .replace(/[\\/:*?"<>|]+/g, "-") || "khmer-speakers";
  const langPart =
    langView && langView !== "all" && langView !== "original"
      ? `-${langView}`
      : "";
  const modePart = mode === "plain" ? "-translated-plain" : "-translated";
  return `${base}${modePart}${langPart}.txt`;
}

export function buildTranslationSubtitleFilename(
  docTitle: string,
  langCode: string,
  format: SubtitleExportFormat
): string {
  const base = (docTitle || "khmer-translations")
    .trim()
    .replace(/[\\/:*?"<>|]+/g, "-") || "khmer-translations";
  const langPart =
    langCode && langCode !== "all" && langCode !== "original"
      ? `-${langCode}`
      : "";
  return `${base}-translated${langPart}.${format}`;
}

