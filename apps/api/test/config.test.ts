import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

const base = {
  DATABASE_URL: 'postgres://u:p@127.0.0.1:55432/samwise',
  SESSION_SECRET: 'x'.repeat(32),
};

describe('loadConfig', () => {
  it('fills in the defaults', () => {
    const config = loadConfig(base);
    expect(config).toMatchObject({
      NODE_ENV: 'development',
      APP_ORIGIN: 'http://localhost:5173',
      GOOGLE_REDIRECT_URI: 'http://localhost:5173/api/auth/google/callback',
      PASSWORD_LOGIN: true,
      SIGNUP_ALLOWED_EMAILS: [],
    });
  });

  const production = { ...base, NODE_ENV: 'production', SIGNUP_ALLOWED_EMAILS: 'a@example.com' };

  it('turns password login off by default outside development', () => {
    expect(loadConfig(production).PASSWORD_LOGIN).toBe(false);
  });

  it('refuses password login in production', () => {
    expect(() => loadConfig({ ...production, PASSWORD_LOGIN: 'true' })).toThrow(
      /PASSWORD_LOGIN: password login is for local development only/,
    );
  });

  it('wants the sign-up list in production, where the server is open to the internet', () => {
    expect(() => loadConfig({ ...production, SIGNUP_ALLOWED_EMAILS: '' })).toThrow(
      /SIGNUP_ALLOWED_EMAILS: list who may create an account/,
    );
    expect(loadConfig(production).SIGNUP_ALLOWED_EMAILS).toEqual(['a@example.com']);
  });

  it('wants both Google settings or neither', () => {
    expect(() => loadConfig({ ...base, GOOGLE_CLIENT_ID: 'id' })).toThrow(/GOOGLE_CLIENT_SECRET/);
    expect(loadConfig({ ...base, GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '' })).toMatchObject({
      GOOGLE_CLIENT_ID: undefined,
      GOOGLE_CLIENT_SECRET: undefined,
    });
  });

  it('wants a long session secret and lists every problem', () => {
    expect(() => loadConfig({ SESSION_SECRET: 'short' })).toThrow(
      /DATABASE_URL[\s\S]*SESSION_SECRET: must be at least 32 characters/,
    );
  });

  it('reads the signup allowlist case-insensitively', () => {
    expect(
      loadConfig({ ...base, SIGNUP_ALLOWED_EMAILS: ' Me@Gmail.com, ,friend@x.cz ' })
        .SIGNUP_ALLOWED_EMAILS,
    ).toEqual(['me@gmail.com', 'friend@x.cz']);
  });

  it('normalizes APP_ORIGIN to an origin', () => {
    expect(loadConfig({ ...base, APP_ORIGIN: 'https://samwise.example/' }).APP_ORIGIN).toBe(
      'https://samwise.example',
    );
  });
});
