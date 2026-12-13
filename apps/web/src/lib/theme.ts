import { useEffect } from 'react';
import type { UserSettings } from '@gvs/shared';

const KEY = 'gvs-theme';

export function applyTheme(theme: UserSettings['theme']) {
  localStorage.setItem(KEY, theme);
  const dark =
    theme === 'dark' ||
    (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.classList.toggle('dark', dark);
}

/** Keeps the document theme in sync with the setting and with the OS when set to "system". */
export function useTheme(theme: UserSettings['theme'] | undefined) {
  useEffect(() => {
    if (!theme) return;
    applyTheme(theme);
    if (theme !== 'system') return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyTheme('system');
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, [theme]);
}
