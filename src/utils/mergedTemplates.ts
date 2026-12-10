import JSZip from "jszip";
import {
  VOICE_PRESETS,
  type ApsaraVoice,
  type StoryboardProject,
  type VoicePreset,
} from "../data/unifiedCatalog";
import { buildSrtFromScenes } from "./khmerUtils";

export function generateUnifiedManifestJson(
  voices: ApsaraVoice[],
  presets: Record<string, VoicePreset> = VOICE_PRESETS
): string {
  const payload = {
    name: "ApsaraVox Zero-API Unified Voice & Preset Manifest",
    mode: "local-voxcpm2-voice-cloning",
    apiKeyRequired: false,
    voxcpm2DefaultModel: "ravuthz/VoxCPM2-khmer",
    voxcpm2BaseModel: "openbmb/VoxCPM2",
    sampleRateHz: 48000,
    totalVoices: voices.length,
    presets,
    voices: voices.map((v) => ({
      id: v.id,
      name: v.name,
      language: v.language,
      gender: v.gender,
      category: v.category,
      format: v.format,
      filePath: v.filePath,
      refText: v.refText,
      recommendedPreset: v.recommendedPreset,
    })),
  };
  return JSON.stringify(payload, null, 2);
}

export function generateUnifiedVoicesCsv(voices: ApsaraVoice[]): string {
  const header = [
    "id",
    "name",
    "language",
    "gender",
    "category",
    "format",
    "filename",
    "recommended_preset",
    "ref_text",
  ];
  const rows = voices.map((v) =>
    [
      v.id,
      v.name,
      v.language,
      v.gender,
      v.category,
      v.format,
      v.filePath,
      v.recommendedPreset,
      v.refText.replace(/"/g, '""'),
    ]
      .map((cell) => `"${cell}"`)
      .join(",")
  );
  return "\uFEFF" + [header.map((h) => `"${h}"`).join(","), ...rows].join("\r\n") + "\r\n";
}

export function generateInstallVoxcpm2Ps1(): string {
  return `<#
.SYNOPSIS
    Install ApsaraVox (VoxCPM2 Khmer TTS) locally in an isolated Python 3.11 environment.
.DESCRIPTION
    Sets up uv + Python 3.11 + PyTorch + VoxCPM2 without touching system Python.
#>
param(
    [string]$InstallDir = "$env:USERPROFILE\\voxcpm2-khmer",
    [string]$ModelId = "ravuthz/VoxCPM2-khmer",
    [switch]$CpuOnly,
    [switch]$DownloadModel
)

$ErrorActionPreference = "Stop"

Write-Host "=== ApsaraVox (VoxCPM2 Khmer TTS) Local Installer ===" -ForegroundColor Cyan
Write-Host "Install directory: $InstallDir"

# 1. Ensure uv is available (handles Python 3.11 cleanly even if system Python is 3.13+)
if (-not (Get-Command uv -ErrorAction SilentlyContinue)) {
    Write-Host "[1/5] Installing uv package manager..." -ForegroundColor Yellow
    powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"
    $env:Path = "$env:USERPROFILE\\.local\\bin;$env:USERPROFILE\\.cargo\\bin;$env:Path"
    if (-not (Get-Command uv -ErrorAction SilentlyContinue)) {
        throw "uv installation failed or is not on PATH. Restart PowerShell and retry."
    }
} else {
    Write-Host "[1/5] uv already installed." -ForegroundColor Green
}

# 2. Check GPU VRAM
$useCuda = -not $CpuOnly
if ($useCuda) {
    $gpuInfo = & nvidia-smi --query-gpu=name,memory.total --format=csv,noheader 2>$null
    if ($LASTEXITCODE -eq 0 -and $gpuInfo) {
        Write-Host "[2/5] Detected NVIDIA GPU: $gpuInfo" -ForegroundColor Green
        if ($gpuInfo -match "(\\d+)\\s*MiB") {
            $vramMb = [int]$Matches[1]
            if ($vramMb -lt 7500) {
                Write-Warning "GPU VRAM is \${vramMb} MiB (< 8 GB). Standard VoxCPM2 BF16/FP16 usually needs ~8 GB VRAM. CUDA PyTorch will still be installed, but use '--device cpu --no-optimize' or see references/low_vram_gguf_guide.md if CUDA runs out of memory."
            }
        }
    } else {
        Write-Warning "[2/5] No NVIDIA GPU detected via nvidia-smi. Switching to CPU PyTorch."
        $useCuda = $false
    }
} else {
    Write-Host "[2/5] CpuOnly flag set. Installing CPU PyTorch." -ForegroundColor Yellow
}

# 3. Create isolated Python 3.11 virtual environment
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
$venvPath = Join-Path $InstallDir ".venv"
Write-Host "[3/5] Creating Python 3.11 virtual environment at $venvPath..." -ForegroundColor Cyan
uv venv $venvPath --python 3.11 --seed
$pythonExe = Join-Path $venvPath "Scripts\\python.exe"

# 4. Install PyTorch + VoxCPM
Write-Host "[4/5] Installing PyTorch and VoxCPM packages..." -ForegroundColor Cyan
if ($useCuda) {
    uv pip install --python $pythonExe torch torchaudio --index-url https://download.pytorch.org/whl/cu124
} else {
    uv pip install --python $pythonExe torch torchaudio
}
uv pip install --python $pythonExe voxcpm soundfile numpy scipy fastapi uvicorn python-multipart zeroconf faster-whisper transformers google-genai "huggingface_hub[cli]"

# 5. Verify installation & optionally download model
Write-Host "[5/5] Verifying installation..." -ForegroundColor Cyan
& $pythonExe -c "import torch, soundfile, fastapi, zeroconf; from voxcpm import VoxCPM; print('PyTorch:', torch.__version__, '| CUDA available:', torch.cuda.is_available())"

if ($DownloadModel) {
    Write-Host "Pre-downloading model weights for $ModelId..." -ForegroundColor Cyan
    & $pythonExe -c "from huggingface_hub import snapshot_download; print('Downloaded to:', snapshot_download('$ModelId'))"
}

Write-Host ""
Write-Host "=== Installation Complete ===" -ForegroundColor Green
Write-Host "Python executable: $pythonExe"
Write-Host "1) Run Khmer TTS:   & \`"$pythonExe\`" \`"$PSScriptRoot\\khmer_tts.py\`" --voice Sophon --text \`"សួស្តី!\`" --output test.wav"
Write-Host "2) Run 3-Engine STT: & \`"$pythonExe\`" \`"$PSScriptRoot\\khmer_stt.py\`" --audio test.wav --engine auto"
Write-Host "3) Start Unified Server (TTS + STT + mDNS Auto-Discovery): & \`"$pythonExe\`" \`"$PSScriptRoot\\tts_server.py\`" --host 0.0.0.0 --port 8765"
`;
}

export function generateUnifiedKhmerTtsPy(): string {
  return `"""Zero-API-Key Khmer TTS & Voice Cloning Engine (VoxCPM2 48 kHz + 23 Apsara Voice Profiles)."""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

import numpy as np
import soundfile as sf

ROOT_DIR = Path(__file__).resolve().parent.parent
MANIFEST_PATH = ROOT_DIR / "resources" / "unified_voices.json"
PRESETS_PATH = ROOT_DIR / "resources" / "voice_presets.json"
DEFAULT_MODEL = "ravuthz/VoxCPM2-khmer"


def load_unified_manifest(
    manifest_path: Path = MANIFEST_PATH,
    presets_path: Path = PRESETS_PATH,
) -> dict[str, Any]:
    data: dict[str, Any] = {"presets": {}, "voices": []}
    if manifest_path.exists():
        data = json.loads(manifest_path.read_text(encoding="utf-8"))
    if not data.get("presets") and presets_path.exists():
        data["presets"] = json.loads(presets_path.read_text(encoding="utf-8"))
    return data


def find_voice_entry(manifest: dict[str, Any], voice_name: str | None) -> dict[str, Any] | None:
    if not voice_name:
        return None
    target = voice_name.strip().lower()
    for voice in manifest.get("voices", []):
        if voice.get("name", "").lower() == target or str(voice.get("id", "")) == target:
            return voice
    return None


KHMER_DIGITS = ["សូន្យ", "មួយ", "ពីរ", "បី", "បួន", "ប្រាំ", "ប្រាំមួយ", "ប្រាំពីរ", "ប្រាំបី", "ប្រាំបួន"]
KHMER_TENS = {
    1: "ដប់",
    2: "ម្ភៃ",
    3: "សាមសិប",
    4: "សែសិប",
    5: "ហាសិប",
    6: "ហុកសិប",
    7: "ចិតសិប",
    8: "ប៉ែតសិប",
    9: "កៅសិប",
}
KHMER_NUM_TRANS = str.maketrans("០១២៣៤៥៦៧៨៩", "0123456789")


def integer_to_khmer_words(n: int) -> str:
    """Convert a non-negative integer into spoken Khmer words."""
    if n < 0:
        return str(n)
    if n == 0:
        return KHMER_DIGITS[0]
    if n < 10:
        return KHMER_DIGITS[n]
    if n < 100:
        tens, ones = divmod(n, 10)
        return KHMER_TENS[tens] if ones == 0 else f"{KHMER_TENS[tens]}{KHMER_DIGITS[ones]}"
    if n < 1000:
        hundreds, rem = divmod(n, 100)
        prefix = f"{KHMER_DIGITS[hundreds]}រយ"
        return prefix if rem == 0 else f"{prefix}{integer_to_khmer_words(rem)}"
    if n < 10000:
        thousands, rem = divmod(n, 1000)
        prefix = f"{KHMER_DIGITS[thousands]}ពាន់"
        return prefix if rem == 0 else f"{prefix}{integer_to_khmer_words(rem)}"
    if n < 100000:
        ten_thousands, rem = divmod(n, 10000)
        prefix = f"{KHMER_DIGITS[ten_thousands]}ម៉ឺន"
        return prefix if rem == 0 else f"{prefix}{integer_to_khmer_words(rem)}"
    if n < 1000000:
        hundred_thousands, rem = divmod(n, 100000)
        prefix = f"{KHMER_DIGITS[hundred_thousands]}សែន"
        return prefix if rem == 0 else f"{prefix}{integer_to_khmer_words(rem)}"
    if n < 1000000000:
        millions, rem = divmod(n, 1000000)
        prefix = f"{integer_to_khmer_words(millions)}លាន"
        return prefix if rem == 0 else f"{prefix}{integer_to_khmer_words(rem)}"
    return str(n)


def normalize_khmer_text(text: str) -> str:
    """Normalize Khmer/Latin numbers, percentages, and tech units into spoken Khmer words."""
    out = text.translate(KHMER_NUM_TRANS)

    def _num_to_khmer(num_str: str) -> str:
        if "." in num_str:
            whole, dec = num_str.split(".", 1)
            dec_words = "".join(KHMER_DIGITS[int(ch)] for ch in dec)
            return f"{integer_to_khmer_words(int(whole))}ចុច{dec_words}"
        return integer_to_khmer_words(int(num_str))

    out = re.sub(r"(\\d+(?:\\.\\d+)?)\\s*%", lambda m: f"{_num_to_khmer(m.group(1))}ភាគរយ", out)
    out = re.sub(r"(\\d+(?:\\.\\d+)?)\\s*kHz\\b", lambda m: f"{_num_to_khmer(m.group(1))}គីឡូហឺត", out, flags=re.IGNORECASE)
    out = re.sub(r"(\\d+(?:\\.\\d+)?)\\s*Hz\\b", lambda m: f"{_num_to_khmer(m.group(1))}ហឺត", out, flags=re.IGNORECASE)
    out = re.sub(r"(\\d+(?:\\.\\d+)?)\\s*GB\\b", lambda m: f"{_num_to_khmer(m.group(1))}ជីហ្គាបៃ", out, flags=re.IGNORECASE)
    out = re.sub(r"(\\d+(?:\\.\\d+)?)\\s*fps\\b", lambda m: f"{_num_to_khmer(m.group(1))}ហ្វ្រេមក្នុងមួយវិនាទី", out, flags=re.IGNORECASE)
    out = re.sub(r"\\b(\\d+)\\.(\\d+)\\b", lambda m: _num_to_khmer(f"{m.group(1)}.{m.group(2)}"), out)
    out = re.sub(r"\\b\\d{1,9}\\b", lambda m: integer_to_khmer_words(int(m.group(0))), out)
    return out


def set_deterministic_seed(seed: int | None) -> None:
    """Fix PyTorch/CUDA RNG seed when reproducible voice output is requested."""
    if seed is None:
        return
    import torch

    torch.manual_seed(seed)
    if torch.cuda.is_available():
        torch.cuda.manual_seed_all(seed)


def split_khmer_sentences(text: str, max_chars: int = 180) -> list[str]:
    """Split Khmer/multilingual text into natural chunks on sentence boundaries."""
    cleaned = re.sub(r"\\r\\n?", "\\n", text).strip()
    if not cleaned:
        return []

    raw_parts = re.split(r"(?:\\.{3,}|(?<=[។៕?!;\\n]))\\s*", cleaned)
    chunks: list[str] = []
    buffer = ""

    for part in raw_parts:
        part = part.strip()
        if not part:
            continue
        if len(part) > max_chars:
            if buffer:
                chunks.append(buffer)
                buffer = ""
            words = re.split(r"([\\s\\u200b]+)", part)
            sub = ""
            for token in words:
                if len(sub) + len(token) <= max_chars:
                    sub += token
                else:
                    if sub.strip():
                        chunks.append(sub.strip())
                    sub = token.strip()
                    while len(sub) > max_chars:
                        chunks.append(sub[:max_chars])
                        sub = sub[max_chars:]
            if sub.strip():
                chunks.append(sub.strip())
            continue

        candidate = f"{buffer} {part}".strip() if buffer else part
        if len(candidate) <= max_chars:
            buffer = candidate
        else:
            if buffer:
                chunks.append(buffer)
            buffer = part

    if buffer:
        chunks.append(buffer)
    return chunks


def trim_silence(
    audio: np.ndarray,
    sample_rate: int,
    threshold: float = 0.008,
    pad_ms: int = 60,
) -> np.ndarray:
    """Trim leading and trailing silence while preserving a short natural pad."""
    if audio.size == 0:
        return audio
    mask = np.abs(audio) > threshold
    if not np.any(mask):
        return audio
    indices = np.where(mask)[0]
    pad = int(sample_rate * (pad_ms / 1000.0))
    return audio[max(0, int(indices[0]) - pad) : min(audio.shape[0], int(indices[-1]) + pad + 1)]


def build_prompt_text(text: str, style: str | None) -> str:
    """Prepend VoxCPM2 natural-language voice design tag if provided."""
    if style and not text.lstrip().startswith("("):
        return f"({style.strip()}) {text}"
    return text


def load_voxcpm_model(
    model_id: str,
    device: str,
    optimize: bool,
    lora_path: str | None = None,
    lora_r: int = 32,
    lora_alpha: int = 16,
    fallback_cpu: bool = True,
):
    """Load VoxCPM2 with optional LoRA weights and automatic CPU fallback on OOM."""
    import torch
    from voxcpm import VoxCPM

    chosen_device = device
    if chosen_device == "auto" and torch.cuda.is_available():
        _free, total_bytes = torch.cuda.mem_get_info(0)
        total_gb = total_bytes / (1024**3)
        if total_gb < 7.2:
            print(
                f"[Notice] GPU VRAM is {total_gb:.1f} GB (< ~8 GB). Attempting load; use --device cpu --no-optimize or GGUF Q8_0 if OOM occurs.",
                file=sys.stderr,
            )

    kwargs: dict[str, Any] = {
        "load_denoiser": False,
        "device": chosen_device,
        "optimize": optimize,
    }
    if lora_path:
        from voxcpm.model.voxcpm import LoRAConfig

        kwargs["lora_config"] = LoRAConfig(
            enable_lm=True, enable_dit=True, r=lora_r, alpha=lora_alpha
        )
        kwargs["lora_weights_path"] = lora_path

    try:
        return VoxCPM.from_pretrained(model_id, **kwargs)
    except RuntimeError as exc:
        if fallback_cpu and "out of memory" in str(exc).lower() and chosen_device != "cpu":
            print("[Fallback] CUDA OOM. Reloading on CPU...", file=sys.stderr)
            torch.cuda.empty_cache()
            kwargs["device"] = "cpu"
            kwargs["optimize"] = False
            return VoxCPM.from_pretrained(model_id, **kwargs)
        raise


def synthesize_voxcpm_text(
    model: Any,
    text: str,
    style: str | None = None,
    reference_wav: str | None = None,
    prompt_wav: str | None = None,
    prompt_text: str | None = None,
    cfg_value: float = 2.0,
    inference_timesteps: int = 10,
    max_chars: int = 180,
    sentence_pause_ms: int = 180,
    do_trim: bool = True,
    normalize: bool = True,
    seed: int | None = None,
) -> tuple[np.ndarray, int]:
    set_deterministic_seed(seed)
    sample_rate = getattr(getattr(model, "tts_model", None), "sample_rate", 48000)
    prepared_text = normalize_khmer_text(text) if normalize else text
    chunks = split_khmer_sentences(prepared_text, max_chars=max_chars)
    if not chunks:
        return np.zeros(int(sample_rate * 0.2), dtype=np.float32), sample_rate

    pause_samples = int(sample_rate * (sentence_pause_ms / 1000.0))
    silence = np.zeros(pause_samples, dtype=np.float32)
    segments: list[np.ndarray] = []

    for idx, chunk in enumerate(chunks):
        rendered_text = build_prompt_text(chunk, style)
        gen_kwargs: dict[str, Any] = {
            "text": rendered_text,
            "cfg_value": cfg_value,
            "inference_timesteps": inference_timesteps,
        }
        if reference_wav:
            gen_kwargs["reference_wav_path"] = reference_wav
        if prompt_wav and prompt_text:
            gen_kwargs["prompt_wav_path"] = prompt_wav
            gen_kwargs["prompt_text"] = prompt_text

        wav = np.asarray(model.generate(**gen_kwargs), dtype=np.float32).squeeze()
        segments.append(trim_silence(wav, sample_rate) if do_trim else wav)
        if idx < len(chunks) - 1 and pause_samples > 0:
            segments.append(silence)

    return np.concatenate(segments), sample_rate


def resolve_voice_and_style(
    item: dict[str, Any],
    manifest: dict[str, Any],
    ref_dir: Path,
    default_preset: str | None,
    default_voice: str | None,
    cli_ref_wav: str | None = None,
    cli_prompt_wav: str | None = None,
    cli_prompt_text: str | None = None,
    cli_cfg_value: float | None = None,
    cli_steps: int | None = None,
) -> dict[str, Any]:
    presets = manifest.get("presets", {})
    voice_name = item.get("voice") or default_voice
    voice_entry = find_voice_entry(manifest, voice_name)

    preset_key = (
        item.get("preset")
        or (voice_entry.get("recommendedPreset") if voice_entry else None)
        or default_preset
    )
    preset = presets.get(preset_key or "", {})

    style = item.get("style") if "style" in item else preset.get("style")
    cfg_value = (
        float(item["cfg_value"])
        if item.get("cfg_value") is not None
        else (
            cli_cfg_value
            if cli_cfg_value is not None
            else float(preset.get("cfg_value", 2.0))
        )
    )
    steps = (
        int(item["inference_timesteps"])
        if item.get("inference_timesteps") is not None
        else (
            cli_steps
            if cli_steps is not None
            else int(preset.get("inference_timesteps", 10))
        )
    )

    clone_mode = item.get("clone_mode", "continuation")
    prompt_wav = item.get("prompt_wav") or cli_prompt_wav
    prompt_text = item.get("prompt_text") or cli_prompt_text
    reference_wav = item.get("reference_wav") or cli_ref_wav

    # Auto-wire Apsara voice sample + refText from unified_voices.json for local VoxCPM2 cloning
    if clone_mode != "style_only" and voice_entry and not (prompt_wav or reference_wav):
        candidate = ref_dir / voice_entry["filePath"]
        if candidate.exists():
            if clone_mode == "zeroshot":
                reference_wav = str(candidate)
            else:
                prompt_wav = str(candidate)
                prompt_text = voice_entry["refText"]
        else:
            print(
                f"[Style Fallback] Sample '{candidate}' not found locally; synthesizing with VoxCPM2 style preset '{preset_key}'.",
                file=sys.stderr,
            )

    return {
        "voice_name": voice_entry["name"] if voice_entry else (voice_name or "Custom"),
        "style": style,
        "cfg_value": cfg_value,
        "inference_timesteps": steps,
        "prompt_wav": prompt_wav,
        "prompt_text": prompt_text,
        "reference_wav": reference_wav,
    }


def write_audio_output(out_path: Path, wav: np.ndarray, sr: int) -> None:
    """Write synthesized audio as WAV or MP3 (via FFmpeg when extension is .mp3)."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    if out_path.suffix.lower() != ".mp3":
        sf.write(str(out_path), wav, sr)
        return
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
        tmp_wav = Path(tmp.name)
    try:
        sf.write(str(tmp_wav), wav, sr)
        subprocess.run(
            ["ffmpeg", "-y", "-i", str(tmp_wav), "-vn", "-c:a", "libmp3lame", "-b:a", "192k", str(out_path)],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
    finally:
        tmp_wav.unlink(missing_ok=True)


def run_batch(args: argparse.Namespace, manifest: dict[str, Any]) -> None:
    """Synthesize a batch JSON list of items in one model load (with skip/resume + merge)."""
    items = json.loads(Path(args.batch_json).read_text(encoding="utf-8"))
    out_dir = Path(args.output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    ref_dir = Path(args.reference_dir)

    vox_model = load_voxcpm_model(
        model_id=args.model,
        device=args.device,
        optimize=not args.no_optimize,
        lora_path=args.lora_path,
        lora_r=args.lora_r,
        lora_alpha=args.lora_alpha,
        fallback_cpu=not args.no_cpu_fallback,
    )

    results: list[dict[str, Any]] = []
    merged_segments: list[np.ndarray] = []
    merged_sr = 48000

    for idx, item in enumerate(items):
        item_id = item.get("id") or f"line_{idx + 1:03d}"
        if "clone_mode" not in item:
            item["clone_mode"] = args.clone_mode
        resolved = resolve_voice_and_style(
            item,
            manifest,
            ref_dir,
            args.preset,
            args.voice,
            args.reference_wav,
            args.prompt_wav,
            args.prompt_text,
            args.cfg_value,
            args.inference_timesteps,
        )
        out_wav = out_dir / f"{item_id}.wav"

        if not args.overwrite and out_wav.exists():
            wav, sr = sf.read(str(out_wav), dtype="float32")
            dur = round(float(wav.shape[0]) / float(sr), 3)
            print(f"[{idx + 1}/{len(items)}] [SKIP] {out_wav.name} ({dur:.2f}s) | voice={resolved['voice_name']}")
        else:
            wav, sr = synthesize_voxcpm_text(
                vox_model,
                item["text"],
                style=item["style"] if "style" in item else (args.style if args.style is not None else resolved["style"]),
                reference_wav=resolved["reference_wav"],
                prompt_wav=resolved["prompt_wav"],
                prompt_text=resolved["prompt_text"],
                cfg_value=resolved["cfg_value"],
                inference_timesteps=resolved["inference_timesteps"],
                max_chars=args.max_chars,
                sentence_pause_ms=args.sentence_pause_ms,
                do_trim=not args.no_trim,
                normalize=not args.no_normalize,
                seed=args.seed,
            )
            sf.write(str(out_wav), wav, sr)
            dur = round(float(wav.shape[0]) / float(sr), 3)
            print(f"[{idx + 1}/{len(items)}] {out_wav.name} ({dur:.2f}s) | voice={resolved['voice_name']}")

        merged_sr = sr
        merged_segments.append(np.asarray(wav, dtype=np.float32).squeeze())
        pause_ms = int(item.get("pause_ms", args.sentence_pause_ms))
        if idx < len(items) - 1 and pause_ms > 0:
            merged_segments.append(np.zeros(int(sr * (pause_ms / 1000.0)), dtype=np.float32))

        results.append({
            "id": item_id,
            "voice": resolved["voice_name"],
            "wav_path": str(out_wav),
            "sample_rate": sr,
            "duration_sec": dur,
            "text": item["text"],
        })

    manifest_path = out_dir / "audio_manifest.json"
    manifest_path.write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Batch complete: {len(results)} WAV files written to {out_dir}")

    if args.merge_output and merged_segments:
        merged_wav = np.concatenate(merged_segments)
        merge_path = Path(args.merge_output)
        write_audio_output(merge_path, merged_wav, merged_sr)
        print(f"Merged audio: {merge_path} ({merged_wav.shape[0] / merged_sr:.2f}s)")


def main() -> None:
    parser = argparse.ArgumentParser(description="ApsaraVox Zero-API Khmer TTS (VoxCPM2 + 23 Apsara Voice Profiles)")
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--text", help="Khmer/multilingual text to speak")
    source.add_argument("--text-file", help="Path to UTF-8 text file")
    source.add_argument("--batch-json", help="Batch JSON file")

    parser.add_argument("--voice", default="Sophon", help="Apsara voice profile name (e.g. Sophon, Maly, Sota)")
    parser.add_argument("--clone-mode", default="continuation", choices=["continuation", "zeroshot", "style_only"])
    parser.add_argument("--preset", default=None, help="VoxCPM2 preset (news_anchor, storyteller, short_reel, teacher)")
    parser.add_argument("--style", default=None, help="Explicit VoxCPM2 style description")
    parser.add_argument("--reference-wav", default=None, help="Override zero-shot reference WAV/MP3")
    parser.add_argument("--prompt-wav", default=None, help="Override continuation prompt WAV/MP3")
    parser.add_argument("--prompt-text", default=None, help="Override transcript of --prompt-wav")

    parser.add_argument("--manifest", default=str(MANIFEST_PATH), help="Unified voices JSON manifest")
    parser.add_argument("--reference-dir", default="voices", help="Folder holding local Apsara .mp3/.wav samples")
    parser.add_argument("--model", default=DEFAULT_MODEL, help="Hugging Face model ID or local folder")
    parser.add_argument("--device", default="auto", choices=["auto", "cpu", "cuda", "mps"])
    parser.add_argument("--no-optimize", action="store_true", help="Disable torch.compile")
    parser.add_argument("--no-cpu-fallback", action="store_true", help="Fail instead of CPU fallback on OOM")
    parser.add_argument("--lora-path", default=None, help="Optional LoRA weights path or HF repo")
    parser.add_argument("--lora-r", type=int, default=32)
    parser.add_argument("--lora-alpha", type=int, default=16)
    parser.add_argument("--cfg-value", type=float, default=None)
    parser.add_argument("--inference-timesteps", type=int, default=None)
    parser.add_argument("--output", default="output.wav")
    parser.add_argument("--output-dir", default="tts_out")
    parser.add_argument("--merge-output", default=None, help="Optional merged WAV path in batch mode")
    parser.add_argument("--overwrite", action="store_true", help="Re-synthesize existing batch WAVs")
    parser.add_argument("--max-chars", type=int, default=180)
    parser.add_argument("--sentence-pause-ms", type=int, default=180)
    parser.add_argument("--seed", type=int, default=42, help="Deterministic RNG seed (default: 42)")
    parser.add_argument("--no-normalize", action="store_true", help="Skip Khmer digit/unit normalization")
    parser.add_argument("--no-trim", action="store_true")
    args = parser.parse_args()

    manifest = load_unified_manifest(Path(args.manifest))
    if args.batch_json:
        run_batch(args, manifest)
        return

    ref_dir = Path(args.reference_dir)
    vox_model = load_voxcpm_model(
        model_id=args.model,
        device=args.device,
        optimize=not args.no_optimize,
        lora_path=args.lora_path,
        lora_r=args.lora_r,
        lora_alpha=args.lora_alpha,
        fallback_cpu=not args.no_cpu_fallback,
    )

    text = args.text if args.text is not None else Path(args.text_file).read_text(encoding="utf-8")
    resolved = resolve_voice_and_style(
        {"clone_mode": args.clone_mode, **({"style": args.style} if args.style is not None else {})},
        manifest,
        ref_dir,
        args.preset,
        args.voice,
        args.reference_wav,
        args.prompt_wav,
        args.prompt_text,
        args.cfg_value,
        args.inference_timesteps,
    )
    out_path = Path(args.output)
    wav, sr = synthesize_voxcpm_text(
        vox_model,
        text,
        style=resolved["style"],
        reference_wav=resolved["reference_wav"],
        prompt_wav=resolved["prompt_wav"],
        prompt_text=resolved["prompt_text"],
        cfg_value=resolved["cfg_value"],
        inference_timesteps=resolved["inference_timesteps"],
        max_chars=args.max_chars,
        sentence_pause_ms=args.sentence_pause_ms,
        do_trim=not args.no_trim,
        normalize=not args.no_normalize,
        seed=args.seed,
    )
    write_audio_output(out_path, wav, sr)
    print(f"Saved {out_path} ({wav.shape[0] / sr:.2f}s @ {sr} Hz) using '{resolved['voice_name']}'")


if __name__ == "__main__":
    main()
`;
}

export function generateUnifiedVideoPipelinePy(): string {
  return `"""Zero-API-Key Khmer Video Assembly Pipeline (VoxCPM2 + 23 Apsara Voice Profiles + FFmpeg + SRT + BGM)."""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".bmp"}
VIDEO_EXTS = {".mp4", ".mov", ".mkv", ".webm", ".avi"}
SCRIPT_DIR = Path(__file__).resolve().parent


def run_cmd(cmd: list[str], dry_run: bool = False) -> None:
    """Execute a subprocess command and raise a clear error on failure."""
    if dry_run:
        print("[DRY-RUN]", " ".join(cmd))
        return
    result = subprocess.run(cmd, text=True)
    if result.returncode != 0:
        raise RuntimeError(f"Command failed ({result.returncode}): {' '.join(cmd)}")


def format_srt_time(seconds: float) -> str:
    """Format seconds as HH:MM:SS,mmm for SRT subtitles."""
    total_ms = max(0, int(round(seconds * 1000)))
    hours, rem = divmod(total_ms, 3_600_000)
    minutes, rem = divmod(rem, 60_000)
    secs, ms = divmod(rem, 1000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d},{ms:03d}"


def probe_duration(media_path: Path) -> float:
    """Read exact media duration in seconds using ffprobe."""
    cmd = [
        "ffprobe",
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        str(media_path),
    ]
    out = subprocess.check_output(cmd, text=True).strip()
    return float(out)


def parse_resolution(value: str) -> tuple[int, int]:
    """Parse WxH resolution string."""
    parts = value.lower().split("x")
    if len(parts) != 2:
        raise ValueError(f"Invalid resolution '{value}'. Expected WxH (e.g. 1920x1080).")
    return int(parts[0]), int(parts[1])


def generate_batch_audio(
    storyboard: dict[str, Any],
    storyboard_dir: Path,
    audio_dir: Path,
    args: argparse.Namespace,
) -> list[dict[str, Any]]:
    """Invoke khmer_tts.py once in batch mode to synthesize all scene voiceovers."""
    batch_items: list[dict[str, Any]] = []
    default_preset = storyboard.get("default_preset")
    default_voice = storyboard.get("default_voice", "Sophon")

    for idx, scene in enumerate(storyboard["scenes"]):
        scene_id = scene.get("id") or f"scene_{idx + 1:02d}"
        item: dict[str, Any] = {
            "id": scene_id,
            "text": scene["text"],
            "voice": scene.get("voice") or default_voice,
            "clone_mode": scene.get("clone_mode", "continuation"),
        }
        if scene.get("preset") or default_preset:
            item["preset"] = scene.get("preset") or default_preset
        if scene.get("customStyle"):
            item["style"] = scene["customStyle"]
        for key in ("style", "cfg_value", "inference_timesteps", "prompt_text"):
            if key in scene and key not in item:
                item[key] = scene[key]
        for path_key in ("reference_wav", "prompt_wav"):
            if scene.get(path_key):
                p = Path(scene[path_key])
                item[path_key] = str(p if p.is_absolute() else (storyboard_dir / p).resolve())
        batch_items.append(item)

    audio_dir.mkdir(parents=True, exist_ok=True)
    batch_json_path = audio_dir / "batch_tts.json"
    batch_json_path.write_text(json.dumps(batch_items, ensure_ascii=False, indent=2), encoding="utf-8")

    manifest_arg = storyboard.get("voices_manifest", "resources/unified_voices.json")
    manifest_path = Path(manifest_arg)
    if not manifest_path.is_absolute():
        manifest_path = (storyboard_dir.parent / manifest_path).resolve()

    ref_dir_arg = storyboard.get("reference_dir", "voices")
    ref_dir = Path(ref_dir_arg)
    if not ref_dir.is_absolute():
        ref_dir = (storyboard_dir.parent / ref_dir).resolve()

    device = args.device if args.device != "auto" else storyboard.get("device", "auto")

    cmd = [
        sys.executable,
        str(SCRIPT_DIR / "khmer_tts.py"),
        "--batch-json",
        str(batch_json_path),
        "--output-dir",
        str(audio_dir),
        "--manifest",
        str(manifest_path),
        "--reference-dir",
        str(ref_dir),
        "--model",
        args.model or storyboard.get("model", "ravuthz/VoxCPM2-khmer"),
        "--device",
        device,
    ]
    if args.no_optimize or device == "cpu":
        cmd.append("--no-optimize")
    if args.lora_path or storyboard.get("lora_path"):
        cmd.extend(["--lora-path", args.lora_path or storyboard["lora_path"]])

    run_cmd(cmd, dry_run=args.dry_run)
    if args.dry_run:
        return [
            {
                "id": x["id"],
                "wav_path": str(audio_dir / f"{x['id']}.wav"),
                "duration_sec": 3.0,
                "text": x["text"],
            }
            for x in batch_items
        ]
    return json.loads((audio_dir / "audio_manifest.json").read_text(encoding="utf-8"))


def render_scene_clip(
    scene: dict[str, Any],
    wav_path: Path,
    audio_dur: float,
    out_clip: Path,
    storyboard_dir: Path,
    width: int,
    height: int,
    fps: int,
    dry_run: bool = False,
) -> float:
    """Render one normalized MP4 segment matching exact audio duration + pause."""
    pause_sec = float(scene.get("pause_ms", 350)) / 1000.0
    total_dur = round(audio_dur + pause_sec, 3)

    media_rel = scene.get("media", "")
    media_path = Path(media_rel)
    if media_rel and not media_path.is_absolute():
        media_path = (storyboard_dir / media_path).resolve()

    if media_path.suffix.lower() in IMAGE_EXTS:
        video_candidate = media_path.with_suffix(".mp4")
        if video_candidate.exists():
            media_path = video_candidate

    if not dry_run and (not media_rel or not media_path.exists()):
        raise FileNotFoundError(f"Scene '{scene.get('id', '?')}' media not found: {media_path}")

    scale_pad = (
        f"scale={width}:{height}:force_original_aspect_ratio=decrease,"
        f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,format=yuv420p"
    )

    cmd = ["ffmpeg", "-y"]
    ext = media_path.suffix.lower() if media_rel else ""

    if ext in IMAGE_EXTS or not ext:
        cmd.extend(["-loop", "1", "-t", f"{total_dur:.3f}", "-i", str(media_path)])
        if scene.get("ken_burns"):
            frames = max(1, int(round(total_dur * fps)))
            vf = (
                f"scale={int(width * 1.15)}:{int(height * 1.15)}:force_original_aspect_ratio=increase,"
                f"crop={int(width * 1.15)}:{int(height * 1.15)},"
                f"zoompan=z='min(zoom+0.0008,1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':"
                f"d={frames}:s={width}x{height}:fps={fps},format=yuv420p"
            )
        else:
            vf = f"fps={fps},{scale_pad}"
    elif ext in VIDEO_EXTS:
        cmd.extend(["-stream_loop", "-1", "-t", f"{total_dur:.3f}", "-i", str(media_path)])
        vf = f"fps={fps},{scale_pad}"
    else:
        raise ValueError(f"Unsupported media extension '{ext}' for {media_path}")

    cmd.extend(["-i", str(wav_path)])
    af = f"apad=whole_dur={total_dur:.3f},aformat=sample_rates=48000:channel_layouts=stereo"
    cmd.extend(
        [
            "-map",
            "0:v:0",
            "-map",
            "1:a:0",
            "-vf",
            vf,
            "-af",
            af,
            "-c:v",
            "libx264",
            "-preset",
            "medium",
            "-crf",
            "19",
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            "-shortest",
            str(out_clip),
        ]
    )
    run_cmd(cmd, dry_run=dry_run)
    return total_dur


def write_srt(entries: list[tuple[float, float, str]], srt_path: Path) -> None:
    """Write an SRT subtitle file from (start, end, text) tuples."""
    blocks = []
    for idx, (start, end, text) in enumerate(entries, start=1):
        blocks.append(f"{idx}\\n{format_srt_time(start)} --> {format_srt_time(end)}\\n{text.strip()}\\n")
    srt_path.write_text("\\n".join(blocks), encoding="utf-8")


def escape_ffmpeg_filter_path(path: Path) -> str:
    """Escape Windows path colons and backslashes for FFmpeg filter arguments."""
    return str(path.resolve()).replace("\\\\", "/").replace(":", "\\\\:")


def assemble_video(args: argparse.Namespace) -> None:
    """Orchestrate TTS synthesis, scene rendering, SRT generation, BGM mix, and final muxing."""
    if not args.dry_run:
        for binary in ("ffmpeg", "ffprobe"):
            if not shutil.which(binary):
                raise EnvironmentError(f"Required binary '{binary}' not found on PATH.")

    storyboard_path = Path(args.storyboard).resolve()
    storyboard = json.loads(storyboard_path.read_text(encoding="utf-8"))
    storyboard_dir = storyboard_path.parent
    out_dir = Path(args.output_dir).resolve()
    audio_dir = out_dir / "audio"
    clips_dir = out_dir / "clips"
    out_dir.mkdir(parents=True, exist_ok=True)
    clips_dir.mkdir(parents=True, exist_ok=True)

    width, height = parse_resolution(storyboard.get("resolution", "1920x1080"))
    fps = int(storyboard.get("fps", 30))

    if args.skip_tts:
        manifest = []
        for idx, scene in enumerate(storyboard["scenes"]):
            scene_id = scene.get("id") or f"scene_{idx + 1:02d}"
            wav_path = Path(scene.get("audio_path") or (audio_dir / f"{scene_id}.wav"))
            if not wav_path.is_absolute():
                wav_path = (storyboard_dir / wav_path).resolve()
            dur = 3.0 if args.dry_run else probe_duration(wav_path)
            manifest.append(
                {
                    "id": scene_id,
                    "wav_path": str(wav_path),
                    "duration_sec": dur,
                    "text": scene["text"],
                }
            )
    else:
        manifest = generate_batch_audio(storyboard, storyboard_dir, audio_dir, args)

    clip_paths: list[Path] = []
    srt_entries: list[tuple[float, float, str]] = []
    cursor = 0.0

    for scene, audio_info in zip(storyboard["scenes"], manifest):
        scene_id = audio_info["id"]
        wav_path = Path(audio_info["wav_path"])
        audio_dur = float(audio_info["duration_sec"])
        clip_path = clips_dir / f"{scene_id}.mp4"
        scene_dur = render_scene_clip(
            scene=scene,
            wav_path=wav_path,
            audio_dur=audio_dur,
            out_clip=clip_path,
            storyboard_dir=storyboard_dir,
            width=width,
            height=height,
            fps=fps,
            dry_run=args.dry_run,
        )
        clip_paths.append(clip_path)
        srt_entries.append((cursor, cursor + audio_dur, scene["text"]))
        cursor += scene_dur

    srt_path = out_dir / "subtitles.srt"
    write_srt(srt_entries, srt_path)

    concat_list_path = out_dir / "concat_list.txt"
    concat_list_path.write_text("\\n".join(f"file '{p.as_posix()}'" for p in clip_paths) + "\\n", encoding="utf-8")

    merged_path = out_dir / "merged_no_bgm.mp4"
    run_cmd(
        ["ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", str(concat_list_path), "-c", "copy", str(merged_path)],
        dry_run=args.dry_run,
    )

    final_path = out_dir / "final_video.mp4"
    bgm_rel = storyboard.get("bgm_path", "")
    bgm_path = Path(bgm_rel)
    if bgm_rel and not bgm_path.is_absolute():
        bgm_path = (storyboard_dir / bgm_path).resolve()

    burn_subs = bool(storyboard.get("burn_subtitles", False) or args.burn_subtitles)
    has_bgm = bool(bgm_rel and bgm_path.exists())

    if not has_bgm and not burn_subs:
        if not args.dry_run:
            shutil.copyfile(merged_path, final_path)
    else:
        cmd = ["ffmpeg", "-y", "-i", str(merged_path)]
        if has_bgm:
            cmd.extend(["-stream_loop", "-1", "-i", str(bgm_path)])

        vf_opt: list[str] = []
        if burn_subs:
            sub_escaped = escape_ffmpeg_filter_path(srt_path)
            vf_opt = ["-vf", f"subtitles='{sub_escaped}'"]

        if has_bgm:
            bgm_vol = float(storyboard.get("bgm_volume", 0.12))
            cmd.extend(
                [
                    "-filter_complex",
                    f"[1:a]volume={bgm_vol}[bgm];[0:a][bgm]amix=inputs=2:duration=first:dropout_transition=2:normalize=0[aout]",
                    "-map",
                    "0:v",
                    "-map",
                    "[aout]",
                ]
            )
            cmd.extend(vf_opt)
            cmd.extend(["-c:v", "libx264" if burn_subs else "copy", "-c:a", "aac", "-b:a", "192k", "-shortest"])
        else:
            cmd.extend(vf_opt)
            cmd.extend(["-c:v", "libx264", "-preset", "medium", "-crf", "19", "-c:a", "copy"])

        cmd.append(str(final_path))
        run_cmd(cmd, dry_run=args.dry_run)

    print(f"Done! Video: {final_path} | Subtitles: {srt_path}")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="ApsaraVox Zero-API Video Pipeline (VoxCPM2 + FFmpeg + BGM + SRT)")
    parser.add_argument("--storyboard", required=True, help="Path to storyboard JSON")
    parser.add_argument("--output-dir", default="build_video", help="Output folder")
    parser.add_argument("--model", default=None, help="Override HF model ID")
    parser.add_argument("--lora-path", default=None, help="Optional LoRA adapter path")
    parser.add_argument("--device", default="auto", choices=["auto", "cpu", "cuda", "mps"])
    parser.add_argument("--no-optimize", action="store_true")
    parser.add_argument("--burn-subtitles", action="store_true")
    parser.add_argument("--skip-tts", action="store_true", help="Reuse existing WAV files")
    parser.add_argument("--dry-run", action="store_true", help="Print commands without running")
    return parser.parse_args()


if __name__ == "__main__":
    assemble_video(parse_args())
`;
}

export function generateKhmerSttPy(): string {
  return `"""Unified 3-Engine Khmer Speech-to-Text (Whisper Offline + Meta MMS Offline + Gemini Audio Transcription)."""

from __future__ import annotations

import argparse
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

import numpy as np
import soundfile as sf

DEFAULT_WHISPER_MODEL = os.environ.get("APSARA_WHISPER_MODEL", "Systran/faster-whisper-large-v3")
DEFAULT_MMS_MODEL = os.environ.get("APSARA_MMS_MODEL", "facebook/mms-1b-all")
DEFAULT_GEMINI_MODEL = os.environ.get("APSARA_GEMINI_STT_MODEL", "gemini-3.5-transcribe")

_whisper_cache: dict[str, Any] = {}
_mms_cache: dict[str, Any] = {}


def detect_available_stt_engines() -> dict[str, bool]:
    """Detect which of the 3 STT engines are ready in the current runtime."""
    return {
        "whisper": importlib.util.find_spec("faster_whisper") is not None,
        "mms": importlib.util.find_spec("transformers") is not None and importlib.util.find_spec("torch") is not None,
        "gemini": importlib.util.find_spec("google.genai") is not None and bool(os.environ.get("GEMINI_API_KEY")),
    }


def _format_srt_timestamp(seconds: float) -> str:
    ms_total = max(0, int(round(seconds * 1000)))
    h, rem = divmod(ms_total, 3_600_000)
    m, rem = divmod(rem, 60_000)
    s, ms = divmod(rem, 1000)
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def _segments_to_srt(segments: list[dict[str, Any]]) -> str:
    blocks = []
    for idx, seg in enumerate(segments, start=1):
        start = _format_srt_timestamp(float(seg.get("start", 0.0)))
        end = _format_srt_timestamp(float(seg.get("end", 0.0)))
        txt = str(seg.get("text", "")).strip()
        if txt:
            blocks.append(f"{idx}\\n{start} --> {end}\\n{txt}\\n")
    return "\\n".join(blocks)


def _load_audio_mono_16k(audio_path: Path) -> np.ndarray:
    """Load wav/mp3/m4a/webm into mono float32 16 kHz array (with ffmpeg fallback)."""
    try:
        audio, sr = sf.read(str(audio_path), dtype="float32", always_2d=True)
        mono = audio.mean(axis=1)
    except Exception:
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
            tmp_wav = Path(tmp.name)
        try:
            subprocess.run(
                ["ffmpeg", "-y", "-i", str(audio_path), "-ac", "1", "-ar", "16000", str(tmp_wav)],
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            audio, sr = sf.read(str(tmp_wav), dtype="float32", always_2d=True)
            mono = audio.mean(axis=1)
        finally:
            tmp_wav.unlink(missing_ok=True)

    if sr != 16000:
        ratio = 16000.0 / float(sr)
        target_len = max(1, int(round(mono.shape[0] * ratio)))
        x_old = np.linspace(0.0, 1.0, num=mono.shape[0], endpoint=False)
        x_new = np.linspace(0.0, 1.0, num=target_len, endpoint=False)
        mono = np.interp(x_new, x_old, mono).astype(np.float32)

    return mono.astype(np.float32)


def transcribe_whisper(
    audio_path: Path,
    language: str = "km",
    output_format: str = "text",
    model_id: str | None = None,
) -> dict[str, Any]:
    """Offline Speech-to-Text using Faster-Whisper (MIT License, Commercial-OK)."""
    from faster_whisper import WhisperModel
    import torch

    t0 = time.perf_counter()
    selected = model_id or DEFAULT_WHISPER_MODEL
    device = "cuda" if torch.cuda.is_available() else "cpu"
    compute_type = "float16" if device == "cuda" else "int8"
    cache_key = f"{selected}:{device}:{compute_type}"

    if cache_key not in _whisper_cache:
        _whisper_cache[cache_key] = WhisperModel(selected, device=device, compute_type=compute_type)
    model = _whisper_cache[cache_key]

    lang_arg = None if language in ("auto", "") else language
    raw_segments, info = model.transcribe(str(audio_path), language=lang_arg, vad_filter=True)
    segments = [{"start": s.start, "end": s.end, "text": s.text.strip()} for s in raw_segments if s.text.strip()]
    joined = " ".join(s["text"] for s in segments).strip()
    out_text = _segments_to_srt(segments) if output_format == "srt" else joined

    return {
        "text": out_text,
        "engine": "whisper",
        "model": selected,
        "language": getattr(info, "language", language or "km"),
        "segments": segments,
        "latency_ms": int((time.perf_counter() - t0) * 1000),
    }


def transcribe_mms(
    audio_path: Path,
    language: str = "km",
    output_format: str = "text",
    model_id: str | None = None,
) -> dict[str, Any]:
    """Offline Speech-to-Text using Meta MMS (facebook/mms-1b-all, CC-BY-NC-4.0)."""
    import torch
    from transformers import AutoProcessor, Wav2Vec2ForCTC

    t0 = time.perf_counter()
    selected = model_id or DEFAULT_MMS_MODEL
    mms_lang = "eng" if language == "en" else "khm"

    if selected not in _mms_cache:
        processor = AutoProcessor.from_pretrained(selected)
        model = Wav2Vec2ForCTC.from_pretrained(selected)
        device = "cuda" if torch.cuda.is_available() else "cpu"
        model.to(device)
        _mms_cache[selected] = (processor, model, device, None)

    processor, model, device, loaded_lang = _mms_cache[selected]
    if loaded_lang != mms_lang:
        processor.tokenizer.set_target_lang(mms_lang)
        model.load_adapter(mms_lang)
        _mms_cache[selected] = (processor, model, device, mms_lang)

    waveform = _load_audio_mono_16k(audio_path)
    chunk_samples = 16000 * 25
    texts: list[str] = []
    segments: list[dict[str, Any]] = []

    for start_idx in range(0, len(waveform), chunk_samples):
        chunk = waveform[start_idx : start_idx + chunk_samples]
        if chunk.size < 400:
            continue
        inputs = processor(chunk, sampling_rate=16000, return_tensors="pt")
        inputs = {k: v.to(device) for k, v in inputs.items()}
        with torch.no_grad():
            logits = model(**inputs).logits
        ids = torch.argmax(logits, dim=-1)[0]
        decoded = processor.decode(ids).strip()
        if decoded:
            texts.append(decoded)
            segments.append({
                "start": start_idx / 16000.0,
                "end": (start_idx + len(chunk)) / 16000.0,
                "text": decoded,
            })

    joined = " ".join(texts).strip()
    out_text = _segments_to_srt(segments) if output_format == "srt" else joined
    return {
        "text": out_text,
        "engine": "mms",
        "model": f"{selected}:{mms_lang}",
        "language": language or "km",
        "segments": segments,
        "latency_ms": int((time.perf_counter() - t0) * 1000),
    }


def transcribe_gemini(
    audio_path: Path,
    language: str = "km",
    output_format: str = "text",
    model_id: str | None = None,
) -> dict[str, Any]:
    """Cloud Speech-to-Text using Gemini Audio Transcription (gemini-3.5-transcribe)."""
    from google import genai
    from google.genai import types

    api_key = os.environ.get("GEMINI_API_KEY")
    if not api_key:
        raise RuntimeError("GEMINI_API_KEY environment variable is not set for Gemini STT.")

    t0 = time.perf_counter()
    ext = audio_path.suffix.lower()
    mime_map = {
        ".wav": "audio/wav",
        ".mp3": "audio/mpeg",
        ".m4a": "audio/mp4",
        ".ogg": "audio/ogg",
        ".webm": "audio/webm",
        ".flac": "audio/flac",
    }
    mime_type = mime_map.get(ext, "audio/wav")

    lang_desc = (
        "English"
        if language == "en"
        else "Khmer or English"
        if language == "auto"
        else "Khmer (ភាសាខ្មែរ, exact Khmer script and punctuation)"
    )
    prompt = (
        f"Transcribe this audio accurately in {lang_desc}. Output valid SRT blocks only."
        if output_format == "srt"
        else f"Transcribe this audio verbatim in {lang_desc}. Return only the transcription text."
    )

    client = genai.Client(api_key=api_key)
    audio_bytes = audio_path.read_bytes()
    selected = model_id or DEFAULT_GEMINI_MODEL
    last_err: Exception | None = None

    for candidate_model in (selected, "gemini-4-hydrogen"):
        try:
            resp = client.models.generate_content(
                model=candidate_model,
                contents=[types.Part.from_bytes(data=audio_bytes, mime_type=mime_type), prompt],
            )
            txt = (resp.text or "").strip()
            if txt:
                return {
                    "text": txt,
                    "engine": "gemini",
                    "model": candidate_model,
                    "language": language or "km",
                    "segments": [],
                    "latency_ms": int((time.perf_counter() - t0) * 1000),
                }
        except Exception as exc:
            last_err = exc

    raise RuntimeError(f"Gemini STT failed: {last_err}")


def transcribe_auto(
    audio_path: Path,
    engine: str = "auto",
    language: str = "km",
    output_format: str = "text",
) -> dict[str, Any]:
    """Run requested STT engine or auto-failover across Whisper -> Meta MMS -> Gemini."""
    fn_map = {
        "whisper": transcribe_whisper,
        "mms": transcribe_mms,
        "gemini": transcribe_gemini,
    }
    normalized = engine.strip().lower()
    if normalized in fn_map:
        return fn_map[normalized](audio_path, language=language, output_format=output_format)

    order_env = os.environ.get("APSARA_STT_ORDER", "whisper,mms,gemini")
    order = [x.strip().lower() for x in order_env.split(",") if x.strip().lower() in fn_map]
    avail = detect_available_stt_engines()
    ordered_candidates = [e for e in order if avail.get(e)] + [e for e in order if not avail.get(e)]

    errors: list[str] = []
    for candidate in ordered_candidates:
        try:
            return fn_map[candidate](audio_path, language=language, output_format=output_format)
        except Exception as exc:
            errors.append(f"{candidate}: {exc}")

    raise RuntimeError("All STT engines failed -> " + " | ".join(errors))


def main() -> None:
    parser = argparse.ArgumentParser(description="ApsaraVox 3-Engine Khmer STT (Whisper + Meta MMS + Gemini)")
    parser.add_argument("--audio", required=True, help="Path to audio file (.wav, .mp3, .m4a, .webm)")
    parser.add_argument("--engine", default="auto", choices=["auto", "whisper", "mms", "gemini"])
    parser.add_argument("--language", default="km", choices=["km", "en", "auto"])
    parser.add_argument("--format", default="text", choices=["text", "srt"])
    parser.add_argument("--json", action="store_true", help="Print full JSON result")
    args = parser.parse_args()

    res = transcribe_auto(
        audio_path=Path(args.audio),
        engine=args.engine,
        language=args.language,
        output_format=args.format,
    )
    if args.json:
        print(json.dumps(res, ensure_ascii=False, indent=2))
    else:
        print(res["text"])


if __name__ == "__main__":
    main()
`;
}

export function generateTtsServerPy(): string {
  return `"""Unified ApsaraVox Local Server: VoxCPM2 48kHz TTS + 3-Engine STT (Whisper/MMS/Gemini) + OpenAI API + mDNS Auto-Discovery."""

from __future__ import annotations

import argparse
import base64
import io
import os
import socket
import subprocess
import sys
import tempfile
import threading
from pathlib import Path
from typing import Any, Literal

import soundfile as sf
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import PlainTextResponse, Response
from pydantic import BaseModel, Field

SCRIPT_DIR = Path(__file__).resolve().parent
ROOT_DIR = SCRIPT_DIR.parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from khmer_stt import detect_available_stt_engines, transcribe_auto  # noqa: E402
from khmer_tts import (  # noqa: E402
    DEFAULT_MODEL,
    MANIFEST_PATH,
    PRESETS_PATH,
    load_unified_manifest,
    load_voxcpm_model,
    resolve_voice_and_style,
    synthesize_voxcpm_text,
)

MODEL_ID = os.environ.get("APSARA_MODEL", DEFAULT_MODEL)
DEVICE = os.environ.get("APSARA_DEVICE", "auto")
REF_DIR = Path(os.environ.get("APSARA_VOICES_DIR", str(ROOT_DIR / "voices")))
OPTIMIZE = os.environ.get("APSARA_NO_OPTIMIZE", "0") != "1" and DEVICE != "cpu"
SERVER_PORT = int(os.environ.get("APSARA_PORT", "8765"))
DISABLE_MDNS = os.environ.get("APSARA_NO_MDNS", "0") == "1"

app = FastAPI(
    title="ApsaraVox Unified Speech Server",
    description="Zero-API-Key 48 kHz Khmer TTS, 23 Apsara Voice Cloning, 3-Engine STT (Whisper + Meta MMS + Gemini), & Auto-Discovery API",
    version="2.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

_manifest: dict[str, Any] = load_unified_manifest(MANIFEST_PATH, PRESETS_PATH)
_model_lock = threading.Lock()
_vox_model: Any = None
_zeroconf_handle: tuple[Any, Any] | None = None


def get_model() -> Any:
    global _vox_model
    if _vox_model is None:
        with _model_lock:
            if _vox_model is None:
                _vox_model = load_voxcpm_model(
                    model_id=MODEL_ID,
                    device=DEVICE,
                    optimize=OPTIMIZE,
                    fallback_cpu=True,
                )
    return _vox_model


def _start_mdns_broadcast(port: int) -> None:
    global _zeroconf_handle
    if DISABLE_MDNS:
        return
    try:
        from zeroconf import ServiceInfo, Zeroconf

        ip_addr = socket.gethostbyname(socket.gethostname())
        info = ServiceInfo(
            "_apsaravox._tcp.local.",
            f"ApsaraVox-{socket.gethostname()}._apsaravox._tcp.local.",
            addresses=[socket.inet_aton(ip_addr)],
            port=port,
            properties={
                b"version": b"2.0.0",
                b"discover": b"/.well-known/apsaravox.json",
                b"openai": b"/v1",
                b"voices": str(len(_manifest.get("voices", []))).encode("utf-8"),
            },
        )
        zc = Zeroconf()
        zc.register_service(info)
        _zeroconf_handle = (zc, info)
    except Exception:
        _zeroconf_handle = None


def _stop_mdns_broadcast() -> None:
    global _zeroconf_handle
    if _zeroconf_handle is not None:
        zc, info = _zeroconf_handle
        try:
            zc.unregister_service(info)
            zc.close()
        except Exception:
            pass
        _zeroconf_handle = None


class TtsRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=5000)
    voice: str = "Sophon"
    preset: str | None = None
    clone_mode: Literal["continuation", "zeroshot", "style_only"] = "continuation"
    style: str | None = None
    normalize: bool = True
    seed: int | None = 42
    cfg_value: float | None = None
    inference_timesteps: int | None = None
    max_chars: int = 180
    sentence_pause_ms: int = 180
    response_format: Literal["wav", "mp3"] = "wav"


class OpenAISpeechRequest(BaseModel):
    model: str = "voxcpm2"
    input: str = Field(..., min_length=1, max_length=5000)
    voice: str = "Sophon"
    response_format: Literal["wav", "mp3"] = "wav"
    speed: float = 1.0


class SttJsonRequest(BaseModel):
    audio_base64: str = Field(..., min_length=8)
    mime_type: str = "audio/wav"
    engine: Literal["auto", "whisper", "mms", "gemini"] = "auto"
    language: str = "km"
    output_format: Literal["text", "srt"] = "text"


def render_wav_bytes(req: TtsRequest) -> bytes:
    resolved = resolve_voice_and_style(
        {
            "voice": req.voice,
            "preset": req.preset,
            "clone_mode": req.clone_mode,
            **({"style": req.style} if req.style is not None else {}),
        },
        _manifest,
        REF_DIR,
        default_preset="teacher",
        default_voice="Sophon",
        cli_cfg_value=req.cfg_value,
        cli_steps=req.inference_timesteps,
    )

    model = get_model()
    with _model_lock:
        wav, sr = synthesize_voxcpm_text(
            model=model,
            text=req.text,
            style=resolved["style"],
            reference_wav=resolved["reference_wav"],
            prompt_wav=resolved["prompt_wav"],
            prompt_text=resolved["prompt_text"],
            cfg_value=resolved["cfg_value"],
            inference_timesteps=resolved["inference_timesteps"],
            max_chars=req.max_chars,
            sentence_pause_ms=req.sentence_pause_ms,
            do_trim=True,
            normalize=req.normalize,
            seed=req.seed,
        )

    buf = io.BytesIO()
    sf.write(buf, wav, sr, format="WAV")
    return buf.getvalue()


@app.on_event("startup")
def _startup() -> None:
    _start_mdns_broadcast(SERVER_PORT)
    if os.environ.get("APSARA_LAZY_TTS", "0") != "1":
        get_model()


@app.on_event("shutdown")
def _shutdown() -> None:
    _stop_mdns_broadcast()


def _build_discovery(request: Request) -> dict[str, Any]:
    origin = str(request.base_url).rstrip("/")
    stt_avail = detect_available_stt_engines()
    return {
        "service": "ApsaraVox Unified Local Server",
        "protocolVersion": "1.0.0",
        "mode": "local-zero-api-key",
        "baseUrl": origin,
        "openaiBaseUrl": f"{origin}/v1",
        "mdnsServiceType": "_apsaravox._tcp.local.",
        "mdnsActive": _zeroconf_handle is not None,
        "capabilities": {
            "tts": True,
            "stt": True,
            "voiceCloning": "voxcpm2-23-apsara",
            "sampleRateHz": 48000,
        },
        "endpoints": {
            "discover": f"{origin}/.well-known/apsaravox.json",
            "health": f"{origin}/health",
            "voices": f"{origin}/voices",
            "tts": f"{origin}/tts",
            "stt": f"{origin}/stt",
            "openaiSpeech": f"{origin}/v1/audio/speech",
            "openaiTranscriptions": f"{origin}/v1/audio/transcriptions",
            "openaiModels": f"{origin}/v1/models",
        },
        "engines": {
            "tts": [
                {"id": "voxcpm2", "name": f"VoxCPM2 ({MODEL_ID})", "available": True, "local": True}
            ],
            "stt": [
                {"id": "whisper", "name": "Faster-Whisper Offline", "available": stt_avail["whisper"], "local": True},
                {"id": "mms", "name": "Meta MMS-1B-All Khmer Offline", "available": stt_avail["mms"], "local": True},
                {"id": "gemini", "name": "Gemini Audio Transcription", "available": stt_avail["gemini"], "local": False},
            ],
        },
    }


@app.get("/.well-known/apsaravox.json")
def well_known_discover(request: Request) -> dict[str, Any]:
    return _build_discovery(request)


@app.get("/discover")
def discover(request: Request) -> dict[str, Any]:
    return _build_discovery(request)


@app.get("/health")
def health() -> dict[str, Any]:
    stt_avail = detect_available_stt_engines()
    return {
        "ok": True,
        "model": MODEL_ID,
        "device": DEVICE,
        "sample_rate_hz": 48000,
        "voices_count": len(_manifest.get("voices", [])),
        "presets": list(_manifest.get("presets", {}).keys()),
        "stt_engines": stt_avail,
        "mdns_active": _zeroconf_handle is not None,
    }


@app.get("/voices")
def list_voices() -> dict[str, Any]:
    return {
        "total": len(_manifest.get("voices", [])),
        "presets": _manifest.get("presets", {}),
        "voices": _manifest.get("voices", []),
    }


@app.get("/v1/models")
def openai_models() -> dict[str, Any]:
    return {
        "object": "list",
        "data": [
            {"id": "voxcpm2", "object": "model", "owned_by": "apsaravox-local"},
            {"id": "whisper-large-v3", "object": "model", "owned_by": "apsaravox-local"},
            {"id": "mms-1b-all", "object": "model", "owned_by": "apsaravox-local"},
            {"id": "gemini-3.5-transcribe", "object": "model", "owned_by": "apsaravox-cloud"},
        ],
    }


def _wav_bytes_to_mp3(wav_bytes: bytes) -> bytes:
    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp_in:
        tmp_in.write(wav_bytes)
        in_path = Path(tmp_in.name)
    out_path = in_path.with_suffix(".mp3")
    try:
        subprocess.run(
            ["ffmpeg", "-y", "-i", str(in_path), "-vn", "-c:a", "libmp3lame", "-b:a", "192k", str(out_path)],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        return out_path.read_bytes()
    finally:
        in_path.unlink(missing_ok=True)
        out_path.unlink(missing_ok=True)


@app.post("/tts")
def synthesize_endpoint(req: TtsRequest) -> Response:
    if not req.text.strip():
        raise HTTPException(status_code=400, detail="Text must not be empty.")
    wav_bytes = render_wav_bytes(req)
    if req.response_format == "mp3":
        return Response(content=_wav_bytes_to_mp3(wav_bytes), media_type="audio/mpeg")
    return Response(content=wav_bytes, media_type="audio/wav")


@app.post("/v1/audio/speech")
def openai_compatible_speech(req: OpenAISpeechRequest) -> Response:
    """Drop-in OpenAI TTS-compatible endpoint for external apps (no API key needed)."""
    if not req.input.strip():
        raise HTTPException(status_code=400, detail="Input text must not be empty.")
    wav_bytes = render_wav_bytes(
        TtsRequest(text=req.input, voice=req.voice, clone_mode="continuation", normalize=True, seed=42)
    )
    if req.response_format == "mp3":
        return Response(content=_wav_bytes_to_mp3(wav_bytes), media_type="audio/mpeg")
    return Response(content=wav_bytes, media_type="audio/wav")


def _mime_to_suffix(mime: str, filename: str | None = None) -> str:
    if filename and "." in filename:
        return "." + filename.rsplit(".", 1)[-1].lower()
    if "mpeg" in mime or "mp3" in mime:
        return ".mp3"
    if "mp4" in mime or "m4a" in mime:
        return ".m4a"
    if "webm" in mime:
        return ".webm"
    if "ogg" in mime:
        return ".ogg"
    return ".wav"


@app.post("/stt")
def stt_json_endpoint(req: SttJsonRequest) -> dict[str, Any]:
    raw_bytes = base64.b64decode(req.audio_base64)
    suffix = _mime_to_suffix(req.mime_type)
    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
        tmp.write(raw_bytes)
        tmp_path = Path(tmp.name)
    try:
        return transcribe_auto(
            tmp_path,
            engine=req.engine,
            language=req.language,
            output_format=req.output_format,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    finally:
        tmp_path.unlink(missing_ok=True)


@app.post("/v1/audio/transcriptions")
async def openai_compatible_transcription(
    file: UploadFile = File(...),
    model: str = Form("auto"),
    language: str = Form("km"),
    response_format: str = Form("json"),
) -> Any:
    """Drop-in OpenAI Whisper API endpoint routing across Whisper, Meta MMS, and Gemini."""
    m_lower = model.lower()
    if "mms" in m_lower:
        engine = "mms"
    elif "gemini" in m_lower:
        engine = "gemini"
    elif "whisper" in m_lower:
        engine = "whisper"
    else:
        engine = "auto"

    out_fmt = "srt" if response_format == "srt" else "text"
    audio_bytes = await file.read()
    suffix = _mime_to_suffix(file.content_type or "audio/wav", file.filename)
    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
        tmp.write(audio_bytes)
        tmp_path = Path(tmp.name)
    try:
        res = transcribe_auto(tmp_path, engine=engine, language=language, output_format=out_fmt)
        if response_format in ("text", "srt"):
            return PlainTextResponse(res["text"])
        return {
            "text": res["text"],
            "engine": res["engine"],
            "model": res["model"],
            "latency_ms": res["latency_ms"],
        }
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    finally:
        tmp_path.unlink(missing_ok=True)


if __name__ == "__main__":
    import uvicorn

    parser = argparse.ArgumentParser(description="ApsaraVox Unified Speech Server (TTS + 3-Engine STT + Auto-Discovery)")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--no-mdns", action="store_true", help="Disable LAN mDNS advertisement")
    args = parser.parse_args()
    SERVER_PORT = args.port
    if args.no_mdns:
        DISABLE_MDNS = True
    uvicorn.run(app, host=args.host, port=args.port)
`;
}

export function generatePythonSdkPy(): string {
  return `"""Zero-Dependency Python Auto-Discovery Client SDK for External Apps (ApsaraVox TTS + 3-Engine STT)."""

from __future__ import annotations

import base64
import json
import os
import socket
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any


def _probe_manifest(base_url: str, timeout: float = 0.8) -> dict[str, Any] | None:
    url = base_url.rstrip("/") + "/.well-known/apsaravox.json"
    try:
        req = urllib.request.Request(url, headers={"Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            if resp.status == 200:
                data = json.loads(resp.read().decode("utf-8"))
                data["_resolvedBaseUrl"] = base_url.rstrip("/")
                return data
    except Exception:
        return None
    return None


def _discover_mdns(timeout: float = 0.9) -> list[str]:
    found: list[str] = []
    try:
        from zeroconf import ServiceBrowser, Zeroconf

        class _Listener:
            def add_service(self, zc: Zeroconf, svc_type: str, name: str) -> None:
                info = zc.get_service_info(svc_type, name)
                if info and info.addresses:
                    ip = socket.inet_ntoa(info.addresses[0])
                    found.append(f"http://{ip}:{info.port}")

            def update_service(self, *_args: Any) -> None:
                pass

            def remove_service(self, *_args: Any) -> None:
                pass

        zc = Zeroconf()
        ServiceBrowser(zc, "_apsaravox._tcp.local.", _Listener())
        time.sleep(timeout)
        zc.close()
    except Exception:
        pass
    return found


class ApsaraVoxClient:
    """Auto-connecting client for ApsaraVox TTS (23 Voices) and STT (Whisper + Meta MMS + Gemini)."""

    def __init__(self, base_url: str, manifest: dict[str, Any] | None = None) -> None:
        self.base_url = base_url.rstrip("/")
        self.manifest = manifest or {}
        self.endpoints = self.manifest.get("endpoints", {})

    @classmethod
    def connect(
        cls,
        candidates: list[str] | None = None,
        fallback_url: str | None = None,
        use_mdns: bool = True,
    ) -> "ApsaraVoxClient":
        """Automatically discover local LAN/localhost/cloud ApsaraVox server and connect."""
        probe_list: list[str] = []
        if os.environ.get("APSARAVOX_URL"):
            probe_list.append(os.environ["APSARAVOX_URL"])
        if candidates:
            probe_list.extend(candidates)
        probe_list.extend(["http://127.0.0.1:8765", "http://localhost:8765", "http://127.0.0.1:3000"])
        if use_mdns:
            probe_list.extend(_discover_mdns())
        if fallback_url:
            probe_list.append(fallback_url)

        seen: set[str] = set()
        for url in probe_list:
            clean = url.strip().rstrip("/")
            if not clean or clean in seen:
                continue
            seen.add(clean)
            manifest = _probe_manifest(clean)
            if manifest:
                return cls(clean, manifest)

        raise ConnectionError("No running ApsaraVox server found via env, localhost, mDNS, or fallback_url.")

    def tts(
        self,
        text: str,
        voice: str = "Sophon",
        preset: str = "teacher",
        response_format: str | None = None,
        output_path: str | Path | None = None,
    ) -> bytes:
        """Generate 48 kHz WAV or MP3 audio using auto-discovered TTS endpoint."""
        fmt = response_format or ("mp3" if output_path and str(output_path).lower().endswith(".mp3") else "wav")
        target = self.endpoints.get("tts") or self.endpoints.get("ttsPreview") or f"{self.base_url}/tts"
        payload = json.dumps({
            "text": text,
            "voice": voice,
            "preset": preset,
            "format": fmt,
            "response_format": fmt,
        }).encode("utf-8")
        req = urllib.request.Request(
            target,
            data=payload,
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=120) as resp:
            audio_bytes = resp.read()
        if output_path:
            Path(output_path).write_bytes(audio_bytes)
        return audio_bytes

    def stt(
        self,
        audio_path: str | Path,
        engine: str = "auto",
        language: str = "km",
        output_format: str = "text",
    ) -> dict[str, Any]:
        """Transcribe Khmer/English audio via auto-selected Whisper, Meta MMS, or Gemini."""
        p = Path(audio_path)
        b64 = base64.b64encode(p.read_bytes()).decode("ascii")
        ext = p.suffix.lower().lstrip(".") or "wav"
        mime = "audio/mpeg" if ext == "mp3" else f"audio/{ext}"

        if self.endpoints.get("stt"):
            target = self.endpoints["stt"]
            body = {
                "audio_base64": b64,
                "mime_type": mime,
                "engine": engine,
                "language": language,
                "output_format": output_format,
            }
        else:
            target = self.endpoints.get("sttTranscribe") or f"{self.base_url}/api/stt/transcribe"
            body = {
                "audioBase64": b64,
                "mimeType": mime,
                "engine": engine,
                "language": language,
                "outputFormat": output_format,
            }

        req = urllib.request.Request(
            target,
            data=json.dumps(body).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=180) as resp:
            return json.loads(resp.read().decode("utf-8"))


def connect_apsaravox(**kwargs: Any) -> ApsaraVoxClient:
    return ApsaraVoxClient.connect(**kwargs)
`;
}

export function generateNodeSdkMjs(): string {
  return `/**
 * Zero-Dependency Node.js / Browser Auto-Discovery SDK for ApsaraVox (TTS + Whisper/MMS/Gemini STT).
 * Works in Node 18+ or any browser app without installing extra packages.
 */

export async function probeApsaraVox(baseUrl, timeoutMs = 900) {
  const clean = baseUrl.replace(/\\/+$/, "");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(\`\${clean}/.well-known/apsaravox.json\`, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return null;
    const manifest = await res.json();
    return { baseUrl: clean, manifest };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function connectApsaraVox(options = {}) {
  const candidates = [
    ...(options.candidates || []),
    "http://127.0.0.1:8765",
    "http://localhost:8765",
    "http://127.0.0.1:3000",
    ...(options.fallbackUrl ? [options.fallbackUrl] : []),
  ];

  const seen = new Set();
  for (const url of candidates) {
    const clean = String(url || "").trim().replace(/\\/+$/, "");
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    const hit = await probeApsaraVox(clean, options.timeoutMs || 900);
    if (hit) {
      return createClient(hit.baseUrl, hit.manifest);
    }
  }
  throw new Error("Could not auto-discover any running ApsaraVox server.");
}

function createClient(baseUrl, manifest) {
  const endpoints = manifest.endpoints || {};
  return {
    baseUrl,
    openaiBaseUrl: manifest.openaiBaseUrl || \`\${baseUrl}/v1\`,
    manifest,

    async tts({ text, voice = "Sophon", preset = "teacher", format = "wav" }) {
      const target = endpoints.tts || endpoints.ttsPreview || \`\${baseUrl}/tts\`;
      const res = await fetch(target, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, voice, preset, format, response_format: format }),
      });
      if (!res.ok) throw new Error(\`TTS failed (HTTP \${res.status})\`);
      return res.arrayBuffer();
    },

    async stt({ audioBase64, mimeType = "audio/wav", engine = "auto", language = "km", outputFormat = "text" }) {
      const isLocal = Boolean(endpoints.stt);
      const target = isLocal ? endpoints.stt : (endpoints.sttTranscribe || \`\${baseUrl}/api/stt/transcribe\`);
      const payload = isLocal
        ? { audio_base64: audioBase64, mime_type: mimeType, engine, language, output_format: outputFormat }
        : { audioBase64, mimeType, engine, language, outputFormat };

      const res = await fetch(target, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error(\`STT failed (HTTP \${res.status})\`);
      return res.json();
    },
  };
}
`;
}

export function generateLowVramGuideMd(): string {
  return `# Low-VRAM (4 GB GPU) & CPU Optimization Guide (Zero API Cost)

Standard PyTorch \`ravuthz/VoxCPM2-khmer\` / \`openbmb/VoxCPM2\` (2B parameters) typically uses ~8 GB VRAM.
If your GPU has **4 GB VRAM** (e.g., RTX 3050 Laptop) or no GPU:

## Option 1: CPU Mode in Python (\`voxcpm\`)
Pass \`--device cpu --no-optimize\` to \`scripts/khmer_tts.py\` or \`scripts/video_pipeline.py\`.
Uses system RAM (~6–8 GB RAM) with zero VRAM limits and zero API keys.

## Option 2: Quantized GGUF via \`llama.cpp-omni\` (Recommended for 4 GB VRAM)
Using GGUF \`Q8_0\` (~1.6 GB BaseLM) + \`F16\` Acoustic weights fits comfortably within 4 GB VRAM or runs fast on CPU:

1. Install prerequisites: **Git**, **CMake >= 3.20**, and **Visual Studio (Desktop development with C++)**.
2. Clone and build \`llama.cpp-omni\`:
   \`\`\`powershell
   git clone https://github.com/tc-mb/llama.cpp-omni.git
   cd llama.cpp-omni
   cmake -B build -DCMAKE_BUILD_TYPE=Release -DGGML_CUDA=ON
   cmake --build build --target voxcpm2-cli --config Release -j
   \`\`\`
   *(For AMD/Intel iGPU, replace \`-DGGML_CUDA=ON\` with \`-DGGML_VULKAN=ON\`; omit for CPU-only.)*
3. Download GGUF weights (e.g. \`ggml-org/VoxCPM2-GGUF\` or \`DennisHuang648/VoxCPM2-GGUF\`):
   \`\`\`powershell
   huggingface-cli download ggml-org/VoxCPM2-GGUF --local-dir .\\models\\voxcpm2-gguf
   \`\`\`
4. Run inference:
   \`\`\`powershell
   .\\build\\bin\\Release\\voxcpm2-cli \`
     --baselm .\\models\\voxcpm2-gguf\\VoxCPM2-BaseLM-Q8_0.gguf \`
     --acoustic .\\models\\voxcpm2-gguf\\VoxCPM2-Acoustic-F16.gguf \`
     --prompt "(Warm clear voice) សួស្តី!" \`
     --output output.wav
   \`\`\`
`;
}

export function generateUnifiedReadmeMd(): string {
  return `# ApsaraVox Unified Speech & Video Kit (VoxCPM2 + 23 Apsara Voices + 3-Engine STT + Auto-Discovery)

កញ្ចប់បញ្ចូលគ្នាទាំង **TTS (VoxCPM2 48 kHz + 23 Apsara Voice Cloning)** និង **STT ទាំង ៣ ម៉ាស៊ីន (Whisper Offline + Meta MMS Offline + Gemini Audio Transcription)** ព្រមទាំងប្រព័ន្ធ **Auto-Discovery** ដើម្បីឱ្យកម្មវិធីខាងក្រៅ (Python, Node.js, Web, Bot, OpenAI SDK) ស្គាល់ និងភ្ជាប់ដោយស្វ័យប្រវត្តិ។

## ១. រចនាសម្ព័ន្ធឯកសារបញ្ចូលគ្នា
- \`voices/\` — **ឯកសារសំឡេងដើម Apsara ទាំង ២៣ (\`.mp3\` / \`.wav\`)**
- \`scripts/install_voxcpm2.ps1\` — ដំឡើង \`uv\`, Python \`3.11\`, PyTorch, VoxCPM2, \`faster-whisper\`, \`transformers\` (Meta MMS), \`google-genai\`, \`fastapi\`, \`zeroconf\`
- \`scripts/khmer_tts.py\` — Text → 48 kHz WAV + Khmer Normalizer + \`--seed 42\` + Auto Voice Cloning
- \`scripts/khmer_stt.py\` — Audio → Text / SRT ដោយភ្ជាប់ **Whisper + Meta MMS + Gemini** ជាមួយ Auto-Failover (\`--engine auto\`)
- \`scripts/tts_server.py\` — **Unified FastAPI Server** បើកទាំង TTS, 3-Engine STT, **OpenAI API (\`/v1/audio/speech\`, \`/v1/audio/transcriptions\`, \`/v1/models\`)**, \`/.well-known/apsaravox.json\`, និង **LAN mDNS (\`_apsaravox._tcp.local.\`)**
- \`sdk/apsaravox_client.py\` & \`sdk/apsaravox_client.mjs\` — កូដ SDK ស្វែងរក Server ស្វ័យប្រវត្តិសម្រាប់កម្មវិធីផ្សេងៗ
- \`scripts/video_pipeline.py\` — ផ្គុំវីដេអូ + សំឡេង + BGM \`amix\` + Subtitle \`.srt\`

## ២. របៀបឱ្យកម្មវិធីផ្សេងៗស្គាល់ និងភ្ជាប់ដោយស្វ័យប្រវត្តិ
1. បើក Unified Server៖
   \`\`\`bash
   python scripts/tts_server.py --host 0.0.0.0 --port 8765
   \`\`\`
2. កម្មវិធីណាដែលស្គាល់ **OpenAI SDK / Open WebUI / LangChain / n8n** គ្រាន់តែកំណត់៖
   \`OPENAI_BASE_URL=http://127.0.0.1:8765/v1\` (គ្មាន API Key ក៏ប្រើបាន)។
3. កម្មវិធី Python ឬ JavaScript ផ្ទាល់ខ្លួន អាចប្រើ \`connect_apsaravox()\` (ក្នុង \`sdk/apsaravox_client.py\`) ឬ \`connectApsaraVox()\` (ក្នុង \`sdk/apsaravox_client.mjs\`) ដើម្បីស្វែងរកតាម **mDNS + localhost + \`/.well-known/apsaravox.json\`** ដោយស្វ័យប្រវត្តិ។
`;
}

export async function buildMergedZipBlob(
  voices: ApsaraVoice[],
  storyboard: StoryboardProject
): Promise<Blob> {
  const zip = new JSZip();
  zip.file("README.md", generateUnifiedReadmeMd());
  zip.file("scripts/install_voxcpm2.ps1", generateInstallVoxcpm2Ps1());
  zip.file("scripts/khmer_tts.py", generateUnifiedKhmerTtsPy());
  zip.file("scripts/khmer_stt.py", generateKhmerSttPy());
  zip.file("scripts/tts_server.py", generateTtsServerPy());
  zip.file("scripts/video_pipeline.py", generateUnifiedVideoPipelinePy());
  zip.file("sdk/apsaravox_client.py", generatePythonSdkPy());
  zip.file("sdk/apsaravox_client.mjs", generateNodeSdkMjs());
  zip.file("resources/unified_voices.json", generateUnifiedManifestJson(voices));
  zip.file("resources/voices.csv", generateUnifiedVoicesCsv(voices));
  zip.file("resources/voice_presets.json", JSON.stringify(VOICE_PRESETS, null, 2));
  zip.file("references/low_vram_gguf_guide.md", generateLowVramGuideMd());

  const cleanStoryboard = {
    ...storyboard,
    scenes: storyboard.scenes.map(
      ({
        localMediaUrl: _m,
        localMediaType: _t,
        localAudioUrl: _a,
        measuredDurationSec: _d,
        ...rest
      }) => rest
    ),
  };
  zip.file("examples/storyboard.json", JSON.stringify(cleanStoryboard, null, 2));
  zip.file("examples/subtitles.srt", buildSrtFromScenes(storyboard.scenes));

  await Promise.all(
    voices.map(async (voice) => {
      if (!voice.sampleUrl) return;
      try {
        const res = await fetch(voice.sampleUrl);
        if (!res.ok) return;
        const buf = await res.arrayBuffer();
        if (buf.byteLength > 0) {
          zip.file(`voices/${voice.filePath}`, buf);
        }
      } catch {
        // Skip individual file fetch failures gracefully so the ZIP still exports
      }
    })
  );

  return zip.generateAsync({ type: "blob" });
}
