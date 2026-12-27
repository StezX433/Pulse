import type { WorkflowProblem, WorkflowStep } from './workflow.js';

// A step's payload can use values from earlier steps and from the input of the run. A reference is
// an object with one field, such as { "$from": "download.path" } or { "$from": "input.url" }.
const REFERENCE_KEY = '$from';

/** Used in references for the input of the run, so no step can have this key. */
export const INPUT = 'input';

type Visitor = (reference: unknown, isValid: boolean, location: (string | number)[]) => unknown;

/** Copies a JSON value, with each reference replaced by what `visit` returns for it. */
function mapReferences(value: unknown, visit: Visitor, location: (string | number)[]): unknown {
  if (Array.isArray(value)) {
    return value.map((item, index) => mapReferences(item, visit, [...location, index]));
  }
  if (typeof value !== 'object' || value === null) return value;

  if (Object.hasOwn(value, REFERENCE_KEY)) {
    const reference = (value as Record<string, unknown>)[REFERENCE_KEY];
    const isValid =
      Object.keys(value).length === 1 &&
      typeof reference === 'string' &&
      reference.split('.').every((part) => part !== '');
    return visit(reference, isValid, location);
  }
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      mapReferences(item, visit, [...location, key]),
    ]),
  );
}

/** Lists the step keys, or "input", that a payload refers to. */
export function referencedSources(payload: unknown): Set<string> {
  const sources = new Set<string>();
  mapReferences(payload, (reference) => sources.add(String(reference).split('.')[0]!), []);
  return sources;
}

/**
 * Replaces the references in a payload. `sources` holds the results of earlier steps by key, and the
 * input of the run. References to other sources are kept. Throws if a value does not exist.
 *
 * Resolve a payload only once. The values that are filled in come from users and may themselves look
 * like references.
 */
export function resolveReferences<T>(payload: T, sources: ReadonlyMap<string, unknown>): T {
  return mapReferences(
    payload,
    (reference) => {
      const [source, ...path] = String(reference).split('.');
      if (!sources.has(source!)) return { [REFERENCE_KEY]: reference };
      let value: unknown = sources.get(source!);
      for (const part of path) {
        if (typeof value !== 'object' || value === null || !Object.hasOwn(value, part)) {
          throw new Error(`"${String(reference)}" does not exist`);
        }
        value = (value as Record<string, unknown>)[part];
      }
      return value;
    },
    [],
  ) as T;
}

/** Checks that each reference points to the input, or to a step that is sure to finish earlier. */
export function findReferenceProblems(
  steps: readonly (WorkflowStep & { payload: unknown })[],
): WorkflowProblem[] {
  const problems: WorkflowProblem[] = [];
  const dependencies = new Map(steps.map(({ key, dependsOn }) => [key, dependsOn]));

  for (const [index, { key, payload }] of steps.entries()) {
    if (key === INPUT) {
      problems.push({ path: [index, 'key'], message: `"${INPUT}" is reserved` });
    }
    const earlier = ancestors(key, dependencies);
    mapReferences(
      payload,
      (reference, isValid, location) => {
        const path = [index, 'payload', ...location];
        const source = String(reference).split('.')[0]!;
        if (!isValid) {
          problems.push({
            path,
            message: 'Write a reference as { "$from": "step.field" }, with no other fields',
          });
        } else if (source !== INPUT && !earlier.has(source)) {
          problems.push({
            path,
            message: `"${source}" does not finish before this step. Add it to "dependsOn"`,
          });
        }
        return undefined;
      },
      [],
    );
  }
  return problems;
}

/** Every step that a step waits for, directly or not. */
function ancestors(key: string, dependencies: Map<string, readonly string[]>): Set<string> {
  const found = new Set<string>();
  const queue = [...(dependencies.get(key) ?? [])];
  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    if (found.has(next)) continue;
    found.add(next);
    queue.push(...(dependencies.get(next) ?? []));
  }
  return found;
}
