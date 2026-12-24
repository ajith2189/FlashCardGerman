import { useEffect, useRef } from 'react';

/**
 * After a refused form: moves the focus to the first wrong field, or to the message when no field is to blame. In a
 * long form both can be far away from the button that was pressed.
 */
export function useFocusError<T extends HTMLElement>(errors: unknown, message?: unknown) {
  const form = useRef<T>(null);
  useEffect(() => {
    const field = form.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    if (field) return field.focus();
    if (message)
      form.current?.querySelector('[role="alert"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [errors, message]);
  return form;
}
