// Kiri TTS batch generator for Node.js & automation tools.
// Usage: KIRI_API_KEY="your_key" node kiri-tts-client.mjs
import { mkdir, writeFile } from "node:fs/promises";

const VOICES = [
  "Maly",
  "Arun",
  "Bora",
  "Borey",
  "Bosba",
  "Chanda",
  "Dara",
  "Emma",
  "Ethan",
  "James",
  "Mey",
  "Neary",
  "Nita",
  "Olivia",
  "Oudom",
  "Phanin",
  "Rithy",
  "Seth",
  "Setha",
  "Soklin",
  "Sophon",
  "Sota",
  "Theary"
];
const API_KEY = process.env.KIRI_API_KEY;
if (!API_KEY) throw new Error("Missing KIRI_API_KEY environment variable.");

await mkdir("tts_output", { recursive: true });
const input = "សួស្តី! នេះគឺជាសំឡេងពី Kiri TTS សម្រាប់ប្រើប្រាស់ក្នុងកម្មវិធីផ្សេងៗ។";

for (const voice of VOICES) {
  const res = await fetch("https://api.kiritts.com/v1/audio/speech", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: "kiritts",
      voice,
      input,
      response_format: "mp3",
    }),
  });
  if (!res.ok) throw new Error(`Failed for ${voice}: ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  await writeFile(`tts_output/${voice}.mp3`, buf);
  console.log(`Saved tts_output/${voice}.mp3`);
}
