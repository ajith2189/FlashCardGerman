import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMemoryRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import { ErrorPage } from './error-page';

beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const open = (error: Error) =>
  render(
    <RouterProvider
      router={createMemoryRouter([
        {
          errorElement: <ErrorPage />,
          children: [{ index: true, lazy: () => Promise.reject(error) }],
        },
      ])}
    />,
  );

describe('error page', () => {
  it.each([
    'Failed to fetch dynamically imported module: https://x/a.js', // Chromium
    'Importing a module script failed.', // Safari
  ])('explains a page that could not be downloaded (%s)', async (message) => {
    open(new TypeError(message));
    expect(await screen.findByRole('heading')).toHaveTextContent('This page could not be loaded');
    expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
  });

  it('shows no technical text for any other error', async () => {
    open(new Error("Cannot read properties of undefined (reading 'x')"));
    expect(await screen.findByRole('heading')).toHaveTextContent('Something went wrong');
    expect(document.body).not.toHaveTextContent('undefined');
  });
});
