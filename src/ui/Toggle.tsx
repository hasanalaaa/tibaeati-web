import type { InputHTMLAttributes } from 'react';

export interface ToggleProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'onChange' | 'checked'
> {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}

/** A labelled switch. The whole row is the hit target. */
export function Toggle({ label, checked, onChange, className = '', ...rest }: ToggleProps) {
  return (
    <label
      className={`flex min-h-11 cursor-pointer items-center justify-between gap-3 ${className}`}
    >
      <span className="min-w-0 flex-1 font-medium">{label}</span>
      <input
        {...rest}
        type="checkbox"
        role="switch"
        checked={checked}
        onChange={(event) => {
          onChange(event.currentTarget.checked);
        }}
        className="focus-ring relative h-7 w-12 shrink-0 cursor-pointer appearance-none rounded-full border border-fg-subtle/40 bg-input transition-colors before:absolute before:shadow-sm before:start-0.5 before:top-0.5 before:size-5.5 before:rounded-full before:bg-fg-muted before:transition-[inset-inline-start] checked:border-accent checked:bg-accent checked:before:start-[calc(100%-1.5rem)] checked:before:bg-on-accent"
      />
    </label>
  );
}
