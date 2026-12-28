// Checks the Prometheus configuration and tests the alerts, using the tools in the Prometheus image.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const image = /image: (prom\/prometheus:\S+)/.exec(
  readFileSync(join(root, 'compose.yaml'), 'utf8'),
)[1];
for (const args of [
  ['check', 'config', '/config/prometheus.yml'],
  ['test', 'rules', '/config/alerts.test.yml'],
]) {
  const mount = `${join(root, 'infra', 'prometheus')}:/config:ro`;
  const { status } = spawnSync(
    'docker',
    ['run', '--rm', '-v', mount, '--entrypoint', 'promtool', image, ...args],
    { stdio: 'inherit' },
  );
  if (status !== 0) process.exit(1);
}
