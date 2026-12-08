import type { HTMLAttributes } from 'react';

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  /** Adds hover/press feedback for cards that sit inside a link or button. */
  interactive?: boolean;
}

export function Card({ interactive = false, className = '', ...rest }: CardProps) {
  const feedback = interactive
    ? 'transition-[transform,box-shadow,border-color] duration-200 hover:-translate-y-0.5 hover:border-accent/30 hover:shadow-md active:translate-y-0 active:scale-[0.99]'
    : '';
  return (
    <div
      className={`rounded-lg border border-border bg-surface p-4 shadow-sm ${feedback} ${className}`}
      {...rest}
    />
  );
}
