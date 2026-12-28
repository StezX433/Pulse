import { useSearchParams } from 'react-router';

/** Reads and changes filters that are kept in the URL. Changing one goes back to the first page. */
export function useFilters() {
  const [parameters, setParameters] = useSearchParams();
  return {
    get: (name: string) => parameters.get(name) ?? '',
    set: (name: string, value: string) =>
      setParameters(
        (current) => {
          current.delete('cursor');
          if (value === '') current.delete(name);
          else current.set(name, value);
          return current;
        },
        { replace: true },
      ),
  };
}

interface SelectFilterProps {
  label: string;
  /** The query parameter to change. */
  name: string;
  options: { value: string; label: string }[];
}

export function SelectFilter({ label, name, options }: SelectFilterProps) {
  const filters = useFilters();
  return (
    <label>
      {label}
      <select value={filters.get(name)} onChange={(event) => filters.set(name, event.target.value)}>
        <option value="">All</option>
        {options.map(({ value, label }) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}
