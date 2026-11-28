import { describe, expect, it } from 'vitest';
import { healthResponse } from './health.js';

describe('healthResponse', () => {
  it('accepts a healthy response', () => {
    expect(healthResponse.parse({ status: 'ok', database: 'ok' })).toEqual({
      status: 'ok',
      database: 'ok',
    });
  });

  it('rejects an unknown database state', () => {
    expect(() => healthResponse.parse({ status: 'ok', database: 'maybe' })).toThrow();
  });
});
