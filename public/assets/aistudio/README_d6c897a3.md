# 🎙️ VoxCPM2 Khmer TTS & Video Kit (ឥតគិតថ្លៃ API ១០០%)

កញ្ចប់ Script និងការណែនាំសម្រាប់ដំឡើង **VoxCPM2** លើកុំព្យូទ័រ Windows ផ្ទាល់ ដើម្បីផលិត **សំឡេង AI ខ្មែរកម្រិត 48 kHz** និង **Voice Cloning** ដោយ **គ្មានថ្លៃ API (0 API Cost)**។

---

## 💻 ១. តម្រូវការ Spec កុំព្យូទ័រ (Windows 10 / 11)

| កម្រិត | GPU | RAM | ទំហំ SSD ទំនេរ |
| :--- | :--- | :--- | :--- |
| **ណែនាំ (លឿនបំផុត)** | NVIDIA RTX **8 GB VRAM+** | **16 GB+** | **15 GB+** |
| **ម៉ាស៊ីនធម្មតា (រត់បាន)** | NVIDIA **4 GB VRAM** (ឧ. RTX 3050) ឬ **CPU Mode / GGUF Q8_0** | **8–16 GB** | **15 GB+** |

---

## 📦 ២. ប្រភព Model Open-Source (ហ្វ្រី ១០០%)

* **Base Model:** [openbmb/VoxCPM2](https://huggingface.co/openbmb/VoxCPM2)
* **Khmer Fine-tune Model:** [ravuthz/VoxCPM2-khmer](https://huggingface.co/ravuthz/VoxCPM2-khmer)
* **GGUF Quantized (សម្រាប់ GPU 4 GB / CPU):** សូមអាន [references/low_vram_gguf_guide.md](references/low_vram_gguf_guide.md)

---

## 🚀 ៣. របៀបដំឡើងពីដំបូង (Windows PowerShell)

### ជំហានទី ១៖ ទាញយក Code នេះ
ចុចប៊ូតុង **Code → Download ZIP** (រួច Extract) ឬបើក Terminal រត់៖
```powershell
git clone https://github.com/chomroeun123/voxcpm2-khmer-tts-.git
cd voxcpm2-khmer-tts-
```

### ជំហានទី ២៖ ដំឡើង Python 3.11 + PyTorch + VoxCPM2 ដោយស្វ័យប្រវត្តិ
Script ខាងក្រោមនឹងដំឡើង `uv`, Python `3.11` (ដាច់ដោយឡែក មិនប៉ះពាល់ប្រព័ន្ធ), PyTorch និង `voxcpm` ទៅក្នុង `%USERPROFILE%\voxcpm2-khmer`៖
```powershell
powershell -ExecutionPolicy Bypass -File ".\scripts\install_voxcpm2.ps1"
```

*(ជម្រើសបន្ថែម៖)*
* បើម៉ាស៊ីន **គ្មាន GPU NVIDIA** (ប្រើ CPU សុទ្ធ)៖
  ```powershell
  powershell -ExecutionPolicy Bypass -File ".\scripts\install_voxcpm2.ps1" -CpuOnly
  ```
* បើចង់ទាញ Model ភាសាខ្មែរ `ravuthz/VoxCPM2-khmer` ទុកជាស្រេចពេលដំឡើង៖
  ```powershell
  powershell -ExecutionPolicy Bypass -File ".\scripts\install_voxcpm2.ps1" -ModelId "ravuthz/VoxCPM2-khmer" -DownloadModel
  ```

### ជំហានទី ៣៖ ដំឡើង FFmpeg (សម្រាប់កាត់តវីដេអូ)
```powershell
winget install Gyan.FFmpeg
```

---

## 🎤 ៤. របៀបប្រើប្រាស់

### A. បង្កើតសំឡេង AI ខ្មែរធម្មតា (Text-to-Speech)
```powershell
& "$env:USERPROFILE\voxcpm2-khmer\.venv\Scripts\python.exe" `
  ".\scripts\khmer_tts.py" `
  --text "សួស្តីអ្នកទាំងអស់គ្នា! នេះជាសំឡេងខ្មែរដែលផលិតលើកុំព្យូទ័រផ្ទាល់។" `
  --style "Warm, clear professional Khmer narrator, steady pace" `
  --output "output.wav"
```

### B. Clone សំឡេងខ្លួនឯង (ប្រើសំណាកសំឡេង ៥–១៥ វិនាទី)
ថតសំឡេងស្អាតគ្មានសំឡេងរំខានប្រវែង **5–15 វិនាទី** (ឧ. `narrator_ref.wav`) រួច Run៖
```powershell
& "$env:USERPROFILE\voxcpm2-khmer\.venv\Scripts\python.exe" `
  ".\scripts\khmer_tts.py" `
  --text-file "script_km.txt" `
  --reference-wav "narrator_ref.wav" `
  --output "cloned_khmer.wav"
```

### C. កាត់តវីដេអូ + Subtitle (`.srt`) ស្វ័យប្រវត្តិ
សូមមើលគំរូក្នុង [examples/sample_storyboard.json](examples/sample_storyboard.json) រួច Run៖
```powershell
& "$env:USERPROFILE\voxcpm2-khmer\.venv\Scripts\python.exe" `
  ".\scripts\video_pipeline.py" `
  --storyboard ".\examples\sample_storyboard.json" `
  --output-dir ".\build_video" `
  --device auto
```

---

## 💡 គន្លឹះសំខាន់សម្រាប់ភាសាខ្មែរ
1. **សរសេរលេខជាអក្សរខ្មែរ** ជំនួសលេខឡាតាំង (ឧ. សរសេរ `ពីរពាន់ម្ភៃប្រាំមួយ` ជំនួស `2026`, `មួយរយភាគរយ` ជំនួស `100%`) ដើម្បីឱ្យ AI អានច្បាស់គ្រប់ពាក្យ។
2. **ម៉ាស៊ីនមាន GPU 4 GB VRAM** បើ Run CUDA ធម្មតាអស់ VRAM សូមប្រើ `--device cpu --no-optimize` ឬប្រើ `GGUF Q8_0` តាម [references/low_vram_gguf_guide.md](references/low_vram_gguf_guide.md)។

---

## 📁 រចនាសម្ព័ន្ធឯកសារ
* `scripts/install_voxcpm2.ps1` — Script ដំឡើង `uv`, Python `3.11`, PyTorch និង VoxCPM2
* `scripts/khmer_tts.py` — បម្លែងអក្សរខ្មែរទៅជា WAV 48 kHz & Voice Cloning
* `scripts/video_pipeline.py` — ផ្គុំវីដេអូ + សំឡេង + Subtitle `.srt` ដោយស្វ័យប្រវត្តិ
* `resources/voice_presets.json` — កំណត់ Tone សំឡេង (`storyteller`, `news_anchor`, `short_reel`, `teacher`)
* `examples/sample_storyboard.json` — គំរូ Storyboard JSON សម្រាប់ `video_pipeline.py`
* `references/low_vram_gguf_guide.md` — ការណែនាំប្រើ `GGUF Q8_0` សម្រាប់ GPU 4 GB ឬ CPU
