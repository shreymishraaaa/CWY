// TEMPORARY — "Remove" on a row of My papers, asked for while papers are being
// tried out (December 2026), to be taken away later. It is this file, the API's
// `teacherPaperRemoval.ts`, and their one use and one mount line: removing the
// feature is deleting the two files and those two lines.
//
// A paper never published is deleted. A published one is withdrawn and leaves
// its students' side entirely — Assigned, their results and reports, its review
// cards (`removedTeacherPaperWhere` in the API) — while nothing is deleted and
// the teacher's analytics keep it. The confirmation says which before anything
// happens.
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
      ? `Remove “${title}”?\n\nIt leaves your list and your students’ dashboards: they can no longer start or reopen it, and its results and review cards disappear from their side. Nothing is deleted — your analytics keep their results.`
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
