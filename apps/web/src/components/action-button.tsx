import { usePost } from '../api/hooks.js';

interface ActionButtonProps {
  label: string;
  /** What to send a POST request to. */
  path: string;
}

/** Does something through the API, and shows the reason if that fails. */
export function ActionButton({ label, path }: ActionButtonProps) {
  const action = usePost();
  return (
    <span className="action">
      <button disabled={action.isPending} onClick={() => action.mutate(path)}>
        {label}
      </button>
      {action.error && (
        <span className="error" role="alert">
          {action.error.message}
        </span>
      )}
    </span>
  );
}
