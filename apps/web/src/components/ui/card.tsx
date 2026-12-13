import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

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
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={cn('rounded-xl px-4 py-3 text-sm', tones[tone], className)}
      {...rest}
    />
  );
}

export function PageHeader({ title, description }: { title: string; description?: string }) {
  return (
    <header className="mb-6 space-y-1">
      <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h1>
      {description && <p className="text-muted">{description}</p>}
    </header>
  );
}
