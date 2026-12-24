import { useEffect, useRef } from 'react';
import type { HTMLAttributes } from 'react';
import { announce } from '@/lib/announce';
import { cn } from '@/lib/cn';
import { usePageTitle } from '@/lib/page-title';

export function Card({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn('rounded-card bg-surface p-5 shadow-card sm:p-6', className)} {...rest} />
  );
}

export function Alert({
  tone = 'info',
  className,
  ...rest
}: HTMLAttributes<HTMLDivElement> & { tone?: 'info' | 'danger' | 'warning' | 'success' }) {
  const tones = {
    info: 'bg-surface-muted text-text',
    danger: 'bg-danger-soft text-danger',
    warning: 'bg-warning-soft text-text',
    success: 'bg-accent-soft text-text',
  };
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (tone === 'success') {
      // innerText keeps the lines apart, so that two sentences are not read as one word.
      announce(box.current?.innerText ?? box.current?.textContent ?? '');
    }
  }, [tone]);
  return (
    <div
      ref={box}
      // Read out by the permanent region instead, see lib/announce.
      aria-live={tone === 'success' ? 'off' : undefined}
      role={tone === 'danger' ? 'alert' : 'status'}
      className={cn('rounded-xl px-4 py-3 text-sm', tones[tone], className)}
      {...rest}
    />
  );
}

export function PageHeader({ title, description }: { title: string; description?: string }) {
  usePageTitle(title);
  return (
    <header className="mb-6 space-y-1">
      <h1 className="text-2xl font-semibold tracking-tight wrap-anywhere hyphens-auto sm:text-3xl">
        {title}
      </h1>
      {description && <p className="text-muted">{description}</p>}
    </header>
  );
}
