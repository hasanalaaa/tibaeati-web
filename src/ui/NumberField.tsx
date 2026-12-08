import { useId, useState } from 'react';

export interface NumberFieldProps {
  label: string;
  value: number;
  onChange: (value: number) => void;
  step?: number;
  min?: number;
  max?: number;
  /** Shown after the input, e.g. "mm". */
  unit?: string;
  /** Digits shown when the field is not being edited. */
  fractionDigits?: number;
  className?: string;
}

const show = (value: number, digits: number): string => String(Number(value.toFixed(digits)));

/**
 * Decimal input that keeps what the user is typing while focused and shows the (possibly
 * clamped) stored value again on blur. Only finite numbers are reported.
 */
export function NumberField({
  label,
  value,
  onChange,
  step = 0.5,
  min,
  max,
  unit,
  fractionDigits = 2,
  className = '',
}: NumberFieldProps) {
  const id = useId();
  const [draft, setDraft] = useState<string | undefined>();
  return (
    <div className={`flex min-h-11 items-center gap-3 ${className}`}>
      <label htmlFor={id} className="min-w-0 flex-1 font-medium">
        {label}
      </label>
      <input
        id={id}
        type="number"
        inputMode="decimal"
        step={step}
        min={min}
        max={max}
        value={draft ?? show(value, fractionDigits)}
        onChange={(event) => {
          const text = event.currentTarget.value;
          setDraft(text);
          const parsed = Number(text);
          if (text.trim() !== '' && Number.isFinite(parsed)) onChange(parsed);
        }}
        onBlur={() => {
          setDraft(undefined);
        }}
        className="focus-ring min-h-11 w-24 rounded-md border border-border bg-input px-2 text-center font-mono font-semibold tabular-nums text-fg transition-colors hover:border-fg-subtle/50 focus:border-accent"
      />
      {unit ? <span className="w-8 text-sm text-fg-muted">{unit}</span> : null}
    </div>
  );
}
