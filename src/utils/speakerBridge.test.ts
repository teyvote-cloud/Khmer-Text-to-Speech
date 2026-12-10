import test from "node:test";
import assert from "node:assert/strict";
import { APSARA_VOICES } from "../data/unifiedCatalog";
import {
  buildSpeakerTranslationFilename,
  buildStoryboardScenesFromSpeakers,
  buildTranslationSubtitleFilename,
  formatSpeakerTranslationsSubtitle,
  formatSpeakerTranslationsTxt,
  formatSrtTimestamp,
  formatTranslatedItemsSubtitle,
  formatVttTimestamp,
  hasTranslatedSpeakerSegments,
  splitTextIntoSubtitleCues,
  type SpeakerSegment,
} from "./speakerBridge";

test("buildStoryboardScenesFromSpeakers maps male and female speakers consistently to Apsara voices", () => {
  const scenes = buildStoryboardScenesFromSpeakers(
    [
      {
        id: "seg-1",
        speakerId: "S1",
        speakerLabel: "តួអង្គប្រុស ១",
        gender: "male",
        startSec: 0,
        endSec: 2.5,
        text: "សួស្តី ម៉ាលី។",
        translations: { en: "Hello Maly." },
      },
      {
        id: "seg-2",
        speakerId: "S2",
        speakerLabel: "តួអង្គស្រី ១",
        gender: "female",
        startSec: 3.0,
        endSec: 5.2,
        text: "សួស្តី អរុណ។",
        translations: { en: "Hello Arun." },
      },
      {
        id: "seg-3",
        speakerId: "S1",
        speakerLabel: "តួអង្គប្រុស ១",
        gender: "male",
        startSec: 5.5,
        endSec: 7.5,
        text: "តើអ្នកសុខសប្បាយជាទេ?",
      },
    ],
    APSARA_VOICES,
    "original"
  );

  assert.equal(scenes.length, 3);
  const voice1 = APSARA_VOICES.find((v) => v.name === scenes[0].voice);
  const voice2 = APSARA_VOICES.find((v) => v.name === scenes[1].voice);
  assert.equal(voice1?.gender, "male");
  assert.equal(voice2?.gender, "female");
  assert.equal(scenes[0].voice, scenes[2].voice);
  assert.equal(scenes[0].pause_ms, 500);
  assert.equal(scenes[0].measuredDurationSec, 2.5);

  const kmDubScenes = buildStoryboardScenesFromSpeakers(
    [
      {
        id: "seg-km-1",
        speakerId: "S1",
        speakerLabel: "តួអង្គប្រុស ១",
        gender: "male",
        startSec: 0,
        endSec: 2.0,
        text: "Hello everyone.",
        translations: { km: "សួស្តីអ្នកទាំងអស់គ្នា។" },
      },
    ],
    APSARA_VOICES,
    "all"
  );
  assert.equal(kmDubScenes[0].text, "សួស្តីអ្នកទាំងអស់គ្នា។");
});

test("formatSpeakerTranslationsTxt exports timestamped and plain translated text accurately", () => {
  const sampleSegments: SpeakerSegment[] = [
    {
      id: "seg-1",
      speakerId: "S1",
      speakerLabel: "តួអង្គប្រុស ១",
      gender: "male",
      startSec: 0,
      endSec: 3.4,
      text: "សួស្តីអ្នកទាំងអស់គ្នា។",
      translations: {
        en: "Hello everyone.",
        zh: "大家好。",
      },
    },
    {
      id: "seg-2",
      speakerId: "S2",
      speakerLabel: "តួអង្គស្រី ១",
      gender: "female",
      startSec: 3.5,
      endSec: 6.2,
      text: "សូមស្វាគមន៍មកកាន់កម្ពុជា។",
      translations: {
        en: "Welcome to Cambodia.",
        zh: "欢迎来到柬埔寨。",
      },
    },
  ];

  assert.equal(hasTranslatedSpeakerSegments(sampleSegments), true);
  assert.equal(
    hasTranslatedSpeakerSegments([
      { ...sampleSegments[0], translations: undefined },
    ]),
    false
  );

  const labels = { en: "អង់គ្លេស (English)", zh: "ចិន (中文)" };

  // Timestamped all languages (including fallback when langView is 'original')
  const timestampedAll = formatSpeakerTranslationsTxt(sampleSegments, {
    langView: "original",
    mode: "timestamped",
    languageLabels: labels,
  });
  assert.match(timestampedAll, /\[00:00\.0 – 00:03\.4\] តួអង្គប្រុស ១ \(ប្រុស\): សួស្តីអ្នកទាំងអស់គ្នា។/);
  assert.match(timestampedAll, /- អង់គ្លេស \(English\): Hello everyone\./);
  assert.match(timestampedAll, /- ចិន \(中文\): 大家好。/);

  // Timestamped single target language
  const timestampedEn = formatSpeakerTranslationsTxt(sampleSegments, {
    langView: "en",
    mode: "timestamped",
    languageLabels: labels,
  });
  assert.equal(
    timestampedEn,
    "[00:00.0 – 00:03.4] តួអង្គប្រុស ១ (ប្រុស): Hello everyone.\n[00:03.5 – 00:06.2] តួអង្គស្រី ១ (ស្រី): Welcome to Cambodia."
  );

  // Plain single language (no timestamps/speaker tags)
  const plainEn = formatSpeakerTranslationsTxt(sampleSegments, {
    langView: "en",
    mode: "plain",
    languageLabels: labels,
  });
  assert.equal(plainEn, "Hello everyone.\nWelcome to Cambodia.");

  // Plain multi-language grouped sections
  const plainAll = formatSpeakerTranslationsTxt(sampleSegments, {
    langView: "all",
    mode: "plain",
    languageLabels: labels,
  });
  assert.match(plainAll, /=== អង់គ្លេស \(English\) ===\nHello everyone\.\nWelcome to Cambodia\./);
  assert.match(plainAll, /=== ចិន \(中文\) ===\n大家好。\n欢迎来到柬埔寨。/);

  // Filenames
  assert.equal(
    buildSpeakerTranslationFilename("ឯកសារសំឡេង", "en", "plain"),
    "ឯកសារសំឡេង-translated-plain-en.txt"
  );
  assert.equal(
    buildSpeakerTranslationFilename("ឯកសារសំឡេង", "all", "timestamped"),
    "ឯកសារសំឡេង-translated.txt"
  );
});

