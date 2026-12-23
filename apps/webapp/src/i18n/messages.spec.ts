import {describe, expect, it} from 'vite-plus/test';
import deMessages from './messages/de-DE.json';
import enMessages from './messages/en-US.json';

function flattenKeys(value: unknown, prefix = ''): string[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [prefix];
  return Object.entries(value).flatMap(([key, nested]) => flattenKeys(nested, prefix ? `${prefix}.${key}` : key));
}

describe('message catalogs', () => {
  it('maintains the same translation keys for every supported locale', () => {
    const german = flattenKeys(deMessages).sort();
    const english = flattenKeys(enMessages).sort();
    expect(german).toEqual(english);
  });
});
