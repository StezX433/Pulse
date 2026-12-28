import { formatCount } from '../format.js';
import { Chart, type Plot, type Series } from './chart.js';
import { countTicks } from './scale.js';

const MAX_WIDTH = 24;
const GAP = 2;
const RADIUS = 4;

interface ColumnChartProps<Row> {
  title: string;
  rows: (Row & { start: string })[];
  /** Stacked from the bottom up. */
  series: Series<Row>[];
}

/** Compares counts over time. */
export function ColumnChart<Row>({ title, rows, series }: ColumnChartProps<Row>) {
  const totals = rows.map((row) => series.reduce((sum, { value }) => sum + (value(row) ?? 0), 0));
  return (
    <Chart
      title={title}
      rows={rows}
      series={series}
      legendMark="bar"
      ticks={countTicks(Math.max(...totals))}
      format={formatCount}
    >
      {(plot) =>
        rows.map((row, index) => (
          <g key={row.start} opacity={plot.active === null || plot.active === index ? 1 : 0.45}>
            <Column plot={plot} index={index} row={row} series={series} />
          </g>
        ))
      }
    </Chart>
  );
}

interface ColumnProps<Row> {
  plot: Plot;
  index: number;
  row: Row;
  series: Series<Row>[];
}

function Column<Row>({ plot, index, row, series }: ColumnProps<Row>) {
  const width = Math.min(MAX_WIDTH, Math.max(1, plot.bandWidth - GAP));
  const x = plot.x(index) - width / 2;
  const parts = series
    .map(({ label, color, value }) => ({ label, color, value: value(row) ?? 0 }))
    .filter(({ value }) => value > 0);

  let bottom = plot.y(0);
  return parts.map(({ label, color, value }, i) => {
    const isTop = i === parts.length - 1;
    // Even a single failure among thousands of tasks must be visible.
    const height = Math.max(2, plot.y(0) - plot.y(value));
    const top = bottom - height;
    const path = columnPath(x, top, width, height, isTop ? RADIUS : 0);
    bottom = top - GAP;
    return <path key={label} d={path} fill={color} />;
  });
}

/** A rectangle whose upper corners are round. */
function columnPath(x: number, y: number, width: number, height: number, maxRadius: number) {
  const r = Math.min(maxRadius, width / 2, height);
  return `M${x} ${y + height}v${r - height}q0 ${-r} ${r} ${-r}h${width - 2 * r}q${r} 0 ${r} ${r}v${height - r}z`;
}