test("formatSpeakerTranslationsSubtitle and formatTranslatedItemsSubtitle export valid SRT and VTT", () => {
  assert.equal(formatSrtTimestamp(3.4), "00:00:03,400");
  assert.equal(formatSrtTimestamp(3.9999), "00:00:04,000");
  assert.equal(formatVttTimestamp(65.25), "00:01:05.250");

  const segments: SpeakerSegment[] = [
    {
      id: "s1",
      speakerId: "S1",
      speakerLabel: "តួអង្គប្រុស ១",
      gender: "male",
      startSec: 0,
      endSec: 2.5,
      text: "សួស្តី។",
      translations: { en: "Hello.", zh: "你好。" },
    },
    {
      id: "s2",
      speakerId: "S2",
      speakerLabel: "តួអង្គស្រី ១",
      gender: "female",
      startSec: 2.8,
      endSec: 5.1,
      text: "សុខសប្បាយជាទេ?",
      translations: { en: "How are you?", zh: "你好吗？" },
    },
  ];

  const enSrt = formatSpeakerTranslationsSubtitle(segments, {
    format: "srt",
    langView: "en",
  });
  assert.equal(
    enSrt,
    "1\n00:00:00,000 --> 00:00:02,500\nHello.\n\n2\n00:00:02,800 --> 00:00:05,100\nHow are you?\n"
  );

  const enVtt = formatSpeakerTranslationsSubtitle(segments, {
    format: "vtt",
    langView: "en",
  });
  assert.equal(
    enVtt,
    "WEBVTT\n\n1\n00:00:00.000 --> 00:00:02.500\nHello.\n\n2\n00:00:02.800 --> 00:00:05.100\nHow are you?\n"
  );

  const allVtt = formatSpeakerTranslationsSubtitle(segments, {
    format: "vtt",
    langView: "original",
    languageLabels: { en: "English", zh: "中文" },
  });
  assert.match(allVtt, /^WEBVTT\n\n/);
  assert.match(allVtt, /English: Hello\.\n中文: 你好。/);

  const cues = splitTextIntoSubtitleCues(
    "Hello everyone. Welcome to Cambodia! សួស្តីកម្ពុជា។"
  );
  assert.deepEqual(cues, [
    "Hello everyone.",
    "Welcome to Cambodia!",
    "សួស្តីកម្ពុជា។",
  ]);

  const plainSrt = formatTranslatedItemsSubtitle(
    [
      {
        code: "en",
        languageName: "English",
        translatedText: "Hello everyone. Welcome to Cambodia!",
      },
    ],
    { format: "srt" }
  );
  assert.match(plainSrt, /^1\n00:00:00,000 --> 00:00:01,800\nHello everyone\.\n\n2\n/);
  assert.match(plainSrt, /Welcome to Cambodia!/);

  const plainVtt = formatTranslatedItemsSubtitle(
    [
      {
        code: "en",
        languageName: "English",
        translatedText: "Hello everyone. Welcome to Cambodia!",
      },
    ],
    { format: "vtt" }
  );
  assert.match(plainVtt, /^WEBVTT\n\n1\n00:00:00\.000 --> /);

  assert.equal(
    buildTranslationSubtitleFilename("ឯកសារសំឡេង", "en", "srt"),
    "ឯកសារសំឡេង-translated-en.srt"
  );
  assert.equal(
    buildTranslationSubtitleFilename("ឯកសារសំឡេង", "all", "vtt"),
    "ឯកសារសំឡេង-translated.vtt"
  );
});

