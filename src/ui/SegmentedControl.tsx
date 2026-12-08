import { useId } from 'react';

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  /** Secondary line under the label. */
  hint?: string;
}

export interface SegmentedControlProps<T extends string> {
  /** Accessible name of the group. */
  label: string;
  options: readonly SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}

/** A radio group drawn as joined buttons. Native radios give arrow-key navigation for free. */
export function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onChange,
  className = '',
}: SegmentedControlProps<T>) {
  const name = useId();
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={`flex gap-1 rounded-[14px] border border-border bg-input p-1 ${className}`}
    >
      {options.map((option) => (
        <label
          key={option.value}
          className="relative flex min-h-11 min-w-0 flex-1 cursor-pointer flex-col items-center justify-center rounded-[10px] px-2 py-1 text-center text-sm font-semibold text-fg-muted transition-[background-color,color,box-shadow] duration-150 hover:text-fg has-checked:bg-surface-strong has-checked:text-accent has-checked:shadow-md has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-(--c-focus)"
        >
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={option.value === value}
            onChange={() => {
              onChange(option.value);
            }}
            className="absolute inset-0 size-full cursor-pointer opacity-0"
          />
          <span className="pointer-events-none">{option.label}</span>
          {option.hint ? (
            <span className="pointer-events-none text-xs font-normal opacity-80">
              {option.hint}
            </span>
          ) : null}
        </label>
      ))}
    </div>
  );
}
