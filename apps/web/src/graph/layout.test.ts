import { expect, test } from 'vitest';
import { layOutGraph } from './layout.js';

const step = (key: string, ...dependsOn: string[]) => ({ key, dependsOn });

test('puts each step to the right of everything it waits for', () => {
  const { steps, columns, rows } = layOutGraph([
    step('end', 'left', 'right', 'start'),
    step('left', 'start'),
    step('right', 'left'),
    step('start'),
  ]);
  const columnOf = Object.fromEntries([...steps].map(([key, { column }]) => [key, column]));
  expect(columnOf).toEqual({ start: 0, left: 1, right: 2, end: 3 });
  expect(columns).toBe(4);
  // Next to "right" are the lines from "start" and "left" to "end".
  expect(rows).toBe(3);
});

test('keeps long lines away from other steps', () => {
  const { steps, edges } = layOutGraph([
    step('start'),
    step('middle', 'start'),
    step('end', 'middle', 'start'),
  ]);
  const { points } = edges.find(({ from, to }) => from === 'start' && to === 'end')!;
  expect(points.map(({ column }) => column)).toEqual([0, 1, 2]);
  expect(points[1]!.row).not.toBe(steps.get('middle')!.row);
});

test('never puts two steps in the same place', () => {
  const inputs = Array.from({ length: 30 }, (_, i) => step(`a${i}`));
  const outputs = inputs.map(({ key }, i) => step(`b${i}`, key, `a${(i * 7) % 30}`));
  const { steps } = layOutGraph([...outputs, ...inputs, step('single')]);
  const places = [...steps.values()].map(({ column, row }) => `${column}/${row}`);
  expect(new Set(places).size).toBe(61);
});

test('orders steps like the ones they are connected to', () => {
  const { steps } = layOutGraph([step('a'), step('b'), step('after-b', 'b'), step('after-a', 'a')]);
  expect(steps.get('after-a')!.row).toBeLessThan(steps.get('after-b')!.row);
});
