import type { SafeFetch } from '../../../security/safe-fetch.js';

export interface SdkFetchOptions {
  allowedHosts: string[];
  timeoutMs: number;
  allowHttp?: boolean;
  allowPrivateNetwork?: boolean;
}

/**
 * Adapts `safeFetch` to the `fetch` signature the provider SDKs accept, so every provider request gets the host
 * allowlist, SSRF guard, redirect checks, size and time caps (OWNERSHIP rule 5). Responses are buffered, which is
 * fine because we never stream.
 */
export function createSdkFetch(safeFetch: SafeFetch, o: SdkFetchOptions) {
  return async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = input instanceof Request ? input.url : input.toString();
    const method = (
      init?.method ?? (input instanceof Request ? input.method : 'GET')
    ).toUpperCase();
    if (method !== 'GET' && method !== 'POST' && method !== 'HEAD')
      throw new TypeError(`Unsupported method ${method}`);
    const headers: Record<string, string> = {};
    new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined)).forEach(
      (v, k) => {
        // safeFetch sets the identifying User-Agent itself; do not send the SDK's as well.
        if (k !== 'user-agent') headers[k] = v;
      },
    );
    let body: string | Uint8Array | undefined;
    const b = init?.body;
    if (typeof b === 'string' || b instanceof Uint8Array) body = b;
    else if (b === undefined || b === null) body = undefined;
    else throw new TypeError('Unsupported request body type');
    const res = await safeFetch(url, {
      allowedHosts: o.allowedHosts,
      method,
      headers,
      body,
      timeoutMs: o.timeoutMs,
      maxBytes: 4 * 1024 * 1024,
      allowedContentTypes: ['application/json'],
      allowHttp: o.allowHttp,
      allowPrivateNetwork: o.allowPrivateNetwork,
      signal: init?.signal ?? undefined,
    });
    const out = new Headers(res.headers);
    out.delete('content-encoding');
    out.delete('content-length');
    return new Response(
      res.status === 204 || res.status === 304 ? null : new Uint8Array(res.body),
      {
        status: res.status,
        headers: out,
      },
    );
  };
}
