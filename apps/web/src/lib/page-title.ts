import { useEffect } from 'react';
import { APP_NAME } from './config';

/** The title of the browser tab, which screen readers read when a page opens. */
export function usePageTitle(title: string | undefined) {
  useEffect(() => {
    if (title) document.title = `${title} · ${APP_NAME}`;
  }, [title]);
}
