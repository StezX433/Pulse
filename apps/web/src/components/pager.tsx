import { useSearchParams } from 'react-router';

/** Links to newer and older items. The position is part of the URL, so the back button works. */
export function Pager({ nextCursor }: { nextCursor: string | null }) {
  const [parameters, setParameters] = useSearchParams();
  const isFirstPage = !parameters.has('cursor');
  if (isFirstPage && nextCursor === null) return null;

  function goTo(cursor: string | null) {
    setParameters((current) => {
      if (cursor === null) current.delete('cursor');
      else current.set('cursor', cursor);
      return current;
    });
  }

  return (
    <div className="pager">
      <button disabled={isFirstPage} onClick={() => goTo(null)}>
        Newest
      </button>
      <button disabled={nextCursor === null} onClick={() => goTo(nextCursor)}>
        Older
      </button>
    </div>
  );
}
