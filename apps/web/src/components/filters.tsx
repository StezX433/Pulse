import { useState, type FormEvent } from 'react';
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

/** Filters by exact task type. Applied on Enter, or when leaving the field. */
export function TypeFilter() {
  const current = useFilters().get('type');
  // Starts again if the filter changes in another way, such as with the back button.
  return <TypeField key={current} />;
}

function TypeField() {
  const filters = useFilters();
  const [type, setType] = useState(filters.get('type'));
  const apply = () => {
    if (type !== filters.get('type')) filters.set('type', type);
  };
  return (
    <form
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        apply();
      }}
    >
      <label>
        Type
        <input
          type="search"
          placeholder="such as echo"
          value={type}
          onChange={(event) => setType(event.target.value.trim())}
          onBlur={apply}
        />
      </label>
    </form>
  );
}
