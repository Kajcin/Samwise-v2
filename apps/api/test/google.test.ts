import { describe, expect, it } from 'vitest';
import {
  codeChallenge,
  createGoogleSignIn,
  GoogleSignInError,
  identityFromIdToken,
} from '../src/auth/google.js';

const NOW = new Date('2027-04-01T08:00:00Z');
const CLIENT_ID = 'client-123.apps.googleusercontent.com';

function idToken(claims: Record<string, unknown>) {
  const part = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${part({ alg: 'RS256' })}.${part(claims)}.signature`;
}

const validClaims = {
  iss: 'https://accounts.google.com',
  aud: CLIENT_ID,
  exp: NOW.getTime() / 1000 + 3600,
  sub: '1234567890',
  email: 'gardener@gmail.com',
  email_verified: true,
};

describe('identityFromIdToken', () => {
  it('reads sub, email and whether the email is verified', () => {
    expect(identityFromIdToken(idToken(validClaims), CLIENT_ID, NOW)).toEqual({
      sub: '1234567890',
      email: 'gardener@gmail.com',
      emailVerified: true,
    });
    expect(
      identityFromIdToken(idToken({ ...validClaims, email_verified: 'true' }), CLIENT_ID, NOW)
        .emailVerified,
    ).toBe(false);
  });

  it.each([
    ['another issuer', { iss: 'https://evil.example' }],
    ['another client', { aud: 'someone-else' }],
    ['an expired token', { exp: NOW.getTime() / 1000 - 1 }],
    ['no email', { email: undefined }],
  ])('rejects %s', (_label, override) => {
    expect(() =>
      identityFromIdToken(idToken({ ...validClaims, ...override }), CLIENT_ID, NOW),
    ).toThrow(GoogleSignInError);
  });

  it('rejects a malformed token', () => {
    expect(() => identityFromIdToken('not-a-jwt', CLIENT_ID, NOW)).toThrow(GoogleSignInError);
    expect(() => identityFromIdToken('a.!!!.c', CLIENT_ID, NOW)).toThrow(GoogleSignInError);
  });
});

describe('createGoogleSignIn', () => {
  const config = {
    clientId: CLIENT_ID,
    clientSecret: 'secret',
    redirectUri: 'http://localhost:5173/api/auth/google/callback',
    now: () => NOW,
  };

  it('builds an authorization URL with PKCE (S256) and basic scopes only', () => {
    const url = new URL(createGoogleSignIn(config).authorizationUrl('st', 'verifier'));
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: CLIENT_ID,
      redirect_uri: config.redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state: 'st',
      code_challenge: codeChallenge('verifier'),
      code_challenge_method: 'S256',
      prompt: 'select_account',
    });
  });

  it('computes the S256 challenge as in RFC 7636', () => {
    // The example from RFC 7636, appendix B.
    expect(codeChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
  });

  it('exchanges the code with the verifier and returns the identity', async () => {
    const requests: { url: string; body: URLSearchParams }[] = [];
    const google = createGoogleSignIn({
      ...config,
      fetch: async (url, init) => {
        requests.push({ url: String(url), body: init!.body as URLSearchParams });
        return Response.json({ id_token: idToken(validClaims), access_token: 'x' });
      },
    });

    const identity = await google.exchangeCode('the-code', 'the-verifier');
    expect(identity.sub).toBe('1234567890');
    expect(requests).toHaveLength(1);
    expect(requests[0]!.url).toBe('https://oauth2.googleapis.com/token');
    expect(Object.fromEntries(requests[0]!.body)).toEqual({
      code: 'the-code',
      code_verifier: 'the-verifier',
      client_id: CLIENT_ID,
      client_secret: 'secret',
      redirect_uri: config.redirectUri,
      grant_type: 'authorization_code',
    });
  });

  it('throws a GoogleSignInError when Google refuses the code', async () => {
    const google = createGoogleSignIn({
      ...config,
      fetch: async () => new Response('{"error":"invalid_grant"}', { status: 400 }),
    });
    await expect(google.exchangeCode('bad', 'v')).rejects.toThrow(GoogleSignInError);
  });
});
