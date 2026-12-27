export interface WorkflowStep {
  key: string;
  /** Keys of the steps that must complete before this one starts. */
  dependsOn: readonly string[];
}

export interface WorkflowProblem {
  /** Where the problem is, starting from the list of steps. */
  path: (string | number)[];
  message: string;
}

/** Checks that the steps form a directed acyclic graph. An empty result means that they do. */
export function findWorkflowProblems(steps: readonly WorkflowStep[]): WorkflowProblem[] {
  const problems: WorkflowProblem[] = [];
  const keys = new Set<string>();

  for (const [index, { key }] of steps.entries()) {
    if (keys.has(key)) problems.push({ path: [index, 'key'], message: `"${key}" is used twice` });
    keys.add(key);
  }
  for (const [index, { dependsOn }] of steps.entries()) {
    const seen = new Set<string>();
    for (const [position, key] of dependsOn.entries()) {
      const path = [index, 'dependsOn', position];
      if (!keys.has(key)) problems.push({ path, message: `There is no step "${key}"` });
      if (seen.has(key)) problems.push({ path, message: `"${key}" is listed twice` });
      seen.add(key);
    }
  }
  if (problems.length > 0) return problems;

  const cycle = findCycle(steps);
  if (cycle) {
    problems.push({
      path: [steps.findIndex(({ key }) => key === cycle[0]), 'dependsOn'],
      message: `Steps wait for each other in a circle: ${cycle.join(' → ')}`,
    });
  }
  return problems;
}

/** Returns the keys along a cycle, starting and ending with the same one. */
function findCycle(steps: readonly WorkflowStep[]): string[] | undefined {
  const dependencies = new Map(steps.map(({ key, dependsOn }) => [key, dependsOn]));
  const finished = new Set<string>();
  const path: string[] = [];

  function visit(key: string): string[] | undefined {
    if (finished.has(key)) return undefined;
    const start = path.indexOf(key);
    if (start !== -1) return [...path.slice(start), key];

    path.push(key);
    for (const dependency of dependencies.get(key) ?? []) {
      const cycle = visit(dependency);
      if (cycle) return cycle;
    }
    path.pop();
    finished.add(key);
    return undefined;
  }

  for (const { key } of steps) {
    const cycle = visit(key);
    if (cycle) return cycle;
  }
  return undefined;
}
