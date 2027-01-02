import { describe, expect, it } from 'vitest';
import { nicknameSchema } from './player.ts';

describe('nicknameSchema', () => {
  it.each([
    ['Ada', 'Ada'],
    ['  Ada   Lovelace ', 'Ada Lovelace'],
    ['Їжак_42', 'Їжак_42'],
    // Two ways to write the same letter become one.
    ['Zoe\u0308', 'Zo\u00eb'],
  ])('accepts %j', (input, expected) => {
    expect(nicknameSchema.parse(input)).toBe(expected);
  });

  it.each(['', 'A', ' A ', 'x'.repeat(21), '<b>bold</b>', 'zero\u200bwidth', 'right\u202eleft'])(
    'rejects %j',
    (input) => {
      expect(nicknameSchema.safeParse(input).success).toBe(false);
    },
  );
});
