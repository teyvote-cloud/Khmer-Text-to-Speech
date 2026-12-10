"""Khmer Text-to-Speech CLI and batch generator powered by VoxCPM2."""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

import numpy as np
import soundfile as sf

SKILL_DIR = Path(__file__).resolve().parent.parent
PRESETS_PATH = SKILL_DIR / "resources" / "voice_presets.json"
DEFAULT_MODEL = "openbmb/VoxCPM2"


def load_presets(path: Path = PRESETS_PATH) -> dict[str, dict[str, Any]]:
    """Load voice style presets from JSON."""
    if not path.exists():
        return {}
    return json.loads(path.read_text(encoding="utf-8"))


def split_khmer_sentences(text: str, max_chars: int = 180) -> list[str]:
    """Split Khmer/multilingual text into natural chunks on sentence boundaries."""
    cleaned = re.sub(r"\r\n?", "\n", text).strip()
    if not cleaned:
        return []

    raw_parts = re.split(r"(?:\.{3,}|(?<=[។៕?!;\n]))\s*", cleaned)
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
            # Break overly long sentences on whitespace/zero-width space when available
            words = re.split(r"([\s\u200b]+)", part)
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
    start = max(0, int(indices[0]) - pad)
    end = min(audio.shape[0], int(indices[-1]) + pad + 1)
    return audio[start:end]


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
        free_bytes, total_bytes = torch.cuda.mem_get_info(0)
        total_gb = total_bytes / (1024**3)
        if total_gb < 7.2:
            print(
                f"[Warning] GPU VRAM is {total_gb:.1f} GB (< ~8 GB recommended). "
                "Attempting load; pass --device cpu if CUDA OOM occurs.",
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
            enable_lm=True,
            enable_dit=True,
            r=lora_r,
            alpha=lora_alpha,
        )
        kwargs["lora_weights_path"] = lora_path

    try:
        return VoxCPM.from_pretrained(model_id, **kwargs)
    except RuntimeError as exc:
        if fallback_cpu and "out of memory" in str(exc).lower() and chosen_device != "cpu":
            print("[Fallback] CUDA out of memory. Reloading on CPU...", file=sys.stderr)
            torch.cuda.empty_cache()
            kwargs["device"] = "cpu"
            kwargs["optimize"] = False
            return VoxCPM.from_pretrained(model_id, **kwargs)
        raise


def synthesize_text(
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
) -> tuple[np.ndarray, int]:
    """Synthesize arbitrarily long Khmer text into a single 48 kHz NumPy waveform."""
    sample_rate = getattr(getattr(model, "tts_model", None), "sample_rate", 48000)
    chunks = split_khmer_sentences(text, max_chars=max_chars)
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
        if do_trim:
            wav = trim_silence(wav, sample_rate)
        segments.append(wav)
        if idx < len(chunks) - 1 and pause_samples > 0:
            segments.append(silence)

    return np.concatenate(segments), sample_rate


def resolve_style_params(
    presets: dict[str, dict[str, Any]],
    preset_name: str | None,
    style_override: str | None,
    cfg_override: float | None,
    steps_override: int | None,
) -> tuple[str | None, float, int]:
    """Merge preset defaults with explicit CLI/scene overrides."""
    preset = presets.get(preset_name or "", {})
    style = style_override if style_override is not None else preset.get("style")
    cfg = cfg_override if cfg_override is not None else float(preset.get("cfg_value", 2.0))
    steps = (
        steps_override
        if steps_override is not None
        else int(preset.get("inference_timesteps", 10))
    )
    return style, cfg, steps


