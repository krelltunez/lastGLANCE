import { describe, expect, it } from 'vitest';
import { LastSent } from './lastSent';

describe('LastSent', () => {
  it('lets the first picture through and holds back the same one after it', () => {
    const sent = new LastSent();
    expect(sent.isNew('a', 'one')).toBe(true);
    expect(sent.isNew('a', 'one')).toBe(false);
    expect(sent.isNew('a', 'two')).toBe(true);
    expect(sent.isNew('a', 'one')).toBe(true);
  });

  it('keeps each key apart', () => {
    const sent = new LastSent();
    expect(sent.isNew('a', 'one')).toBe(true);
    expect(sent.isNew('b', 'one')).toBe(true);
    expect(sent.isNew('b', 'one')).toBe(false);
  });

  it('sends again once a key is forgotten, or all are', () => {
    const sent = new LastSent();
    sent.isNew('a', 'one');
    sent.isNew('b', 'one');
    sent.forget('a');
    expect(sent.isNew('a', 'one')).toBe(true);
    expect(sent.isNew('b', 'one')).toBe(false);
    sent.clear();
    expect(sent.isNew('a', 'one')).toBe(true);
    expect(sent.isNew('b', 'one')).toBe(true);
  });
});
