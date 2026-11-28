import { createHash, randomBytes } from 'node:crypto';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);

/** Who signed in, from Google's ID token. */
export interface GoogleIdentity {
  sub: string;
  email: string;
  emailVerified: boolean;
}

/** The sign-in flow's Google side; tests replace it with a fake. */
export interface GoogleSignIn {
  /** Where to send the browser to sign in. */
  authorizationUrl(state: string, codeVerifier: string): string;
  /** Exchanges the code from the callback for the signed-in identity. */
  exchangeCode(code: string, codeVerifier: string): Promise<GoogleIdentity>;
}

export class GoogleSignInError extends Error {
  override name = 'GoogleSignInError';
}

/** A random value for `state` or the PKCE code verifier. */
export function randomToken(): string {
  return randomBytes(32).toString('base64url');
}

export function codeChallenge(codeVerifier: string): string {
  return createHash('sha256').update(codeVerifier).digest('base64url');
}

export interface GoogleSignInConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  fetch?: typeof fetch;
  now?: () => Date;
}

/** Google sign-in with the authorization code flow and PKCE. Asks for basic profile only. */
export function createGoogleSignIn(config: GoogleSignInConfig): GoogleSignIn {
  const doFetch = config.fetch ?? fetch;
  const now = config.now ?? (() => new Date());

  return {
    authorizationUrl(state, codeVerifier) {
      const params = new URLSearchParams({
        client_id: config.clientId,
        redirect_uri: config.redirectUri,
        response_type: 'code',
        scope: 'openid email profile',
        state,
        code_challenge: codeChallenge(codeVerifier),
        code_challenge_method: 'S256',
        prompt: 'select_account',
      });
      return `${AUTH_URL}?${params}`;
    },

    async exchangeCode(code, codeVerifier) {
      const res = await doFetch(TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          code_verifier: codeVerifier,
          client_id: config.clientId,
          client_secret: config.clientSecret,
          redirect_uri: config.redirectUri,
          grant_type: 'authorization_code',
        }),
      });
      if (!res.ok) {
        throw new GoogleSignInError(`token exchange failed: ${res.status} ${await res.text()}`);
      }
      const body = (await res.json()) as { id_token?: string };
      if (!body.id_token) throw new GoogleSignInError('no id_token in the token response');
      return identityFromIdToken(body.id_token, config.clientId, now());
    },
  };
}

/**
 * Reads and checks the ID token's claims. Its signature isn't checked: the token came
 * straight from Google's token endpoint over TLS, which OpenID Connect Core 3.1.3.7
 * accepts in place of signature validation.
 */
export function identityFromIdToken(idToken: string, clientId: string, now: Date): GoogleIdentity {
  const payload = idToken.split('.')[1];
  if (!payload) throw new GoogleSignInError('malformed id_token');
  let claims: Record<string, unknown>;
  try {
    claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    throw new GoogleSignInError('malformed id_token');
  }
  if (!ISSUERS.has(String(claims.iss))) throw new GoogleSignInError('unexpected issuer');
  if (claims.aud !== clientId) throw new GoogleSignInError('id_token is for another client');
  if (typeof claims.exp !== 'number' || claims.exp * 1000 <= now.getTime()) {
    throw new GoogleSignInError('id_token expired');
  }
  if (typeof claims.sub !== 'string' || typeof claims.email !== 'string') {
    throw new GoogleSignInError('id_token lacks sub or email');
  }
  return { sub: claims.sub, email: claims.email, emailVerified: claims.email_verified === true };
}
