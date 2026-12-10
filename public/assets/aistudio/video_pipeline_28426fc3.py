"""Automated 10x faster Khmer video assembly pipeline using VoxCPM2 + FFmpeg."""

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

    for idx, scene in enumerate(storyboard["scenes"]):
        scene_id = scene.get("id") or f"scene_{idx + 1:02d}"
        item: dict[str, Any] = {
            "id": scene_id,
            "text": scene["text"],
        }
        if scene.get("preset") or default_preset:
            item["preset"] = scene.get("preset") or default_preset
        for key in ("style", "cfg_value", "inference_timesteps", "prompt_text"):
            if key in scene:
                item[key] = scene[key]
        for path_key in ("reference_wav", "prompt_wav"):
            if scene.get(path_key):
                p = Path(scene[path_key])
                item[path_key] = str(p if p.is_absolute() else (storyboard_dir / p).resolve())
        batch_items.append(item)

    batch_json_path = audio_dir / "batch_tts.json"
    audio_dir.mkdir(parents=True, exist_ok=True)
    batch_json_path.write_text(
        json.dumps(batch_items, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    cmd = [
        sys.executable,
        str(SCRIPT_DIR / "khmer_tts.py"),
        "--batch-json",
        str(batch_json_path),
        "--output-dir",
        str(audio_dir),
        "--model",
        args.model or storyboard.get("model", "openbmb/VoxCPM2"),
        "--device",
        args.device,
    ]
    if args.no_optimize:
        cmd.append("--no-optimize")
    if args.lora_path or storyboard.get("lora_path"):
        cmd.extend(["--lora-path", args.lora_path or storyboard["lora_path"]])

    run_cmd(cmd, dry_run=args.dry_run)
    manifest_path = audio_dir / "audio_manifest.json"
    if args.dry_run:
        return [
            {
                "id": item["id"],
                "wav_path": str(audio_dir / f"{item['id']}.wav"),
                "duration_sec": 3.0,
                "text": item["text"],
            }
            for item in batch_items
        ]
    return json.loads(manifest_path.read_text(encoding="utf-8"))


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
    """Render one synchronized MP4 segment for a scene and return its total duration."""
    pause_sec = float(scene.get("pause_ms", 350)) / 1000.0
    total_dur = round(audio_dur + pause_sec, 3)

    media_rel = scene.get("media", "")
    media_path = Path(media_rel)
    if media_rel and not media_path.is_absolute():
        media_path = (storyboard_dir / media_path).resolve()

    # Hybrid workflow: automatically prefer matching Flow AI .mp4 clip if present
    if media_path.suffix.lower() in IMAGE_EXTS:
        video_candidate = media_path.with_suffix(".mp4")
        if video_candidate.exists():
            media_path = video_candidate

    scale_pad = (
        f"scale={width}:{height}:force_original_aspect_ratio=decrease,"
        f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,format=yuv420p"
    )

    cmd = ["ffmpeg", "-y"]
    ext = media_path.suffix.lower() if media_rel else ""

    if not media_rel or not media_path.exists():
        raise FileNotFoundError(f"Scene '{scene.get('id', '?')}' media not found: {media_path}")

    if ext in IMAGE_EXTS:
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
        blocks.append(
            f"{idx}\n{format_srt_time(start)} --> {format_srt_time(end)}\n{text.strip()}\n"
        )
    srt_path.write_text("\n".join(blocks), encoding="utf-8")


def escape_ffmpeg_filter_path(path: Path) -> str:
    """Escape Windows path colons and backslashes for FFmpeg filter arguments."""
    return str(path.resolve()).replace("\\", "/").replace(":", "\\:")


def assemble_video(args: argparse.Namespace) -> None:
    """Orchestrate TTS synthesis, scene rendering, SRT generation, and final muxing."""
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
    concat_lines = [f"file '{p.as_posix()}'" for p in clip_paths]
    concat_list_path.write_text("\n".join(concat_lines) + "\n", encoding="utf-8")

    merged_path = out_dir / "merged_no_bgm.mp4"
    run_cmd(
        [
            "ffmpeg",
            "-y",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            str(concat_list_path),
            "-c",
            "copy",
            str(merged_path),
        ],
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
        vf_opt = []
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
    parser = argparse.ArgumentParser(description="VoxCPM2 Khmer automated video assembler")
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
