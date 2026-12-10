"""Kiri TTS batch generator for external apps & workflows.
Requires: pip install openai
Usage: export KIRI_API_KEY="your_key" && python kiri-tts-client.py
"""
import os
from pathlib import Path
from openai import OpenAI

VOICES = [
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
]

client = OpenAI(
    api_key=os.environ["KIRI_API_KEY"],
    base_url="https://api.kiritts.com/v1",
)

out_dir = Path("tts_output")
out_dir.mkdir(exist_ok=True)

text = "សួស្តី! នេះគឺជាសំឡេងពី Kiri TTS សម្រាប់ប្រើប្រាស់ក្នុងកម្មវិធីផ្សេងៗ។"

for voice in VOICES:
    response = client.audio.speech.create(
        model="kiritts",
        voice=voice,
        input=text,
        response_format="mp3",
    )
    out_file = out_dir / f"{voice}.mp3"
    response.stream_to_file(out_file)
    print(f"Saved {out_file}")
