import { Route, Routes } from 'react-router';
import { Layout } from './components/layout.js';
import { NotFoundPage } from './pages/not-found.js';
import { OverviewPage } from './pages/overview.js';
import { SchedulesPage } from './pages/schedules.js';
import { TaskPage } from './pages/task.js';
import { TasksPage } from './pages/tasks.js';
import { WorkersPage } from './pages/workers.js';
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
            <Route path="schedules" element={<SchedulesPage />} />
            <Route path="workers" element={<WorkersPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Route>
        </Routes>
      )}
    </Session>
  );
}
