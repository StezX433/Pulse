// Builds and runs the Go worker. Ctrl+C reaches the worker directly; this script waits for it to
// finish its tasks.
import { spawn, spawnSync } from 'node:child_process';
import { join } from 'node:path';

const dir = join(import.meta.dirname, '..', 'worker');
const binary = join(dir, 'bin', process.platform === 'win32' ? 'worker.exe' : 'worker');

const build = spawnSync('go', ['build', '-o', binary, '.'], { cwd: dir, stdio: 'inherit' });
if (build.error) console.error(`Could not run Go: ${build.error.message}`);
if (build.status !== 0) process.exit(1);

const worker = spawn(binary, { stdio: 'inherit' });
process.on('SIGINT', () => {});
process.on('SIGTERM', () => worker.kill('SIGTERM'));
worker.on('exit', (code) => process.exit(code ?? 1));
