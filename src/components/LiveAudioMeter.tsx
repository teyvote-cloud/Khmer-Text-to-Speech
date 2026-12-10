interface LiveAudioMeterProps {
  level: number;
  active: boolean;
}

const BAR_WEIGHTS = [0.35, 0.6, 0.85, 1, 0.9, 0.75, 0.95, 0.7, 0.5, 0.3];

export function LiveAudioMeter({ level, active }: LiveAudioMeterProps) {
  return (
    <div
      className="flex h-6 items-center gap-1 px-1"
      aria-hidden="true"
      title={active ? "កម្រិតសំឡេងមីក្រូហ្វូន" : "មីក្រូហ្វូនមិនទាន់បើក"}
    >
      {BAR_WEIGHTS.map((weight, idx) => {
        const clamped = active
          ? Math.max(0.16, Math.min(1, level * weight * 1.35))
          : 0.16;
        const heightPx = Math.round(clamped * 22);
        return (
          <span
            key={idx}
            className={`w-1 rounded-full transition-[height,background-color] duration-75 ${
              active ? "bg-blue-600" : "bg-slate-300"
            }`}
            style={{ height: `${heightPx}px` }}
          />
        );
      })}
    </div>
  );
}
