// Request guards for the AX Looking Glass server.
//
// The server has no user accounts, and agents can open shells once the preflight gate is armed
// (and any caller can arm it). Loopback binding alone does not protect it: a web page open in the
// operator's browser can POST text/plain to http://127.0.0.1:PORT/api/ax/dispatch or open a
// WebSocket to the radio, and a DNS-rebinding page can do the same under its own Host name.
// These guards close both paths and refuse an exposed bind without a shared token.
import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { NextFunction, Request, Response } from 'express';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export function isLoopbackBind(host: string): boolean {
  return LOOPBACK_HOSTS.has(host.toLowerCase()) || host === '::1';
}

/** Hostname part of a Host header or Origin URL, without port, lowercased; '' when unparseable. */
function hostnameOf(hostHeader: string): string {
  const h = hostHeader.trim().toLowerCase();
  if (h.startsWith('[')) return h.slice(0, h.indexOf(']') + 1);
  return h.split(':')[0];
}

export interface GuardOptions {
  readonly bindHost: string;
  readonly port: number;
  readonly radioPort: number;
  /** Shared secret. Required when the server is bound beyond loopback. */
  readonly token?: string;
  /** Extra Host names the operator trusts (AX_ALLOWED_HOSTS, comma separated). */
  readonly extraHosts?: readonly string[];
}

export function createGuard(opts: GuardOptions) {
  const loopback = isLoopbackBind(opts.bindHost);
  const token = opts.token && opts.token.length > 0 ? opts.token : undefined;
  const allowedHosts = new Set<string>([...LOOPBACK_HOSTS, ...(opts.extraHosts ?? []).map((h) => h.toLowerCase())]);
  if (!loopback && opts.bindHost !== '0.0.0.0' && opts.bindHost !== '::') allowedHosts.add(opts.bindHost.toLowerCase());

  const tokenOk = (supplied: string | undefined): boolean => {
    if (!token) return loopback; // no token: only acceptable on loopback
    if (!supplied) return false;
    const a = crypto.createHash('sha256').update(supplied).digest();
    const b = crypto.createHash('sha256').update(token).digest();
    return crypto.timingSafeEqual(a, b);
  };

  const hostOk = (hostHeader: string | undefined): boolean => {
    // On an exposed bind the token is the protection; on loopback the Host must be a loopback name.
    if (!loopback && token) return true;
    return !!hostHeader && allowedHosts.has(hostnameOf(hostHeader));
  };

  const originOk = (origin: string | undefined): boolean => {
    if (!origin) return true; // non-browser clients (agents, curl) send no Origin
    try {
      const u = new URL(origin);
      if (allowedHosts.has(hostnameOf(u.host))) return true;
      return !loopback && !!token; // exposed + token: cross-origin is still useless without the token
    } catch {
      return false;
    }
  };

  const bearer = (authorization: string | undefined): string | undefined => {
    const m = /^Bearer\s+(.+)$/i.exec(authorization ?? '');
    return m?.[1];
  };

  const http = (req: Request, res: Response, next: NextFunction): void => {
    if (!hostOk(req.headers.host)) { res.status(403).json({ error: 'Forbidden host' }); return; }
    // Browsers always attach Origin to cross-site POSTs; refuse any state-changing request from a foreign page.
    if (!originOk(req.headers.origin)) { res.status(403).json({ error: 'Forbidden origin' }); return; }
    // Everything dynamic (API, MCP) needs the token when exposed. Static console assets stay readable.
    const dynamic = req.path.startsWith('/api/') || req.path === '/mcp';
    if (dynamic && !loopback && !tokenOk(bearer(req.headers.authorization) ?? (typeof req.query.token === 'string' ? req.query.token : undefined))) {
      res.status(401).json({ error: 'Missing or invalid token' });
      return;
    }
    next();
  };

  /** For WebSocket upgrades on the radio port: returns an HTTP status to refuse with, or 0 to accept. */
  const radio = (req: IncomingMessage): number => {
    if (!hostOk(req.headers.host)) return 403;
    if (!originOk(req.headers.origin)) return 403;
    if (!loopback) {
      const url = new URL(req.url ?? '/', 'http://x');
      if (!tokenOk(bearer(req.headers.authorization) ?? url.searchParams.get('token') ?? undefined)) return 401;
    }
    return 0;
  };

  /** Exposed binds must carry a token; refuse to start otherwise. */
  const assertSafeStart = (): void => {
    if (!loopback && !token) {
      throw new Error(
        `Refusing to bind ${opts.bindHost}: the server has no authentication and can open shells. ` +
          'Set AX_AUTH_TOKEN to a long random value (clients send it as "Authorization: Bearer <token>" or ?token=), or bind to 127.0.0.1.'
      );
    }
    if (token && token.length < 16) throw new Error('AX_AUTH_TOKEN must be at least 16 characters.');
  };

  return { http, radio, assertSafeStart, loopback };
}
