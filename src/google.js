// "Sign in with Google" using OpenID Connect: the authorization code flow
// with PKCE, a one-time state tied to the browser by a cookie, and a nonce.
import { createHash, randomBytes } from 'node:crypto';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
const PENDING_MS = 10 * 60000;
const MAX_PENDING = 1000;

/** code is shown to the user as a fixed message; detail only goes to the terminal. */
export class GoogleError extends Error {
  constructor(code, detail) {
    super(detail ?? code);
    this.code = code;
  }
}

const random = () => randomBytes(32).toString('base64url');

function claimsOf(idToken) {
  try {
    return JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

export function createGoogle({ clientId, clientSecret, redirectUri, fetch = globalThis.fetch, now = Date.now }) {
  const pending = new Map();

  return {
    redirectUri,

    /** Returns the Google page to send the browser to, and the state to keep in a cookie. */
    start(context) {
      for (const [k, v] of pending) if (v.expires <= now()) pending.delete(k);
      if (pending.size >= MAX_PENDING) throw new GoogleError('busy');
      const state = random();
      const nonce = random();
      const verifier = random();
      pending.set(state, { ...context, nonce, verifier, expires: now() + PENDING_MS });
      const url = new URL(AUTH_URL);
      url.search = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'openid email profile',
        state,
        nonce,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
        prompt: 'select_account',
      });
      return { url: url.href, state };
    },

    /** Checks Google's answer and returns who signed in. */
    async finish({ state, code, error }, cookieState) {
      const entry = typeof state === 'string' ? pending.get(state) : undefined;
      if (entry) pending.delete(state); // each state works once
      // The cookie proves this browser started the sign-in, so nobody can
      // slip their own Google account into someone else's browser.
      if (!entry || entry.expires <= now() || cookieState !== state) throw new GoogleError('expired');
      if (error) throw new GoogleError(error === 'access_denied' ? 'cancelled' : 'failed', `Google returned "${error}".`);
      if (typeof code !== 'string' || !code) throw new GoogleError('failed', 'Google sent no code.');

      let res;
      let body;
      try {
        res = await fetch(TOKEN_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri,
            grant_type: 'authorization_code', code_verifier: entry.verifier,
          }),
          signal: AbortSignal.timeout(15000),
        });
        body = await res.json();
      } catch {
        throw new GoogleError('unreachable', 'Could not reach Google to finish signing in.');
      }
      if (!res.ok || typeof body?.id_token !== 'string') {
        throw new GoogleError('failed', `Google refused the sign-in: ${body?.error ?? res.status} ${body?.error_description ?? ''}`.trim());
      }

      // The token came straight from Google over HTTPS, so its signature does
      // not need checking (OpenID Connect Core 3.1.3.7), but its contents do.
      const claims = claimsOf(body.id_token);
      const audience = [claims?.aud].flat();
      const problem =
        !claims ? 'unreadable token'
        : !ISSUERS.includes(claims.iss) ? 'wrong issuer'
        : !audience.includes(clientId) ? 'token is for another app'
        : !(claims.exp * 1000 > now()) ? 'token has expired'
        : claims.nonce !== entry.nonce ? 'nonce does not match'
        : typeof claims.sub !== 'string' || !claims.sub ? 'no user id'
        : null;
      if (problem) throw new GoogleError('failed', `Google's sign-in token was rejected: ${problem}.`);

      return {
        context: { mode: entry.mode, userId: entry.userId },
        profile: { sub: claims.sub, email: claims.email_verified && typeof claims.email === 'string' ? claims.email : null },
      };
    },
  };
}
