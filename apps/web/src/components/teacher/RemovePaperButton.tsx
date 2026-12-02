// TEMPORARY — "Remove" on a row of My papers, asked for while papers are being
// tried out (December 2026), to be taken away later. It is this file, the API's
// `teacherPaperRemoval.ts`, and their one use and one mount line: removing the
// feature is deleting the two files and those two lines.
//
// A paper never published is deleted. A published one is withdrawn: students
// can no longer start it, and what they have already done — reports, marks,
// review cards — stays. The confirmation says which before anything happens.
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiDelete, apiErrorMessage } from '@/lib/api';
import type { CustomPaperStatus } from '@/types';

export function RemovePaperButton({
  id,
  title,
  status,
}: {
  /** The My papers row's id: an upload's, or a published paper's with no upload. */
  id: string;
  title: string;
  status: CustomPaperStatus;
}) {
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: () => apiDelete<{ removed: true; withdrawn: boolean }>(`/teacher/papers/${id}`),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['teacher-papers'] });
      void queryClient.invalidateQueries({ queryKey: ['custom-papers'] });
    },
    onError: (err) => window.alert(apiErrorMessage(err)),
  });

  // Mid-publish there is nothing safe to remove yet; the row settles in a moment.
  if (status === 'publishing') return null;

  const published = status === 'published';
  const confirm = () => {
    const message = published
      ? `Remove “${title}”?\n\nIt will be withdrawn: students can no longer start it, and it leaves your list. What students have already done — their reports, marks and review cards — stays.`
      : `Remove “${title}”?\n\nThis upload will be deleted. This cannot be undone.`;
    if (window.confirm(message)) remove.mutate();
  };

  return (
    <button
      onClick={confirm}
      disabled={remove.isPending}
      className="text-red-700 hover:underline disabled:opacity-50"
    >
      {remove.isPending ? 'Removing…' : 'Remove'}
    </button>
  );
}
