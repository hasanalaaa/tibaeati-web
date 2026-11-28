import { useId } from 'react';

export interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  /** Fires when a drag or key press starts; pair with `onChangeEnd` to group one gesture. */
  onChangeStart?: () => void;
  onChangeEnd?: () => void;
  /** Text read out by assistive tech instead of the raw number. */
  valueText?: string;
  className?: string;
}

export function Slider({
  label,
  value,
  min,
  max,
  step,
  onChange,
  onChangeStart,
  onChangeEnd,
  valueText,
  className = '',
}: SliderProps) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={valueText}
        onChange={(event) => {
          onChange(Number(event.currentTarget.value));
        }}
        onPointerDown={onChangeStart}
        onKeyDown={onChangeStart}
        onPointerUp={onChangeEnd}
        onPointerCancel={onChangeEnd}
        onKeyUp={onChangeEnd}
        onBlur={onChangeEnd}
        className="focus-ring block h-11 w-full cursor-pointer accent-(--c-accent)"
      />
    </div>
  );
}
