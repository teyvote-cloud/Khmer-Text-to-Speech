export interface ApsaraVoice {
  id: string;
  name: string;
  language: "Khmer" | "English";
  gender: "female" | "male";
  category: string;
  format: "mp3" | "wav";
  filePath: string;
  sampleUrl: string;
  refText: string;
  recommendedPreset: PresetKey;
}

export type PresetKey = "news_anchor" | "storyteller" | "short_reel" | "teacher";

export interface VoicePreset {
  key: PresetKey;
  label: string;
  khmerLabel: string;
  style: string;
  cfg_value: number;
  inference_timesteps: number;
}

export type SynthesisEngine = "voxcpm2" | "gguf";

export interface StoryboardScene {
  id: string;
  media: string;
  text: string;
  voice: string;
  preset: PresetKey;
  clone_mode: "continuation" | "zeroshot" | "style_only";
  pause_ms: number;
  ken_burns: boolean;
  customStyle?: string;
  localMediaUrl?: string;
  localMediaType?: "image" | "video";
  localAudioUrl?: string;
  measuredDurationSec?: number;
}

export interface StoryboardProject {
  title: string;
  resolution: string;
  fps: number;
  device: "auto" | "cuda" | "cpu";
  model: string;
  default_preset: PresetKey;
  default_voice: string;
  voices_manifest: string;
  reference_dir: string;
  bgm_path: string;
  bgm_volume: number;
  burn_subtitles: boolean;
  scenes: StoryboardScene[];
}

export const VOICE_PRESETS: Record<PresetKey, VoicePreset> = {
  news_anchor: {
    key: "news_anchor",
    label: "News Anchor",
    khmerLabel: "អ្នកអានព័ត៌មាន",
    style: "Clear, confident, articulate broadcast narrator, medium-steady pace, neutral studio tone",
    cfg_value: 2.0,
    inference_timesteps: 10,
  },
  storyteller: {
    key: "storyteller",
    label: "Storyteller",
    khmerLabel: "អ្នកនិទានរឿង",
    style: "Warm, expressive, gentle storytelling voice, natural pauses, engaging tone",
    cfg_value: 2.2,
    inference_timesteps: 12,
  },
  short_reel: {
    key: "short_reel",
    label: "Short Reel",
    khmerLabel: "វីដេអូខ្លី TikTok / Reels",
    style: "Energetic, youthful, crisp social media presenter, slightly faster upbeat pace",
    cfg_value: 2.0,
    inference_timesteps: 10,
  },
  teacher: {
    key: "teacher",
    label: "Teacher",
    khmerLabel: "គ្រូបង្រៀន / អប់រំ",
    style: "Calm, patient, encouraging educator voice, clear pronunciation, measured pace",
    cfg_value: 2.0,
    inference_timesteps: 10,
  },
};

