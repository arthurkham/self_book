import { describe, expect, it } from 'vitest';

import { isOriginAllowed } from './origin.guard';

const APP = 'https://salon.example';

describe('isOriginAllowed', () => {
  it.each(['GET', 'HEAD', 'OPTIONS', 'get'])('allows safe method %s from anywhere', (method) => {
    expect(isOriginAllowed(method, 'https://evil.example', APP)).toBe(true);
    expect(isOriginAllowed(method, undefined, APP)).toBe(true);
  });

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('requires our exact origin for %s', (method) => {
    expect(isOriginAllowed(method, APP, APP)).toBe(true);
    expect(isOriginAllowed(method, undefined, APP)).toBe(false);
    expect(isOriginAllowed(method, 'https://evil.example', APP)).toBe(false);
    expect(isOriginAllowed(method, 'https://salon.example.evil.example', APP)).toBe(false);
    expect(isOriginAllowed(method, 'http://salon.example', APP)).toBe(false);
  });
});
