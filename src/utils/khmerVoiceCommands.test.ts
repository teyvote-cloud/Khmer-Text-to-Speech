import test from "node:test";
import assert from "node:assert/strict";
import {
  appendKhmerSegment,
  countKhmerWordsAndChars,
  processKhmerVoiceText,
  stripStrayThaiFromKhmer,
} from "./khmerVoiceCommands";

test("stripStrayThaiFromKhmer removes Thai script while preserving Khmer and spaces", () => {
  const input = "សួស្តី สวัสดี កម្ពុជា";
  assert.equal(stripStrayThaiFromKhmer(input), "សួស្តី កម្ពុជា");
});

test("processKhmerVoiceText converts spoken punctuation and undo voice commands", () => {
  assert.deepEqual(processKhmerVoiceText("សញ្ញាខណ្ឌ", true), {
    action: "insert",
    text: "។",
  });
  assert.deepEqual(processKhmerVoiceText("បន្ទាត់ថ្មី", true), {
    action: "insert",
    text: "\n",
  });
  assert.deepEqual(processKhmerVoiceText("លុបពាក្យចុងក្រោយ", true), {
    action: "undo",
    text: "",
  });
  assert.deepEqual(processKhmerVoiceText("សួស្តី ខណ្ឌ", true), {
    action: "insert",
    text: "សួស្តី ។",
  });
  assert.deepEqual(processKhmerVoiceText("សញ្ញាខណ្ឌ", false), {
    action: "insert",
    text: "សញ្ញាខណ្ឌ",
  });
});

test("appendKhmerSegment attaches punctuation directly and spaces phrases properly", () => {
  assert.equal(appendKhmerSegment("", "សួស្តី", true), "សួស្តី");
  assert.equal(appendKhmerSegment("សួស្តី", "។", true), "សួស្តី។");
  assert.equal(
    appendKhmerSegment("សួស្តី។", "សុខសប្បាយ", false),
    "សួស្តី។ សុខសប្បាយ"
  );
  assert.equal(
    appendKhmerSegment("សួស្តី", "កម្ពុជា", true),
    "សួស្តី កម្ពុជា"
  );
});

test("countKhmerWordsAndChars counts characters, lines, and Khmer words", () => {
  const stats = countKhmerWordsAndChars("សួស្តី កម្ពុជា។\nជួបគ្នាថ្មី");
  assert.equal(stats.lines, 2);
  assert.ok(stats.chars > 0);
  assert.ok(stats.words >= 3);
});