export const APSARA_VOICES: ApsaraVoice[] = [
  {
    id: "91",
    name: "Maly",
    language: "Khmer",
    gender: "female",
    category: "Standard",
    format: "mp3",
    filePath: "Maly.mp3",
    sampleUrl: "/assets/aistudio/Maly_bc7fab0a.mp3",
    refText:
      "នេះគឺជាឧទាហរណ៍នៃរបៀបដែលសំឡេងនេះនិយាយភាសាខ្មែរ ជាមួយនឹងការបញ្ចេញសំឡេងត្រឹមត្រូវតាមអក្ខរាវិរុទ្ធ ដែលមានគុណភាពខ្ពស់ដែលស័ក្តិសមបំផុតសម្រាប់សៀវភៅសំឡេង ការបញ្ចូលសំឡេងក្នុងវីដេអូ ការផ្សព្វផ្សាយពាណិជ្ជកម្ម និងគម្រោងផ្សេងៗជាច្រើនទៀត។",
    recommendedPreset: "storyteller",
  },
  {
    id: "93",
    name: "Arun",
    language: "Khmer",
    gender: "male",
    category: "Standard",
    format: "mp3",
    filePath: "Arun.mp3",
    sampleUrl: "/assets/aistudio/Arun_60bc7182.mp3",
    refText:
      "នេះគឺជាឧទាហរណ៍ នៃរបៀបដែលសំឡេងនេះនិយាយភាសាខ្មែរ ជាមួយនឹងការបញ្ចេញសំឡេងត្រឹមត្រូវតាមអក្ខរាវិរុទ្ធ ដែលមានគុណភាពខ្ពស់ ដែលស័ក្តិសមបំផុត សម្រាប់សៀវភៅសំឡេង ការបញ្ចូលសំឡេងក្នុងវីដេអូ ការផ្សព្វផ្សាយពាណិជ្ជកម្ម និងគម្រោងផ្សេងៗជាច្រើនទៀត។",
    recommendedPreset: "news_anchor",
  },
  {
    id: "94",
    name: "Bora",
    language: "Khmer",
    gender: "male",
    category: "Standard",
    format: "mp3",
    filePath: "Bora.mp3",
    sampleUrl: "/assets/aistudio/Bora_642cc570.mp3",
    refText:
      "នេះគឺជាឧទាហរណ៍នៃរបៀបដែលសម្លេងនេះនិយាយភាសាខ្មែរ ជាមួយនឹងការបញ្ចេញសម្លេងត្រឹមត្រូវតាមអក្ខរាវិរុទ្ធដែលមានគុណភាពខ្ពស់ ដែលស័ក្តិសមបំផុតសម្រាប់សៀវភៅសម្លេង ការបញ្ចូលសម្លេងក្នុងវីដេអូ ការផ្សព្វផ្សាយពាណិជ្ជកម្ម និងគម្រោងផ្សេងៗជាច្រើនទៀត។",
    recommendedPreset: "teacher",
  },
  {
    id: "36",
    name: "Borey",
    language: "Khmer",
    gender: "male",
    category: "Standard",
    format: "mp3",
    filePath: "Borey.mp3",
    sampleUrl: "/assets/aistudio/Borey_24516e01.mp3",
    refText:
      "នេះគឺជាឧទាហរណ៍នៃរបៀបដែលសម្លេងនេះនិយាយភាសាខ្មែរ ជាមួយនឹងការបញ្ចេញសម្លេងត្រឹមត្រូវតាមអក្ខរាវិរុទ្ធ ដែលធ្វើឱ្យអ្នកស្តាប់ងាយស្រួលយល់ និងមានអារម្មណ៍ជឿជាក់ទៅលើបច្ចេកវិទ្យាថ្មីមួយនេះ។",
    recommendedPreset: "news_anchor",
  },
  {
    id: "40",
    name: "Bosba",
    language: "Khmer",
    gender: "female",
    category: "Standard",
    format: "mp3",
    filePath: "Bosba.mp3",
    sampleUrl: "/assets/aistudio/Bosba_2118e624.mp3",
    refText:
      "នេះគឺជាឧទាហរណ៍នៃរបៀបដែលសម្លេងនេះនិយាយភាសាខ្មែរ ជាមួយនឹងការបញ្ចេញសម្លេងត្រឹមត្រូវតាមអក្ខរាវិរុទ្ធ ដែលធ្វើឱ្យអ្នកស្តាប់ងាយស្រួលយល់ និងមានអារម្មណ៍ជឿជាក់ទៅលើបច្ចេកវិទ្យាថ្មីមួយនេះ។",
    recommendedPreset: "short_reel",
  },
  {
    id: "95",
    name: "Chanda",
    language: "Khmer",
    gender: "male",
    category: "Standard",
    format: "mp3",
    filePath: "Chanda.mp3",
    sampleUrl: "/assets/aistudio/Chanda_6cbbcda0.mp3",
    refText:
      "នេះគឺជាឧទាហរណ៍នៃរបៀបដែលសម្លេងនេះនិយាយភាសាខ្មែរ ជាមួយនឹងការបញ្ចេញសម្លេងត្រឹមត្រូវតាមអក្ខរាវិរុទ្ធ ដែលមានគុណភាពខ្ពស់ដែលសាកសមបំផុតសម្រាប់សៀវភៅសម្លេង ការបញ្ចូលសម្លេងក្នុងវីដេអូ ការផ្សព្វផ្សាយពាណិជ្ជកម្ម និងគម្រោងផ្សេងៗជាច្រើនទៀត។",
    recommendedPreset: "teacher",
  },
  {
    id: "16985",
    name: "Dara",
    language: "Khmer",
    gender: "male",
    category: "Standard",
    format: "mp3",
    filePath: "Dara.mp3",
    sampleUrl: "/assets/aistudio/Dara_a7cf3c93.mp3",
    refText:
      "នេះគឺជាឧទាហរណ៍នៃរបៀបដែលសំឡេងនេះនិយាយភាសាខ្មែរ ជាមួយនឹងការបញ្ចេញសំឡេងត្រឹមត្រូវតាមអក្ខរាវិរុទ្ធ ដែលមានគុណភាពខ្ពស់ដែលស័ក្តិសមបំផុតសម្រាប់សៀវភៅសំឡេង ការបញ្ចូលសំឡេងក្នុងវីដេអូ ការផ្សព្វផ្សាយពាណិជ្ជកម្ម និងគម្រោងផ្សេងៗជាច្រើនទៀត។",
    recommendedPreset: "short_reel",
  },
  {
    id: "18355",
    name: "Emma",
    language: "English",
    gender: "female",
    category: "Standard",
    format: "mp3",
    filePath: "Emma.mp3",
    sampleUrl: "/assets/aistudio/Emma_5b72ef2e.mp3",
    refText:
      "This is an example of how this voice speaks English, with high-quality, accurate pronunciation that is well suited for audiobooks, video voiceovers, advertisements, and many other projects.",
    recommendedPreset: "teacher",
  },
  {
    id: "18353",
    name: "Ethan",
    language: "English",
    gender: "male",
    category: "Standard",
    format: "mp3",
    filePath: "Ethan.mp3",
    sampleUrl: "/assets/aistudio/Ethan_959e95e5.mp3",
    refText:
      "This is an example of how this voice speaks English, with high-quality, accurate pronunciation that is well suited for audiobooks, video voiceovers, advertisements, and many other projects.",
    recommendedPreset: "news_anchor",
  },
  {
    id: "18354",
    name: "James",
    language: "English",
    gender: "male",
    category: "Standard",
    format: "mp3",
    filePath: "James.mp3",
    sampleUrl: "/assets/aistudio/James_a8b73e8f.mp3",
    refText:
      "This is an example of how this voice speaks English, with high-quality, accurate pronunciation that is well suited for audiobooks, video voiceovers, advertisements, and many other projects.",
    recommendedPreset: "storyteller",
  },
  {
    id: "16987",
    name: "Mey",
    language: "Khmer",
    gender: "female",
    category: "Standard",
    format: "wav",
    filePath: "Mey.wav",
    sampleUrl: "/assets/aistudio/Mey_04d94724.wav",
    refText:
      "នេះគឺជាឧទាហរណ៍នៃរបៀបដែលសំឡេងនេះនិយាយភាសាខ្មែរ ជាមួយនឹងការបញ្ចេញសំឡេងត្រឹមត្រូវតាមអក្ខរាវិរុទ្ធ ដែលមានគុណភាពខ្ពស់ដែលស័ក្តិសមបំផុតសម្រាប់សៀវភៅសំឡេង ការបញ្ចូលសំឡេងក្នុងវីដេអូ ការផ្សព្វផ្សាយពាណិជ្ជកម្ម និងគម្រោងផ្សេងៗជាច្រើនទៀត។",
    recommendedPreset: "teacher",
  },
  {
    id: "90",
    name: "Neary",
    language: "Khmer",
    gender: "female",
    category: "Standard",
    format: "mp3",
    filePath: "Neary.mp3",
    sampleUrl: "/assets/aistudio/Neary_0948d00c.mp3",
    refText:
      "នេះគឺជាឧទាហរណ៍នៃរបៀបដែលសម្លេងនេះនិយាយភាសាខ្មែរ ជាមួយនឹងការបញ្ចេញសម្លេងត្រឹមត្រូវតាមអក្ខរាវិរុទ្ធដែលមានគុណភាពខ្ពស់ ដែលសាកសមបំផុតសម្រាប់សៀវភៅសម្លេង ការបញ្ចូលសម្លេងក្នុងវីដេអូ ការផ្សព្វផ្សាយពាណិជ្ជកម្ម និងទម្រង់ផ្សេងៗជាច្រើនទៀត។",
    recommendedPreset: "news_anchor",
  },
  {
    id: "12966",
    name: "Nita",
    language: "Khmer",
    gender: "female",
    category: "Standard",
    format: "wav",
    filePath: "Nita.wav",
    sampleUrl: "/assets/aistudio/Nita_486062b5.wav",
    refText:
      "នេះគឺជាឧទាហរណ៍នៃរបៀបដែលសម្លេងនេះនិយាយភាសាខ្មែរ ជាមួយនឹងការបញ្ចេញសម្លេងត្រឹមត្រូវតាមអក្ខរាវិរុទ្ធដែលមានគុណភាពខ្ពស់ ដែលស័ក្តិសមបំផុតសម្រាប់សៀវភៅសម្លេង ការបញ្ចូលសម្លេងក្នុងវីដេអូ ការផ្សព្វផ្សាយពាណិជ្ជកម្ម និងគម្រោងផ្សេងៗជាច្រើនទៀត។",
    recommendedPreset: "short_reel",
  },
  {
    id: "18356",
    name: "Olivia",
    language: "English",
    gender: "female",
    category: "Standard",
    format: "mp3",
    filePath: "Olivia.mp3",
    sampleUrl: "/assets/aistudio/Olivia_bd0ee0cf.mp3",
    refText:
      "This is an example of how this voice speaks English, with high-quality, accurate pronunciation that is well suited for audiobooks, video voiceovers, advertisements, and many other projects.",
    recommendedPreset: "short_reel",
  },
  {
    id: "89",
    name: "Oudom",
    language: "Khmer",
    gender: "male",
    category: "Standard",
    format: "mp3",
    filePath: "Oudom.mp3",
    sampleUrl: "/assets/aistudio/Oudom_b71f48d6.mp3",
    refText:
      "នេះគឺជាឧទាហរណ៍ នៃរបៀបដែលសំឡេងនេះនិយាយភាសាខ្មែរ ជាមួយនឹងការបញ្ចេញសំឡេងត្រឹមត្រូវតាមអក្ខរាវិរុទ្ធ ដែលមានគុណភាពខ្ពស់ ដែលស័ក្តិសមបំផុតសម្រាប់សៀវភៅសំឡេង ការបញ្ចូលសំឡេងក្នុងវីដេអូ ការផ្សព្វផ្សាយពាណិជ្ជកម្ម និងគម្រោងផ្សេងៗជាច្រើនទៀត។",
    recommendedPreset: "news_anchor",
  },
  {
    id: "88",
    name: "Phanin",
    language: "Khmer",
    gender: "female",
    category: "Standard",
    format: "mp3",
    filePath: "Phanin.mp3",
    sampleUrl: "/assets/aistudio/Phanin_eaa3e58b.mp3",
    refText:
      "នេះគឺជាឧទាហរណ៍ នៃរបៀបដែលសំឡេងនេះនិយាយភាសាខ្មែរ ជាមួយនឹងការបញ្ចេញសំឡេងត្រឹមត្រូវតាមអក្ខរាវិរុទ្ធ ដែលមានគុណភាពខ្ពស់ ដែលសាកសមបំផុតសម្រាប់សៀវភៅសំឡេង ការបញ្ចូលសំឡេងក្នុងវីដេអូ ការផ្សព្វផ្សាយពាណិជ្ជកម្ម និងគម្រោងផ្សេងៗជាច្រើនទៀត។",
    recommendedPreset: "teacher",
  },
  {
    id: "87",
    name: "Rithy",
    language: "Khmer",
    gender: "male",
    category: "Standard",
    format: "mp3",
    filePath: "Rithy.mp3",
    sampleUrl: "/assets/aistudio/Rithy_f3851cf5.mp3",
    refText:
      "នេះគឺជាឧទាហរណ៍នៃរបៀបដែលសំឡេងនេះនិយាយភាសាខ្មែរ ជាមួយនឹងការបញ្ចេញសំឡេងត្រឹមត្រូវតាមអក្ខរាវិរុទ្ធ ដែលមានគុណភាពខ្ពស់ ដែលសាកសមបំផុតសម្រាប់សៀវភៅសំឡេង ការបញ្ចូលសំឡេងក្នុងវីដេអូ ការផ្សព្វផ្សាយពាណិជ្ជកម្ម និងគម្រោងផ្សេងៗជាច្រើនទៀត។",
    recommendedPreset: "news_anchor",
  },
  {
    id: "16989",
    name: "Seth",
    language: "Khmer",
    gender: "male",
    category: "Standard",
    format: "wav",
    filePath: "Seth.wav",
    sampleUrl: "/assets/aistudio/Seth_98eeb13e.wav",
    refText:
      "នេះគឺជាឧទាហរណ៍នៃរបៀបដែលសំឡេងនេះនិយាយភាសាខ្មែរ ជាមួយនឹងការបញ្ចេញសំឡេងត្រឹមត្រូវតាមអក្ខរាវិរុទ្ធ ដែលមានគុណភាពខ្ពស់ដែលស័ក្តិសមបំផុតសម្រាប់សៀវភៅសំឡេង ការបញ្ចូលសំឡេងក្នុងវីដេអូ ការផ្សព្វផ្សាយពាណិជ្ជកម្ម និងគម្រោងផ្សេងៗជាច្រើនទៀត។",
    recommendedPreset: "teacher",
  },
  {
    id: "86",
    name: "Setha",
    language: "Khmer",
    gender: "male",
    category: "Standard",
    format: "mp3",
    filePath: "Setha.mp3",
    sampleUrl: "/assets/aistudio/Setha_0b5b6acd.mp3",
    refText:
      "នេះគឺជាឧទាហរណ៍នៃរបៀបដែលសំឡេងនេះនិយាយភាសាខ្មែរ ជាមួយនឹងការបញ្ចេញសំឡេងត្រឹមត្រូវតាមអក្ខរាវិរុទ្ធដែលមានគុណភាពខ្ពស់ ដែលស័ក្តិសមបំផុតសម្រាប់សៀវភៅសំឡេង ការបញ្ចូលសំឡេងក្នុងវីដេអូ ការផ្សព្វផ្សាយពាណិជ្ជកម្ម និងគម្រោងផ្សេងៗជាច្រើនទៀត",
    recommendedPreset: "short_reel",
  },
  {
    id: "16991",
    name: "Soklin",
    language: "Khmer",
    gender: "female",
    category: "Standard",
    format: "wav",
    filePath: "Soklin.wav",
    sampleUrl: "/assets/aistudio/Soklin_01316a42.wav",
    refText:
      "នេះគឺជាឧទាហរណ៍នៃរបៀបដែលសំឡេងនេះនិយាយភាសាខ្មែរ ជាមួយនឹងការបញ្ចេញសំឡេងត្រឹមត្រូវតាមអក្ខរាវិរុទ្ធ ដែលមានគុណភាពខ្ពស់ដែលស័ក្តិសមបំផុតសម្រាប់សៀវភៅសំឡេង ការបញ្ចូលសំឡេងក្នុងវីដេអូ ការផ្សព្វផ្សាយពាណិជ្ជកម្ម និងគម្រោងផ្សេងៗជាច្រើនទៀត។",
    recommendedPreset: "news_anchor",
  },
  {
    id: "16993",
    name: "Sophon",
    language: "Khmer",
    gender: "male",
    category: "Standard",
    format: "wav",
    filePath: "Sophon.wav",
    sampleUrl: "/assets/aistudio/Sophon_784c3ae1.wav",
    refText:
      "នេះគឺជាគំរូសំឡេងនិទានរឿងជាភាសាខ្មែរ ដែលមានការបញ្ចេញសំឡេងច្បាស់លាស់ ត្រឹមត្រូវតាមអក្ខរាវិរុទ្ធ និងមានទឹកដមសំឡេងពីរោះ ទន់ភ្លន់ ប្រកបដោយមនោសញ្ចេតនា។ សំឡេងនេះអាចបង្ហាញពីអារម្មណ៍ និងបង្កើតភាពរស់រវើកក្នុងសាច់រឿង ធ្វើឱ្យអ្នកស្តាប់មានអារម្មណ៍ដូចជាកំពុងស្ថិតនៅក្នុងហេតុការណ៍ពិតៗ។",
    recommendedPreset: "storyteller",
  },
  {
    id: "16994",
    name: "Sota",
    language: "Khmer",
    gender: "female",
    category: "Standard",
    format: "wav",
    filePath: "Sota.wav",
    sampleUrl: "/assets/aistudio/Sota_ecba1938.wav",
    refText:
      "នេះគឺជាគំរូសំឡេងនិទានរឿងជាភាសាខ្មែរ ដែលមានការបញ្ចេញសំឡេងច្បាស់លាស់ ត្រឹមត្រូវតាមអក្ខរាវិរុទ្ធ និងមានទឹកដមសំឡេងពីរោះ ទន់ភ្លន់ ប្រកបដោយមនោសញ្ចេតនា។ សំឡេងនេះអាចបង្ហាញពីអារម្មណ៍ និងបង្កើតភាពរស់រវើកក្នុងសាច់រឿង ធ្វើឱ្យអ្នកស្តាប់មានអារម្មណ៍ដូចជាកំពុងស្ថិតនៅក្នុងហេតុការណ៍ពិតៗ។",
    recommendedPreset: "storyteller",
  },
  {
    id: "85",
    name: "Theary",
    language: "Khmer",
    gender: "female",
    category: "Standard",
    format: "mp3",
    filePath: "Theary.mp3",
    sampleUrl: "/assets/aistudio/Theary_3f7de0ed.mp3",
    refText:
      "នេះគឺជាឧទាហរណ៍នៃរបៀបដែលសម្លេងនេះនិយាយភាសាខ្មែរ ជាមួយនឹងការបញ្ចេញសម្លេងត្រឹមត្រូវតាមអក្ខរាវិរុទ្ធដែលមានគុណភាពខ្ពស់ ដែលសាកសមបំផុតសម្រាប់សៀវភៅសម្លេង ការបញ្ចូលសម្លេងក្នុងវីដេអូ ការផ្សព្វផ្សាយពាណិជ្ជកម្ម និងគម្រោងផ្សេងៗជាច្រើនទៀត។",
    recommendedPreset: "teacher",
  },
];

