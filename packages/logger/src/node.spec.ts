import {describe, expect, it} from 'vite-plus/test';
import {pseudonym} from './node';

describe('account pseudonyms', () => {
  it('separates users and key generations without exposing the account', () => {
    const key = 'x'.repeat(32);
    const id = pseudonym('test-account', key);
    expect(id).toMatch(/^usr_[a-f0-9]{64}$/);
    expect(pseudonym('test-account', key)).toBe(id);
    expect(pseudonym('test-account', 'y'.repeat(32))).not.toBe(id);
    expect(pseudonym('another-account', key)).not.toBe(id);
    expect(pseudonym('test-account', 'short')).toBeUndefined();
    expect(pseudonym('', key)).toBeUndefined();
  });
});
