/**
 * A compact "− 3 +" control for a small whole number (rounds, how many of a
 * creature) — clicking is faster than typing for values that change by one.
 * `NumberInput` stays the choice for free-typed figures; this only covers
 * the stepping case. Both buttons disable at the limits instead of silently
 * clamping.
 */
export function NumberStepper({
  value,
  onChange,
  min = 1,
  max = 99,
  step = 1,
  label,
}: {
  value: number;
  onChange: (value: number) => void;
  min?: number;
  max?: number;
  /** How much one click adds or removes. */
  step?: number;
  /** Names the value for assistive tech ("Decrease {label}"). */
  label: string;
}) {
  const buttonCls =
    "flex h-7 w-7 items-center justify-center text-slate-300 hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-600 disabled:cursor-not-allowed disabled:text-slate-600 disabled:hover:bg-transparent";
  return (
    <div className="inline-flex items-center rounded-lg border border-slate-700">
      <button type="button" aria-label={`Decrease ${label}`} className={`${buttonCls} rounded-l-lg`} disabled={value <= min} onClick={() => onChange(Math.max(min, value - step))}>
        −
      </button>
      <span className="min-w-7 px-1 text-center text-sm tabular-nums text-slate-100">{value}</span>
      <button type="button" aria-label={`Increase ${label}`} className={`${buttonCls} rounded-r-lg`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + step))}>
        +
      </button>
    </div>
  );
}
