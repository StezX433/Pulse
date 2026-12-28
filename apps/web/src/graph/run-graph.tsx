import type { RunStep } from '@pulse/api/types';
import { useMemo } from 'react';
import { Link } from 'react-router';
import { StatusBadge } from '../components/status.js';
import { RunTime } from '../components/task-table.js';
import { layOutGraph, type GraphStep, type Position } from './layout.js';

const NODE = { width: 180, height: 64 };
const GAP = { x: 56, y: 16 };

const left = ({ column }: Position) => column * (NODE.width + GAP.x);
const top = ({ row }: Position) => row * (NODE.height + GAP.y);

/** Draws the steps of a run and what they wait for. Each step links to its task. */
export function RunGraph({ steps }: { steps: RunStep[] }) {
  // The steps of a run never change, only their states do.
  const shape = JSON.stringify(
    steps.map(({ workflowStep, dependsOn }) => ({ key: workflowStep, dependsOn })),
  );
  const layout = useMemo(() => layOutGraph(JSON.parse(shape) as GraphStep[]), [shape]);
  const width = layout.columns * (NODE.width + GAP.x) - GAP.x;
  const height = layout.rows * (NODE.height + GAP.y) - GAP.y;

  return (
    <div className="card graph">
      <div className="graph-area" style={{ width, height }}>
        <svg width={width} height={height} aria-hidden="true">
          {layout.edges.map(({ from, to, points }) => (
            <path key={`${from} ${to}`} d={edgePath(points)} />
          ))}
        </svg>
        <ul>
          {steps.map((step) => {
            const position = layout.steps.get(step.workflowStep!)!;
            return (
              <li key={step.id} style={{ ...NODE, left: left(position), top: top(position) }}>
                <Link to={`/tasks/${step.id}`} className={`node ${step.status.toLowerCase()}`}>
                  <strong title={step.workflowStep!}>{step.workflowStep}</strong>
                  <span>
                    <StatusBadge status={step.status} />
                    <span className="hint">
                      <RunTime task={step} />
                    </span>
                  </span>
                  {step.dependsOn.length > 0 && (
                    <span className="visually-hidden">after {step.dependsOn.join(', ')}</span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

/** Straight through the columns, and curved between them. */
function edgePath(points: Position[]): string {
  const middle = (point: Position) => top(point) + NODE.height / 2;
  const [first] = points;
  let path = `M${left(first!) + NODE.width} ${middle(first!)}`;
  for (const [i, point] of points.slice(1).entries()) {
    const x = left(point);
    const y = middle(point);
    path += `C${x - GAP.x / 2} ${middle(points[i]!)} ${x - GAP.x / 2} ${y} ${x} ${y}`;
    if (i < points.length - 2) path += `H${x + NODE.width}`;
  }
  return path;
}
