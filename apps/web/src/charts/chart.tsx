import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { timeTicks } from './scale.js';

const HEIGHT = 200;
const MARGIN = { top: 10, right: 8, bottom: 26, left: 56 };
const TIME_TICK_WIDTH = 72;

export interface Series<Row> {
  label: string;
  color: string;
  /** Null leaves a gap, for when there is nothing to measure. */
  value: (row: Row) => number | null;
}

/** Where things are, in pixels. */
export interface Plot {
  bandWidth: number;
  /** The middle of the row with this index. */
  x: (index: number) => number;
  y: (value: number) => number;
  /** The row that the reader points at. */
  active: number | null;
}

interface ChartProps<Row> {
  title: string;
  /** Each covers the time from its start until the start of the next. */
  rows: (Row & { start: string })[];
  series: Series<Row>[];
  /** How the legend shows a series. Matches the marks. */
  legendMark: 'bar' | 'line';
  ticks: number[];
  format: (value: number) => string;
  children: (plot: Plot) => ReactNode;
}

/** The parts that every chart over time has: axes, legend, tooltip and a table with the same data. */
export function Chart<Row>(props: ChartProps<Row>) {
  const { title, rows, series, legendMark, ticks, format, children } = props;
  const [showTable, setShowTable] = useState(false);
  const titleId = useId();

  return (
    <figure className="card chart" aria-labelledby={titleId}>
      <figcaption>
        <h2 id={titleId}>{title}</h2>
        <ul className="legend">
          {series.map(({ label, color }) => (
            <li key={label}>
              <span className={`key ${legendMark}`} style={{ background: color }} />
              {label}
            </li>
          ))}
        </ul>
        <button className="quiet" onClick={() => setShowTable(!showTable)}>
          {showTable ? 'Show chart' : 'Show table'}
        </button>
      </figcaption>
      {showTable ? (
        <ChartTable rows={rows} series={series} format={format} />
      ) : (
        <ChartPlot rows={rows} series={series} ticks={ticks} format={format} label={title}>
          {children}
        </ChartPlot>
      )}
    </figure>
  );
}

type PlotProps<Row> = Pick<ChartProps<Row>, 'rows' | 'series' | 'ticks' | 'format' | 'children'>;