def run_batch(args: argparse.Namespace, presets: dict[str, dict[str, Any]]) -> None:
    """Synthesize a batch JSON list of items in one model load."""
    items = json.loads(Path(args.batch_json).read_text(encoding="utf-8"))
    out_dir = Path(args.output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    model = load_voxcpm_model(
        model_id=args.model,
        device=args.device,
        optimize=not args.no_optimize,
        lora_path=args.lora_path,
        lora_r=args.lora_r,
        lora_alpha=args.lora_alpha,
        fallback_cpu=not args.no_cpu_fallback,
    )

    manifest: list[dict[str, Any]] = []
    merged_segments: list[np.ndarray] = []
    merged_sr = 48000

    for index, item in enumerate(items):
        item_id = item.get("id") or f"line_{index + 1:03d}"
        wav_path = out_dir / f"{item_id}.wav"

        if not args.overwrite and wav_path.exists():
            wav, sr = sf.read(str(wav_path), dtype="float32")
            duration_sec = round(float(wav.shape[0]) / float(sr), 3)
            print(f"[{index + 1}/{len(items)}] [SKIP] {wav_path.name} ({duration_sec:.2f}s)")
        else:
            style, cfg, steps = resolve_style_params(
                presets,
                item.get("preset") or args.preset,
                item.get("style") if "style" in item else args.style,
                item.get("cfg_value") if "cfg_value" in item else args.cfg_value,
                item.get("inference_timesteps")
                if "inference_timesteps" in item
                else args.inference_timesteps,
            )
            wav, sr = synthesize_text(
                model=model,
                text=item["text"],
                style=style,
                reference_wav=item.get("reference_wav") or args.reference_wav,
                prompt_wav=item.get("prompt_wav") or args.prompt_wav,
                prompt_text=item.get("prompt_text") or args.prompt_text,
                cfg_value=cfg,
                inference_timesteps=steps,
                max_chars=args.max_chars,
                sentence_pause_ms=args.sentence_pause_ms,
                do_trim=not args.no_trim,
            )
            sf.write(str(wav_path), wav, sr)
            duration_sec = round(float(wav.shape[0]) / float(sr), 3)
            print(f"[{index + 1}/{len(items)}] {wav_path.name} ({duration_sec:.2f}s)")

        merged_sr = sr
        merged_segments.append(np.asarray(wav, dtype=np.float32).squeeze())
        pause_ms = int(item.get("pause_ms", args.sentence_pause_ms))
        if index < len(items) - 1 and pause_ms > 0:
            merged_segments.append(np.zeros(int(sr * (pause_ms / 1000.0)), dtype=np.float32))

        manifest.append(
            {
                "id": item_id,
                "wav_path": str(wav_path),
                "sample_rate": sr,
                "duration_sec": duration_sec,
                "text": item["text"],
            }
        )

    manifest_path = out_dir / "audio_manifest.json"
    manifest_path.write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(f"Saved manifest: {manifest_path}")

    if args.merge_output and merged_segments:
        merged_wav = np.concatenate(merged_segments)
        merge_path = Path(args.merge_output)
        merge_path.parent.mkdir(parents=True, exist_ok=True)
        sf.write(str(merge_path), merged_wav, merged_sr)
        print(f"Merged audio: {merge_path} ({merged_wav.shape[0] / merged_sr:.2f}s)")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="VoxCPM2 Khmer TTS generator")
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--text", help="Khmer/multilingual text to speak")
    source.add_argument("--text-file", help="Path to UTF-8 text file")
    source.add_argument("--batch-json", help="Path to JSON array of {id, text, ...}")

    parser.add_argument("--output", default="output.wav", help="Output WAV path (single mode)")
    parser.add_argument("--output-dir", default="tts_out", help="Output dir (batch mode)")
    parser.add_argument("--merge-output", default=None, help="Optional merged WAV path in batch mode")
    parser.add_argument("--overwrite", action="store_true", help="Re-synthesize existing batch WAVs")
    parser.add_argument("--model", default=DEFAULT_MODEL, help="HF model ID or local dir")
    parser.add_argument("--device", default="auto", choices=["auto", "cpu", "cuda", "mps"])
    parser.add_argument("--no-optimize", action="store_true", help="Disable torch.compile")
    parser.add_argument("--no-cpu-fallback", action="store_true", help="Fail instead of CPU fallback on OOM")

    parser.add_argument("--preset", help="Preset name from resources/voice_presets.json")
    parser.add_argument("--style", help="Voice design description (English or target tags)")
    parser.add_argument("--reference-wav", help="3-15s reference WAV for zero-shot cloning")
    parser.add_argument("--prompt-wav", help="Prompt WAV for continuation cloning")
    parser.add_argument("--prompt-text", help="Exact transcript of --prompt-wav")

    parser.add_argument("--lora-path", help="Optional LoRA weights path or HF repo")
    parser.add_argument("--lora-r", type=int, default=32)
    parser.add_argument("--lora-alpha", type=int, default=16)

    parser.add_argument("--cfg-value", type=float, default=None)
    parser.add_argument("--inference-timesteps", type=int, default=None)
    parser.add_argument("--max-chars", type=int, default=180)
    parser.add_argument("--sentence-pause-ms", type=int, default=180)
    parser.add_argument("--no-trim", action="store_true")
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    presets = load_presets()

    if args.batch_json:
        run_batch(args, presets)
        return

    text = args.text if args.text is not None else Path(args.text_file).read_text(encoding="utf-8")
    style, cfg, steps = resolve_style_params(
        presets, args.preset, args.style, args.cfg_value, args.inference_timesteps
    )

    model = load_voxcpm_model(
        model_id=args.model,
        device=args.device,
        optimize=not args.no_optimize,
        lora_path=args.lora_path,
        lora_r=args.lora_r,
        lora_alpha=args.lora_alpha,
        fallback_cpu=not args.no_cpu_fallback,
    )
    wav, sr = synthesize_text(
        model=model,
        text=text,
        style=style,
        reference_wav=args.reference_wav,
        prompt_wav=args.prompt_wav,
        prompt_text=args.prompt_text,
        cfg_value=cfg,
        inference_timesteps=steps,
        max_chars=args.max_chars,
        sentence_pause_ms=args.sentence_pause_ms,
        do_trim=not args.no_trim,
    )
    out_path = Path(args.output)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(out_path), wav, sr)
    print(f"Saved {out_path} ({wav.shape[0] / sr:.2f}s @ {sr} Hz)")


if __name__ == "__main__":
    main()
