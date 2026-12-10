import test from "node:test";
import assert from "node:assert/strict";
import { APSARA_VOICES } from "../data/unifiedCatalog";
import { buildStoryboardScenesFromSpeakers } from "./speakerBridge";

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
});
