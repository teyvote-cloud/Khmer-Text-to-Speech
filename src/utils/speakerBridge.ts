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
