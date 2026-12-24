/**
 * The ONLY way server code may call third-party HTTP APIs (providers, dictionary downloads, media).
 * SHARED contract (docs/OWNERSHIP.md): workers use it, they do not edit it.
 *
 * Guarantees: host allowlist, https only (unless explicitly allowed), no private/loopback/link-local
 * targets (SSRF) unless explicitly allowed, redirects re-validated hop by hop, timeout, response size cap,
 * content-type allowlist, and a User-Agent that identifies the app (with OUTBOUND_CONTACT when configured).
 * It never logs URLs with query strings, headers or bodies (they may carry API keys).
 */
import { lookup as dnsLookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { HttpError } from '../lib/errors.js';

export interface SafeFetchOptions {
  /** Exact hostnames, or "*.example.org" for any subdomain (not the apex). */
  allowedHosts: string[];
  method?: 'GET' | 'POST' | 'HEAD';
  headers?: Record<string, string>;
  body?: string | Uint8Array;
  timeoutMs?: number;
  /** Hard cap on the response body. Default 5 MiB. */
  maxBytes?: number;
  /** Lower-case media types, e.g. ["application/json", "audio/mpeg"]. Omit to accept any. */
  allowedContentTypes?: string[];
  /** Allow plain http (e.g. a local Ollama). Default false. */
  allowHttp?: boolean;
  /** Allow private/loopback addresses (e.g. a local Ollama on the same machine). Default false. */
  allowPrivateNetwork?: boolean;
  maxRedirects?: number;
  signal?: AbortSignal;
}

export interface SafeFetchResponse {
  status: number;
  headers: Headers;
  body: Buffer;
  /** Decoded body, convenience for JSON/text APIs. */
  text(): string;
  json<T = unknown>(): T;
}

export interface SafeFetchDeps {
  fetchImpl?: typeof fetch;
  /** Resolves a hostname to IPs. Injectable for tests. */
  resolve?: (hostname: string) => Promise<string[]>;
  userAgent: string;
}

export function buildUserAgent(appName: string, contact: string): string {
  const base = `${appName.replace(/[^\w.-]+/g, '')}/0.1`;
  return contact ? `${base} (+${contact})` : base;
}

const hostAllowed = (host: string, allowed: string[]) =>
  allowed.some((a) =>
    a.startsWith('*.') ? host.endsWith(a.slice(1)) && host.length > a.length - 1 : host === a,
  );

const PRIVATE = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
] as const)
  PRIVATE.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [
  ['::', 96], // unspecified, loopback and the old IPv4-compatible form
  ['64:ff9b::', 96], // NAT64: the last 32 bits are an IPv4 address
  ['64:ff9b:1::', 48],
  ['2002::', 16], // 6to4 contains an IPv4 address, too
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const)
  PRIVATE.addSubnet(net, bits, 'ipv6');

/** Every way to write an address counts; BlockList also checks IPv4 addresses mapped into IPv6 (::ffff:7f00:1). */
export function isPrivateAddress(ip: string): boolean {
  const family = isIP(ip);
  return family === 0 || PRIVATE.check(ip, family === 4 ? 'ipv4' : 'ipv6');
}

async function readCapped(res: Response, maxBytes: number): Promise<Buffer> {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel();
    throw new HttpError(502, 'Bad Gateway', 'The remote response is too large.');
  }
  if (!res.body) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new HttpError(502, 'Bad Gateway', 'The remote response is too large.');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

export function createSafeFetch(deps: SafeFetchDeps) {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const resolve =
    deps.resolve ??
    (async (hostname: string) => (await dnsLookup(hostname, { all: true })).map((r) => r.address));

  return async function safeFetch(
    rawUrl: string,
    opts: SafeFetchOptions,
  ): Promise<SafeFetchResponse> {
    const timeoutMs = opts.timeoutMs ?? 10_000;
    const maxBytes = opts.maxBytes ?? 5 * 1024 * 1024;
    const maxRedirects = opts.maxRedirects ?? 3;
    const deadline = AbortSignal.timeout(timeoutMs);
    const signal = opts.signal ? AbortSignal.any([opts.signal, deadline]) : deadline;

    let url = new URL(rawUrl);
    for (let hop = 0; ; hop++) {
      if (url.protocol !== 'https:' && !(opts.allowHttp && url.protocol === 'http:')) {
        throw new HttpError(400, 'Bad Request', 'Only https URLs are allowed.');
      }
      if (url.username || url.password)
        throw new HttpError(400, 'Bad Request', 'Credentials in URLs are not allowed.');
      const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
      if (!hostAllowed(host, opts.allowedHosts)) {
        throw new HttpError(400, 'Bad Request', 'That host is not allowed.');
      }
      if (!opts.allowPrivateNetwork) {
        const addrs = isIP(host) ? [host] : await resolve(host);
        if (addrs.length === 0 || addrs.some(isPrivateAddress)) {
          throw new HttpError(400, 'Bad Request', 'That address is not allowed.');
        }
      }

      let res: Response;
      try {
        res = await fetchImpl(url, {
          method: opts.method ?? 'GET',
          headers: { 'User-Agent': deps.userAgent, ...opts.headers },
          body: opts.body,
          redirect: 'manual',
          signal,
        });
      } catch {
        if (signal.aborted)
          throw new HttpError(504, 'Gateway Timeout', 'The remote service did not answer in time.');
        throw new HttpError(502, 'Bad Gateway', 'The remote service could not be reached.');
      }

      if (res.status >= 300 && res.status < 400 && res.headers.has('location')) {
        await res.body?.cancel();
        if (hop >= maxRedirects) throw new HttpError(502, 'Bad Gateway', 'Too many redirects.');
        url = new URL(res.headers.get('location')!, url);
        continue;
      }

      if (opts.allowedContentTypes) {
        const type = (res.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
        if (!opts.allowedContentTypes.includes(type)) {
          await res.body?.cancel();
          throw new HttpError(
            502,
            'Bad Gateway',
            'The remote service returned an unexpected content type.',
          );
        }
      }
      const body = await readCapped(res, maxBytes);
      return {
        status: res.status,
        headers: res.headers,
        body,
        text: () => body.toString('utf8'),
        json: <T>() => JSON.parse(body.toString('utf8')) as T,
      };
    }
  };
}

export type SafeFetch = ReturnType<typeof createSafeFetch>;
