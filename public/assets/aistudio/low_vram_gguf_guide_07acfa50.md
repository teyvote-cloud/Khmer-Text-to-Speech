# Low-VRAM (4 GB GPU) & CPU Optimization Guide

Standard PyTorch `openbmb/VoxCPM2` (2B parameters in BF16/FP16) typically uses ~8 GB VRAM.
If your GPU has **4 GB VRAM** (e.g., RTX 3050 Laptop) or you want faster CPU/Vulkan inference:

## Option 1: CPU Mode in Python (`voxcpm`)
Pass `--device cpu --no-optimize` to `khmer_tts.py` or `video_pipeline.py`.
This uses system RAM (~6–8 GB RAM) and works reliably with zero VRAM limits, though synthesis is slower than GPU.

## Option 2: Quantized GGUF via `llama.cpp-omni` (Recommended for 4 GB VRAM)
Using GGUF `Q8_0` (~1.6 GB BaseLM) + `F16` Acoustic weights fits comfortably within 4 GB VRAM or runs fast on CPU:

1. Install prerequisites: **Git**, **CMake >= 3.20**, and **Visual Studio (Desktop development with C++)**.
2. Clone and build `llama.cpp-omni`:
   ```powershell
   git clone https://github.com/tc-mb/llama.cpp-omni.git
   cd llama.cpp-omni
   cmake -B build -DCMAKE_BUILD_TYPE=Release -DGGML_CUDA=ON
   cmake --build build --target voxcpm2-cli --config Release -j
   ```
   *(For AMD/Intel iGPU, replace `-DGGML_CUDA=ON` with `-DGGML_VULKAN=ON`; omit for CPU-only.)*
3. Download GGUF weights (e.g. `ggml-org/VoxCPM2-GGUF` or `DennisHuang648/VoxCPM2-GGUF`):
   ```powershell
   huggingface-cli download ggml-org/VoxCPM2-GGUF --local-dir .\models\voxcpm2-gguf
   ```
4. Run inference:
   ```powershell
   .\build\bin\Release\voxcpm2-cli `
     --baselm .\models\voxcpm2-gguf\VoxCPM2-BaseLM-Q8_0.gguf `
     --acoustic .\models\voxcpm2-gguf\VoxCPM2-Acoustic-F16.gguf `
     --prompt "(Warm clear voice) សួស្តី!" `
     --output output.wav
   ```
