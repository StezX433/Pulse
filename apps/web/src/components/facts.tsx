import type { ReactNode } from 'react';

/** Details about one item. Facts without a value are left out. */
export function Facts({ items }: { items: Record<string, ReactNode> }) {
  return (
    <dl className="card facts">
      {Object.entries(items)
        .filter(([, value]) => value != null)
        .map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
    </dl>
  );
}

export function Json({ title, value }: { title: string; value: unknown }) {
  return (
    <section className="card">
      <h2>{title}</h2>
      <pre tabIndex={0}>{JSON.stringify(value, null, 2)}</pre>
    </section>
  );
}