function ChartPlot<Row>({
  rows,
  series,
  ticks,
  format,
  label,
  children,
}: PlotProps<Row> & { label: string }) {
  const container = useRef<HTMLDivElement>(null);
  const width = useWidth(container);
  const [pointedAt, setPointedAt] = useState<number | null>(null);
  // The number of rows can change while the reader points at one.
  const active = pointedAt !== null && pointedAt < rows.length ? pointedAt : null;

  const plotWidth = Math.max(0, width - MARGIN.left - MARGIN.right);
  const plotHeight = HEIGHT - MARGIN.top - MARGIN.bottom;
  const bandWidth = plotWidth / rows.length;
  const top = ticks.at(-1)!;
  const plot: Plot = {
    bandWidth,
    x: (index) => MARGIN.left + (index + 0.5) * bandWidth,
    y: (value) => MARGIN.top + plotHeight * (1 - value / top),
    active,
  };

  const { from, to, isLong } = timeSpan(rows);
  const timeX = (time: Date) => MARGIN.left + ((time.getTime() - from) / (to - from)) * plotWidth;

  function pointAt(clientX: number) {
    const left = container.current!.getBoundingClientRect().left + MARGIN.left;
    const index = Math.floor((clientX - left) / bandWidth);
    setPointedAt(Math.min(rows.length - 1, Math.max(0, index)));
  }

  function moveWithKeys(event: KeyboardEvent) {
    const last = rows.length - 1;
    const current = active ?? last;
    const next = {
      ArrowLeft: Math.max(0, current - 1),
      ArrowRight: Math.min(last, current + 1),
      Home: 0,
      End: last,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    setPointedAt(next);
  }

  return (
    <div className="plot" ref={container} style={{ height: HEIGHT }}>
      {width > 0 && (
        <svg
          width={width}
          height={HEIGHT}
          role="img"
          aria-label={`${label}. Use the arrow keys to read values.`}
          tabIndex={0}
          onPointerMove={(event) => pointAt(event.clientX)}
          onPointerLeave={() => setPointedAt(null)}
          onFocus={(event) => {
            if (event.target.matches(':focus-visible')) setPointedAt(rows.length - 1);
          }}
          onBlur={() => setPointedAt(null)}
          onKeyDown={moveWithKeys}
        >
          {ticks.map((tick) => (
            <g key={tick}>
              <line
                className={tick === 0 ? 'axis' : 'grid'}
                x1={MARGIN.left}
                x2={width - MARGIN.right}
                y1={plot.y(tick)}
                y2={plot.y(tick)}
              />
              <text x={MARGIN.left - 8} y={plot.y(tick)} dy="0.32em" textAnchor="end">
                {tick === 0 ? 0 : format(tick)}
              </text>
            </g>
          ))}
          {timeTicks(from, to, Math.floor(plotWidth / TIME_TICK_WIDTH))
            // Labels are centered, so one at the very edge would be cut off.
            .filter((time) => timeX(time) < width - 20)
            .map((time) => (
              <text key={time.getTime()} x={timeX(time)} y={HEIGHT - 8} textAnchor="middle">
                {(isLong ? dayFormat : timeFormat).format(time)}
              </text>
            ))}
          {children(plot)}
        </svg>
      )}
      {active !== null && width > 0 && (
        <Tooltip rows={rows} series={series} format={format} index={active} plot={plot} />
      )}
    </div>
  );
}

const TOOLTIP_WIDTH = 190;

interface TooltipProps<Row> extends Pick<ChartProps<Row>, 'rows' | 'series' | 'format'> {
  index: number;
  plot: Plot;
}

function Tooltip<Row>({ rows, series, format, index, plot }: TooltipProps<Row>) {
  // On the side with more room, and next to the pointer rather than under it.
  const isRight = index < rows.length / 2;
  const left = isRight ? plot.x(index) + 12 : plot.x(index) - 12 - TOOLTIP_WIDTH;
  return (
    <div className="tooltip" role="status" style={{ left, width: TOOLTIP_WIDTH }}>
      <p>{formatPeriod(rows, index)}</p>
      {series.map(({ label, color, value }) => (
        <p key={label}>
          <span className="key line" style={{ background: color }} />
          <strong>{formatValue(value(rows[index]!), format)}</strong> {label}
        </p>
      ))}
    </div>
  );
}

function ChartTable<Row>({
  rows,
  series,
  format,
}: Pick<ChartProps<Row>, 'rows' | 'series' | 'format'>) {
  return (
    <div className="chart-table" tabIndex={0} style={{ height: HEIGHT }}>
      <table>
        <thead>
          <tr>
            <th>Time</th>
            {series.map(({ label }) => (
              <th key={label} className="number">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows
            .map((row, index) => (
              <tr key={row.start}>
                <td>{formatPeriod(rows, index)}</td>
                {series.map(({ label, value }) => (
                  <td key={label} className="number">
                    {formatValue(value(row), format)}
                  </td>
                ))}
              </tr>
            ))
            .reverse()}
        </tbody>
      </table>
    </div>
  );
}

function formatValue(value: number | null, format: (value: number) => string): string {
  return value === null ? '–' : format(value);
}

const timeFormat = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });
const dayFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });

function timeSpan(rows: { start: string }[]) {
  const from = Date.parse(rows[0]!.start);
  const length = Date.parse(rows[1]!.start) - from;
  const to = from + rows.length * length;
  return { from, to, length, isLong: to - from > 48 * 3_600_000 };
}

/** The time that a row covers, such as "9:30 – 10:00". */
function formatPeriod(rows: { start: string }[], index: number): string {
  const { length, isLong } = timeSpan(rows);
  const start = new Date(rows[index]!.start);
  const end = new Date(start.getTime() + length);
  const times = `${timeFormat.format(start)} – ${timeFormat.format(end)}`;
  return isLong ? `${dayFormat.format(start)}, ${times}` : times;
}

function useWidth(element: React.RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width));
    observer.observe(element.current!);
    return () => observer.disconnect();
  }, [element]);
  return width;
}
