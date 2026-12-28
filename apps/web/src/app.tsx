import { Route, Routes } from 'react-router';
import { Layout } from './components/layout.js';
import { DeadLetterPage } from './pages/dead-letter.js';
import { NotFoundPage } from './pages/not-found.js';
import { OverviewPage } from './pages/overview.js';
import { RunPage } from './pages/run.js';
import { SchedulesPage } from './pages/schedules.js';
import { TaskPage } from './pages/task.js';
import { TasksPage } from './pages/tasks.js';
import { WorkersPage } from './pages/workers.js';
import { WorkflowsPage } from './pages/workflows.js';
import { Session } from './session.js';

export function App() {
  return (
    <Session>
      {(signOut) => (
        <Routes>
          <Route element={<Layout onSignOut={signOut} />}>
            <Route index element={<OverviewPage />} />
            <Route path="tasks" element={<TasksPage />} />
            <Route path="tasks/:id" element={<TaskPage />} />
            <Route path="workflows" element={<WorkflowsPage />} />
            <Route path="runs/:id" element={<RunPage />} />
            <Route path="schedules" element={<SchedulesPage />} />
            <Route path="workers" element={<WorkersPage />} />
            <Route path="dead-letter" element={<DeadLetterPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      )}
    </Session>
  );
}
