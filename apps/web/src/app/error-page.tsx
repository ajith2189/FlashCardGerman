import { useEffect } from 'react';
import { Link, useRouteError } from 'react-router';
import { Button } from '@/components/ui/button';
import { Card, PageHeader } from '@/components/ui/card';

export function NotFoundPage() {
  return (
    <div>
      <PageHeader title="Page not found" />
      <Card>
        <p>
          There is nothing at this address.{' '}
          <Link to="/" className="inline-flex min-h-11 items-center underline">
            Go to the home page
          </Link>
        </p>
      </Card>
    </div>
  );
}

/** A part of the app could not be downloaded: no connection, or a newer version is on the server. */
export const isLoadError = (err: unknown) =>
  err instanceof Error &&
  /dynamically imported module|importing a module script|unable to preload/i.test(err.message);

/** Shown instead of a page that failed. Answers that wait for sending are stored on the device and stay there. */
export function ErrorPage() {
  const error = useRouteError();
  const load = isLoadError(error);
  useEffect(() => console.error(error), [error]);
  return (
    <div className="mx-auto max-w-xl p-4" role="alert">
      <PageHeader title={load ? 'This page could not be loaded' : 'Something went wrong'} />
      <Card className="space-y-4">
        <p>
          {load
            ? 'Check your connection, then reload. The app may also have been updated in the meantime.'
            : 'This page has stopped working. Your cards and answers are safe. Reloading usually helps.'}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={() => window.location.reload()}>Reload</Button>
          <a href="/" className="inline-flex min-h-11 items-center px-2 underline">
            Go to the home page
          </a>
        </div>
      </Card>
    </div>
  );
}
