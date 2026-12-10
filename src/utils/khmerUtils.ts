import type { StoryboardScene } from "../data/unifiedCatalog";

const KHMER_DIGITS = ["សូន្យ", "មួយ", "ពីរ", "បី", "បួន", "ប្រាំ", "ប្រាំមួយ", "ប្រាំពីរ", "ប្រាំបី", "ប្រាំបួន"];
const KHMER_TENS: Record<number, string> = {
  1: "ដប់",
  2: "ម្ភៃ",
  3: "សាមសិប",
  4: "សែសិប",
  5: "ហាសិប",
  6: "ហុកសិប",
  7: "ចិតសិប",
  8: "ប៉ែតសិប",
  9: "កៅសិប",
};

const KHMER_NUM_MAP: Record<string, string> = {
  "០": "0",
  "១": "1",
  "២": "2",
  "៣": "3",
  "៤": "4",
  "៥": "5",
  "៦": "6",
  "៧": "7",
  "៨": "8",
  "៩": "9",
};

export function integerToKhmerWords(n: number): string {
  if (!Number.isFinite(n) || n < 0) return String(n);
  if (n === 0) return KHMER_DIGITS[0];

  const intVal = Math.floor(n);
  if (intVal < 10) return KHMER_DIGITS[intVal];
  if (intVal < 100) {
    const tens = Math.floor(intVal / 10);
    const ones = intVal % 10;
    return ones === 0 ? KHMER_TENS[tens] : `${KHMER_TENS[tens]}${KHMER_DIGITS[ones]}`;
  }
  if (intVal < 1000) {
    const hundreds = Math.floor(intVal / 100);
    const rem = intVal % 100;
    const prefix = `${KHMER_DIGITS[hundreds]}រយ`;
    return rem === 0 ? prefix : `${prefix}${integerToKhmerWords(rem)}`;
  }
  if (intVal < 10000) {
    const thousands = Math.floor(intVal / 1000);
    const rem = intVal % 1000;
    const prefix = `${KHMER_DIGITS[thousands]}ពាន់`;
    return rem === 0 ? prefix : `${prefix}${integerToKhmerWords(rem)}`;
  }
  if (intVal < 100000) {
    const tenThousands = Math.floor(intVal / 10000);
    const rem = intVal % 10000;
    const prefix = `${KHMER_DIGITS[tenThousands]}ម៉ឺន`;
    return rem === 0 ? prefix : `${prefix}${integerToKhmerWords(rem)}`;
  }
  if (intVal < 1000000) {
    const hundredThousands = Math.floor(intVal / 100000);
    const rem = intVal % 100000;
    const prefix = `${KHMER_DIGITS[hundredThousands]}សែន`;
    return rem === 0 ? prefix : `${prefix}${integerToKhmerWords(rem)}`;
  }
  if (intVal < 1000000000) {
    const millions = Math.floor(intVal / 1000000);
    const rem = intVal % 1000000;
    const prefix = `${integerToKhmerWords(millions)}លាន`;
    return rem === 0 ? prefix : `${prefix}${integerToKhmerWords(rem)}`;
  }
  return String(intVal);
}

/**
 * Normalize Latin/Khmer numbers, percentages, and technical audio units into spoken Khmer words
 * as recommended by the VoxCPM2 Khmer TTS guide.
 */
export function normalizeKhmerText(input: string): string {
  let out = input.replace(/[០-៩]/g, (ch) => KHMER_NUM_MAP[ch] ?? ch);

  const numToKhmer = (numStr: string): string => {
    if (numStr.includes(".")) {
      const [whole, dec] = numStr.split(".");
      const decWords = dec
        .split("")
        .map((d) => KHMER_DIGITS[Number(d)] ?? d)
        .join("");
      return `${integerToKhmerWords(Number(whole))}ចុច${decWords}`;
    }
    return integerToKhmerWords(Number(numStr));
  };

  // Convert percentage numbers like 100% or 12.5%
  out = out.replace(/(\d+(?:\.\d+)?)\s*%/g, (_m, numStr: string) => `${numToKhmer(numStr)}ភាគរយ`);

  // Convert common audio/compute units (supporting integers and decimals)
  out = out.replace(/(\d+(?:\.\d+)?)\s*kHz\b/gi, (_m, n: string) => `${numToKhmer(n)}គីឡូហឺត`);
  out = out.replace(/(\d+(?:\.\d+)?)\s*Hz\b/gi, (_m, n: string) => `${numToKhmer(n)}ហឺត`);
  out = out.replace(/(\d+(?:\.\d+)?)\s*GB\b/gi, (_m, n: string) => `${numToKhmer(n)}ជីហ្គាបៃ`);
  out = out.replace(/(\d+(?:\.\d+)?)\s*fps\b/gi, (_m, n: string) => `${numToKhmer(n)}ហ្វ្រេមក្នុងមួយវិនាទី`);

  // Convert standalone decimal numbers like 3.11 or 4.5
  out = out.replace(/\b(\d+)\.(\d+)\b/g, (_m, whole: string, dec: string) => numToKhmer(`${whole}.${dec}`));

  // Convert standalone integers (up to 9 digits)
  out = out.replace(/\b\d{1,9}\b/g, (numStr) => integerToKhmerWords(Number(numStr)));

  return out;
}

