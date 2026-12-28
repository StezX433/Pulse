import type { Page, TaskSummary } from '@pulse/api/types';
import { TASK_PRIORITIES, TASK_STATUSES } from '@pulse/shared';
import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { useGet } from '../api/hooks.js';
import { SelectFilter, useFilters } from '../components/filters.js';
import { Pager } from '../components/pager.js';
import { Loaded } from '../components/query-state.js';
import { statusLabel } from '../components/status.js';
import { TaskTable } from '../components/task-table.js';

const STATUS_OPTIONS = TASK_STATUSES.map((value) => ({ value, label: statusLabel(value) }));
const PRIORITY_OPTIONS = TASK_PRIORITIES.map((value) => ({ value, label: value }));

export function TasksPage() {
  const [parameters] = useSearchParams();
  const filters = useFilters();
  const tasks = useGet<Page<TaskSummary>>(`/tasks?${parameters}`);

  return (
    <>
      <h1>Tasks</h1>
      <div className="filters">
        <SelectFilter label="Status" name="status" options={STATUS_OPTIONS} />
        <SelectFilter label="Priority" name="priority" options={PRIORITY_OPTIONS} />
        <TypeFilter key={filters.get('type')} />
        {filters.get('scheduleId') !== '' && (
          <button onClick={() => filters.set('scheduleId', '')}>From one schedule ✕</button>
        )}
      </div>
      <Loaded query={tasks}>
        {({ items, nextCursor }) => (
          <>
            <TaskTable tasks={items} />
            <Pager nextCursor={nextCursor} />
          </>
        )}
      </Loaded>
    </>
  );
}

/** Applied on Enter or when leaving the field, because the API only finds exact matches. */
function TypeFilter() {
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
