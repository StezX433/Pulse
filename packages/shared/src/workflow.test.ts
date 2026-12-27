import { expect, test } from 'vitest';
import { findWorkflowProblems, type WorkflowStep } from './workflow.js';

/** Writes steps as { key: 'dependency dependency' }. */
function steps(graph: Record<string, string>): WorkflowStep[] {
  return Object.entries(graph).map(([key, dependsOn]) => ({
    key,
    dependsOn: dependsOn.split(' ').filter(Boolean),
  }));
}

test.each([
  ['one step', { a: '' }],
  ['a chain, listed in any order', { c: 'b', b: 'a', a: '' }],
  ['a diamond', { a: '', b: 'a', c: 'a', d: 'b c' }],
  ['separate parts', { a: '', b: 'a', x: '', y: 'x' }],
  ['a shortcut', { a: '', b: 'a', c: 'a b' }],
])('accepts %s', (_name, graph) => {
  expect(findWorkflowProblems(steps(graph))).toEqual([]);
});

test.each([
  ['itself', { a: 'a' }, 0, 'a → a'],
  ['two steps', { a: 'b', b: 'a' }, 0, 'a → b → a'],
  ['a cycle behind other steps', { start: '', a: 'start c', b: 'a', c: 'b' }, 1, 'a → c → b → a'],
])('rejects a cycle: %s', (_name, graph, index, cycle) => {
  expect(findWorkflowProblems(steps(graph))).toEqual([
    { path: [index, 'dependsOn'], message: `Steps wait for each other in a circle: ${cycle}` },
  ]);
});

test('reports every unknown and repeated key', () => {
  const problems = findWorkflowProblems([
    { key: 'a', dependsOn: ['nope'] },
    { key: 'b', dependsOn: ['a', 'a'] },
    { key: 'b', dependsOn: [] },
  ]);
  expect(problems).toEqual([
    { path: [2, 'key'], message: '"b" is used twice' },
    { path: [0, 'dependsOn', 0], message: 'There is no step "nope"' },
    { path: [1, 'dependsOn', 1], message: '"a" is listed twice' },
  ]);
});

test('is fast for graphs with very many paths', () => {
  // Each layer doubles the number of paths, which would take forever without remembering steps.
  const graph: Record<string, string> = { a0: '', b0: '' };
  for (let i = 1; i < 100; i += 1) {
    graph[`a${i}`] = `a${i - 1} b${i - 1}`;
    graph[`b${i}`] = `a${i - 1} b${i - 1}`;
  }
  expect(findWorkflowProblems(steps(graph))).toEqual([]);
});
