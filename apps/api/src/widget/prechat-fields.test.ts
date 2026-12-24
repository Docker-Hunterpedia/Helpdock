import { customFieldTypeSchema } from '@helpdock/schemas';
import { describe, expect, it } from 'vitest';
import { canBeAskedInPrechat } from './prechat-fields.js';

describe('canBeAskedInPrechat', () => {
  it('leaves out the types a visitor has no control for', () => {
    expect(customFieldTypeSchema.options.filter((type) => !canBeAskedInPrechat(type))).toEqual([
      'person',
      'country',
    ]);
  });
});
