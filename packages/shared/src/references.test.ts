import { describe, expect, test } from 'vitest';
import { findReferenceProblems, referencedSources, resolveReferences } from './references.js';

describe('resolveReferences', () => {
  const sources = new Map<string, unknown>([
    ['input', { url: 'https://example.com', nothing: null }],
    ['download', { path: '/tmp/a.csv', files: [{ size: 10 }, { size: 20 }] }],
    ['count', 42],
  ]);
  const resolve = (payload: unknown) => resolveReferences(payload, sources);

  test('replaces references anywhere in the payload', () => {
    const payload = {
      url: { $from: 'input.url' },
      nested: [{ size: { $from: 'download.files.1.size' } }, { $from: 'count' }],
      all: { $from: 'download' },
      nothing: { $from: 'input.nothing' },
      plain: ['text', 1, null, { $other: 'input.url' }],
    };
    expect(resolve(payload)).toEqual({
      url: 'https://example.com',
      nested: [{ size: 20 }, 42],
      all: sources.get('download'),
      nothing: null,
      plain: ['text', 1, null, { $other: 'input.url' }],
    });
    expect(payload.url).toEqual({ $from: 'input.url' });
    expect([...referencedSources(payload)].sort()).toEqual(['count', 'download', 'input']);
  });

  test('keeps references to unknown sources, and does not resolve what it fills in', () => {
    expect(resolve({ a: { $from: 'later.x' } })).toEqual({ a: { $from: 'later.x' } });

    const tricky = new Map([
      ['input', { x: { $from: 'secret' } }],
      ['secret', { y: 1 }],
    ]);
    expect(resolveReferences({ a: { $from: 'input.x' } }, tricky)).toEqual({
      a: { $from: 'secret' },
    });
  });

  test.each(['input.missing', 'download.files.2', 'count.x', 'input.url.length', 'input.toString'])(
    'fails if the value does not exist: %s',
    (reference) => {
      expect(() => resolve({ a: { $from: reference } })).toThrow(`"${reference}" does not exist`);
    },
  );
});

describe('findReferenceProblems', () => {
  const step = (key: string, dependsOn: string[], payload: unknown = {}) => ({
    key,
    dependsOn,
    payload,
  });

  test('accepts the input, and steps that finish earlier', () => {
    const steps = [
      step('a', [], { x: { $from: 'input.x' } }),
      step('b', ['a'], { x: { $from: 'a' } }),
      step('c', ['b'], { x: { $from: 'a.y' } }),
    ];
    expect(findReferenceProblems(steps)).toEqual([]);
  });

  test('rejects steps that may not have finished', () => {
    const steps = [step('a', []), step('b', [], { list: [{ $from: 'a.x' }] })];
    expect(findReferenceProblems(steps)).toEqual([
      {
        path: [1, 'payload', 'list', 0],
        message: '"a" does not finish before this step. Add it to "dependsOn"',
      },
    ]);
  });

  test.each([{ $from: 1 }, { $from: '' }, { $from: 'input..x' }, { $from: 'input.x', extra: 1 }])(
    'rejects a malformed reference: %j',
    (reference) => {
      const problems = findReferenceProblems([step('a', [], { x: reference })]);
      expect(problems).toMatchObject([{ path: [0, 'payload', 'x'] }]);
    },
  );

  test('reserves the key "input"', () => {
    expect(findReferenceProblems([step('input', [])])).toMatchObject([{ path: [0, 'key'] }]);
  });
});