export const DEFAULT_STORYBOARD: StoryboardProject = {
  title: "ApsaraVox Zero-API Khmer Video",
  resolution: "1920x1080",
  fps: 30,
  device: "auto",
  model: "ravuthz/VoxCPM2-khmer",
  default_preset: "teacher",
  default_voice: "Sophon",
  voices_manifest: "resources/unified_voices.json",
  reference_dir: "voices",
  bgm_path: "",
  bgm_volume: 0.12,
  burn_subtitles: false,
  scenes: [
    {
      id: "scene_01",
      media: "assets/slide1.png",
      text: "សួស្តីអ្នកទាំងអស់គ្នា! ថ្ងៃនេះយើងនឹងស្វែងយល់ពីរបៀបប្រើប្រាស់បញ្ញាសិប្បនិម្មិតសម្រាប់ផលិតវីដេអូ។",
      voice: "Sota",
      preset: "short_reel",
      clone_mode: "continuation",
      pause_ms: 350,
      ken_burns: true,
    },
    {
      id: "scene_02",
      media: "assets/clip2.mp4",
      text: "ជាមួយ VoxCPM2 និងសំឡេងគំរូពី Apsara ទាំងម្ភៃបីសំឡេង យើងអាចបម្លែងអក្សរខ្មែរទៅជាសំឡេងធម្មជាតិកម្រិតសែសិបប្រាំបីគីឡូហឺត លើកុំព្យូទ័រផ្ទាល់ ដោយមិនប្រើ API Key។",
      voice: "Sophon",
      preset: "storyteller",
      clone_mode: "continuation",
      pause_ms: 400,
      ken_burns: false,
    },
  ],
};
