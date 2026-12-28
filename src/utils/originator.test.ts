import { describe, expect, test } from 'bun:test';
import { isPageOriginator } from './originator';

const ADMIN = 'abcdefghijklmnopqrstuvwxyz234567';

describe('isPageOriginator', () => {
  test('accepts an external page naming its own host', () => {
    expect(isPageOriginator('example.com', 'https://example.com', ADMIN)).toBe(true);
    expect(isPageOriginator('example.com:8443', 'https://example.com:8443', ADMIN)).toBe(true);
  });

  test('rejects an originator that does not match the page host', () => {
    expect(isPageOriginator('other.example', 'https://example.com', ADMIN)).toBe(false);
  });

  test('rejects an external page using the admin hostname, including with a port', () => {
    expect(isPageOriginator(ADMIN, `https://${ADMIN}`, ADMIN)).toBe(false);
    expect(isPageOriginator(`${ADMIN}:8443`, `https://${ADMIN}:8443`, ADMIN)).toBe(false);
  });
});
