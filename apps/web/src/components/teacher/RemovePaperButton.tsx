import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiDelete, apiErrorMessage } from '@/lib/api';
import type { CustomPaperStatus } from '@/types';

export function RemovePaperButton({
  id,
  title,
  status,
}: {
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
