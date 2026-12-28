import type { toSchedule } from './schedules/model.js';
import type { countCurrentTasks, readHistory } from './stats/routes.js';
import type { toTaskEvent } from './tasks/get.js';
import type { toTask, toTaskSummary } from './tasks/model.js';
import type { toWorker } from './workers/routes.js';
import type { toWorkflow } from './workflows/model.js';
import type { getRun, toRun } from './workflows/runs.js';

// The responses of the API, as clients see them. Taken from the code that creates them, so the two
// cannot drift apart.

export type TaskSummary = Json<ReturnType<typeof toTaskSummary>>;
export type TaskEvent = Json<ReturnType<typeof toTaskEvent>>;
export type Task = Json<ReturnType<typeof toTask>> & { events: TaskEvent[] };
export type Schedule = Json<ReturnType<typeof toSchedule>>;
export type Workflow = Json<ReturnType<typeof toWorkflow>>;
export type RunSummary = Json<ReturnType<typeof toRun>>;
export type Run = Json<Awaited<ReturnType<typeof getRun>>>;
export type RunStep = Run['tasks'][number];
export type Worker = Json<ReturnType<typeof toWorker>>;
export type CurrentTasks = Json<Awaited<ReturnType<typeof countCurrentTasks>>>;
export type History = Json<Awaited<ReturnType<typeof readHistory>>>;

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

/** What is left of a value after it has been turned into JSON and back. */
type Json<T> = T extends Date
  ? string
  : T extends (infer Item)[]
    ? Json<Item>[]
    : T extends object
      ? { [Key in keyof T]: Json<T[Key]> }
      : T;