/**
 * Exact TypeScript port of split_khmer_sentences() from khmer_tts.py.
 */
export function splitKhmerSentences(text: string, maxChars = 180): string[] {
  const cleaned = text.replace(/\r\n?/g, "\n").trim();
  if (!cleaned) return [];

  // Split on ellipsis or sentence-ending punctuation (។ ៕ ? ! ; newline)
  const rawParts: string[] = [];
  let start = 0;
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (ch === "." && cleaned.slice(i, i + 3) === "...") {
      let endDots = i + 3;
      while (cleaned[endDots] === ".") endDots++;
      const segment = cleaned.slice(start, i).trim();
      if (segment) rawParts.push(segment);
      i = endDots - 1;
      start = endDots;
      continue;
    }
    if ("។៕?!;\n".includes(ch)) {
      const segment = cleaned.slice(start, i + 1).trim();
      if (segment) rawParts.push(segment);
      start = i + 1;
    }
  }
  const tail = cleaned.slice(start).trim();
  if (tail) rawParts.push(tail);

  const chunks: string[] = [];
  let buffer = "";

  for (const part of rawParts) {
    if (!part) continue;
    if (part.length > maxChars) {
      if (buffer) {
        chunks.push(buffer);
        buffer = "";
      }
      const tokens = part.split(/([\s\u200b]+)/);
      let sub = "";
      for (const token of tokens) {
        if (sub.length + token.length <= maxChars) {
          sub += token;
        } else {
          if (sub.trim()) chunks.push(sub.trim());
          sub = token.trim();
          while (sub.length > maxChars) {
            chunks.push(sub.slice(0, maxChars));
            sub = sub.slice(maxChars);
          }
        }
      }
      if (sub.trim()) chunks.push(sub.trim());
      continue;
    }

    const candidate = buffer ? `${buffer} ${part}`.trim() : part;
    if (candidate.length <= maxChars) {
      buffer = candidate;
    } else {
      if (buffer) chunks.push(buffer);
      buffer = part;
    }
  }

  if (buffer) chunks.push(buffer);
  return chunks;
}

export function formatSrtTime(seconds: number): string {
  const totalMs = Math.max(0, Math.round(seconds * 1000));
  const hours = Math.floor(totalMs / 3_600_000);
  const rem1 = totalMs % 3_600_000;
  const minutes = Math.floor(rem1 / 60_000);
  const rem2 = rem1 % 60_000;
  const secs = Math.floor(rem2 / 1000);
  const ms = rem2 % 1000;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

export function estimateSpeechDurationSec(text: string): number {
  const clean = text.trim();
  if (!clean) return 1.0;
  const hasKhmer = /[\u1780-\u17FF]/.test(clean);
  const charsPerSec = hasKhmer ? 13.5 : 15.0;
  return Math.max(1.2, Number((clean.length / charsPerSec).toFixed(2)));
}

export function buildSrtFromScenes(scenes: StoryboardScene[]): string {
  let cursor = 0;
  const blocks: string[] = [];

  scenes.forEach((scene, idx) => {
    const audioDur = scene.measuredDurationSec ?? estimateSpeechDurationSec(scene.text);
    const pauseSec = Math.max(0, Number(scene.pause_ms || 0)) / 1000;
    const start = cursor;
    const end = cursor + audioDur;
    blocks.push(
      `${idx + 1}\n${formatSrtTime(start)} --> ${formatSrtTime(end)}\n${scene.text.trim()}`
    );
    cursor += audioDur + pauseSec;
  });

  return blocks.join("\n\n") + (blocks.length ? "\n" : "");
}
