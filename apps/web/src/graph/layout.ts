export interface GraphStep {
  key: string;
  dependsOn: string[];
}

export interface Position {
  column: number;
  /** Can be a half, because shorter columns are centered. */
  row: number;
}

export interface GraphLayout {
  columns: number;
  rows: number;
  steps: Map<string, Position>;
  /** The places that each connection goes through, from one step to the other. */
  edges: { from: string; to: string; points: Position[] }[];
}

interface Slot {
  /** The step in this place. If it belongs to an earlier column, the place only holds its line. */
  key: string;
  /** Steps in the column before that this place is connected to. */
  before: string[];
}

/**
 * Places the steps of a workflow in columns, each one to the right of everything it waits for. Lines
 * that cross a whole column get a place of their own in it, so they do not run through other steps.
 */
export function layOutGraph(steps: GraphStep[]): GraphLayout {
  const columnOf = findColumns(steps);
  const columnCount = Math.max(...columnOf.values()) + 1;

  // The last column in which each step is still needed.
  const neededUntil = new Map<string, number>();
  for (const { key, dependsOn } of steps) {
    for (const dependency of dependsOn) {
      const until = Math.max(neededUntil.get(dependency) ?? 0, columnOf.get(key)!);
      neededUntil.set(dependency, until);
    }
  }

  const columns = Array.from({ length: columnCount }, (): Slot[] => []);
  for (const { key, dependsOn } of steps) {
    const column = columnOf.get(key)!;
    columns[column]!.push({ key, before: dependsOn });
    for (let next = column + 1; next < (neededUntil.get(key) ?? 0); next++) {
      columns[next]!.push({ key, before: [key] });
    }
  }

  const rows = Math.max(...columns.map((slots) => slots.length));
  const placed = columns.map(() => new Map<string, number>());
  for (const [column, slots] of columns.entries()) {
    // Close to what they are connected to, which keeps lines short and avoids most crossings.
    const wish = ({ before }: Slot) =>
      before.reduce((sum, key) => sum + placed[column - 1]!.get(key)!, 0) / before.length;
    if (column > 0) slots.sort((a, b) => wish(a) - wish(b));
    for (const [i, { key }] of slots.entries()) {
      placed[column]!.set(key, i + (rows - slots.length) / 2);
    }
  }

  const position = (key: string, column: number) => ({ column, row: placed[column]!.get(key)! });
  return {
    columns: columnCount,
    rows,
    steps: new Map(steps.map(({ key }) => [key, position(key, columnOf.get(key)!)])),
    edges: steps.flatMap(({ key: to, dependsOn }) =>
      dependsOn.map((from) => {
        const points: Position[] = [];
        for (let column = columnOf.get(from)!; column < columnOf.get(to)!; column++) {
          points.push(position(from, column));
        }
        return { from, to, points: [...points, position(to, columnOf.get(to)!)] };
      }),
    ),
  };
}

/** The length of the longest path that leads to each step. */
function findColumns(steps: GraphStep[]): Map<string, number> {
  const byKey = new Map(steps.map((step) => [step.key, step]));
  const columns = new Map<string, number>();
  function find(key: string): number {
    let column = columns.get(key);
    if (column === undefined) {
      column = Math.max(-1, ...byKey.get(key)!.dependsOn.map(find)) + 1;
      columns.set(key, column);
    }
    return column;
  }
  for (const { key } of steps) find(key);
  return columns;
}
