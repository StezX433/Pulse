import { formatDuration } from '../format.js';
import { Chart, type Plot, type Series } from './chart.js';
import { durationTicks } from './scale.js';

interface LineChartProps<Row> {
  title: string;
  rows: (Row & { start: string })[];
  series: Series<Row>[];
}

/** Shows how durations change over time. */
export function DurationChart<Row>({ title, rows, series }: LineChartProps<Row>) {
  const values = series.flatMap(({ value }) => rows.map((row) => value(row) ?? 0));
  return (
    <Chart
      title={title}
      rows={rows}
      series={series}
      legendMark="line"
      ticks={durationTicks(Math.max(...values))}
      format={formatDuration}
    >
      {(plot) => (
        <>
          {plot.active !== null && (
            <line
              className="crosshair"
              x1={plot.x(plot.active)}
              x2={plot.x(plot.active)}
              y1={plot.y(0)}
              y2={10}
            />
          )}
          {series.map(({ label, color, value }) => (
            <Line key={label} plot={plot} color={color} values={rows.map(value)} />
          ))}
        </>
      )}
    </Chart>
  );
}

function Line({ plot, color, values }: { plot: Plot; color: string; values: (number | null)[] }) {
  return (
    <>
      {splitAtGaps(values).map((points) => {
        const [first] = points;
        const path = points.map(({ index, value }) => `${plot.x(index)} ${plot.y(value)}`);
        // A line needs two points, so a lone one is drawn as a dot.
        return points.length === 1 ? (
          <Dot key={first!.index} plot={plot} color={color} {...first!} />
        ) : (
          <path key={first!.index} className="line" stroke={color} d={`M${path.join('L')}`} />
        );
      })}
      {plot.active !== null && values[plot.active] != null && (
        <Dot plot={plot} color={color} index={plot.active} value={values[plot.active]!} />
      )}
    </>
  );
}

interface Point {
  index: number;
  value: number;
}

function Dot({ plot, color, index, value }: Point & { plot: Plot; color: string }) {
  return <circle className="dot" cx={plot.x(index)} cy={plot.y(value)} r={4} fill={color} />;
}

/** Groups points that have no gap between them. */
function splitAtGaps(values: (number | null)[]): Point[][] {
  const groups: Point[][] = [];
  for (const [index, value] of values.entries()) {
    if (value === null) continue;
    const isConnected = index > 0 && values[index - 1] !== null;
    if (isConnected) groups.at(-1)!.push({ index, value });
    else groups.push([{ index, value }]);
  }
  return groups;
}
