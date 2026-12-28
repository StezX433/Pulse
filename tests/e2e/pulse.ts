import { createTestDatabase } from '@pulse/db/testing';
import type { TaskStatus } from '@pulse/shared';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';

const ROOT = join(import.meta.dirname, '..', '..');
const REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:6379/13';

export interface Task {
  id: string;
  status: TaskStatus;
  attempt: number;
  result: unknown;
  workerId: string | null;
  events: { to: TaskStatus; error: string | null }[];
}

export interface Run {
  id: string;
  status: 'RUNNING' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
  tasks: (Omit<Task, 'events' | 'result'> & {
    workflowStep: string;
    startedAt: string;
    finishedAt: string;
  })[];
}

/** Runs every Pulse service as a real process, with its own database. */
export class Pulse {
  private readonly processes: ChildProcess[] = [];
  private readonly workers = new Map<string, ChildProcess>();

  private constructor(
    private readonly env: NodeJS.ProcessEnv,
    private readonly url: string,
    private readonly apiKey: string,
    private readonly workerBinary: string,
    private readonly cleanUp: () => Promise<void>,
  ) {}

  static async start(): Promise<Pulse> {
    const dir = await mkdtemp(join(tmpdir(), 'pulse-e2e-'));
    const worker = join(dir, process.platform === 'win32' ? 'worker.exe' : 'worker');
    execFileSync('go', ['build', '-o', worker, '.'], { cwd: join(ROOT, 'worker') });

    const db = await createTestDatabase();
    const port = await freePort();
    const env = {
      ...process.env,
      DATABASE_URL: db.url,
      REDIS_URL,
      PORT: String(port),
      DISPATCH_INTERVAL_MS: '50',
      WORKER_LEASE_SECONDS: '1',
    };
    const output = execFileSync(
      process.execPath,
      [join(ROOT, 'apps/api/dist/auth/cli.js'), 'create', 'e2e'],
      { env, encoding: 'utf8' },
    );
    const apiKey = /^Key: (\S+)$/m.exec(output)![1]!;

    const pulse = new Pulse(env, `http://127.0.0.1:${port}`, apiKey, worker, async () => {
      await db.drop();
      await rm(dir, { recursive: true, maxRetries: 5 });
    });
    await pulse.run('Server listening', process.execPath, join(ROOT, 'apps/api/dist/main.js'));
    await pulse.run(
      'scheduler started',
      process.execPath,
      join(ROOT, 'apps/scheduler/dist/main.js'),
    );
    return pulse;
  }

  async startWorker(): Promise<void> {
    const { child, line } = await this.run('worker started', this.workerBinary);
    const { worker } = JSON.parse(line) as { worker: string };
    this.workers.set(worker, child);
  }

  /** Ends a worker at once, without letting it clean up. */
  killWorker(id: string): void {
    const worker = this.workers.get(id);
    if (!worker) throw new Error(`No worker is called ${id}`);
    worker.kill('SIGKILL');
  }

  async stop(): Promise<void> {
    for (const child of this.processes) {
      if (child.exitCode !== null || child.signalCode !== null) continue;
      const exited = once(child, 'exit');
      child.kill('SIGKILL');
      await exited;
    }
    await this.cleanUp();
  }

  createTask(task: object): Promise<Task> {
    return this.request('POST', '/tasks', task);
  }

  getTask(id: string): Promise<Task> {
    return this.request('GET', `/tasks/${id}`);
  }

  cancelTask(id: string): Promise<Task> {
    return this.request('POST', `/tasks/${id}/cancel`);
  }

  replayTask(id: string): Promise<Task> {
    return this.request('POST', `/tasks/${id}/replay`);
  }

  /** Creates a workflow and starts it. */
  async runWorkflow(workflow: object, input: object = {}): Promise<Run> {
    const { id } = await this.request<{ id: string }>('POST', '/workflows', workflow);
    return this.request('POST', `/workflows/${id}/runs`, { input });
  }

  /** Connects like the dashboard does. Calls `onChange` each time there is something new to load. */
  async listen(onChange: () => void): Promise<WebSocket> {
    const socket = new WebSocket(`${this.url.replace('http', 'ws')}/live`);
    await once(socket, 'open');
    socket.send(JSON.stringify({ apiKey: this.apiKey }));
    await once(socket, 'message');
    socket.addEventListener('message', onChange);
    return socket;
  }

  waitForStatus(id: string, status: TaskStatus): Promise<Task> {
    return this.waitFor(`/tasks/${id}`, status);
  }

  waitForRun(id: string, status: Run['status']): Promise<Run> {
    return this.waitFor(`/runs/${id}`, status);
  }

  private async waitFor<T extends { status: string }>(path: string, status: string): Promise<T> {
    const deadline = Date.now() + 30_000;
    for (;;) {
      const item = await this.request<T>('GET', path);
      if (item.status === status) return item;
      if (Date.now() > deadline) {
        throw new Error(`${path} never became ${status}: ${JSON.stringify(item)}`);
      }
      await sleep(50);
    }
  }

  private async request<T>(method: string, path: string, body?: object): Promise<T> {
    const response = await fetch(this.url + path, {
      method,
      headers: {
        authorization: `Bearer ${this.apiKey}`,
        ...(body && { 'content-type': 'application/json' }),
      },
      ...(body && { body: JSON.stringify(body) }),
    });
    if (!response.ok) throw new Error(`${method} ${path}: ${await response.text()}`);
    return (await response.json()) as T;
  }

  /** Starts a process and waits until it logs a line containing `readyText`. */
  private async run(readyText: string, command: string, ...args: string[]) {
    const child = spawn(command, args, { env: this.env, stdio: ['ignore', 'pipe', 'inherit'] });
    this.processes.push(child);

    const line = await new Promise<string>((resolve, reject) => {
      createInterface({ input: child.stdout }).on('line', (text) => {
        if (text.includes(readyText)) resolve(text);
      });
      child.once('error', reject);
      child.once('exit', (code) => reject(new Error(`${command} stopped with code ${code}`)));
    });
    return { child, line };
  }
}

async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}
