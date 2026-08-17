// (d) Typed descriptive answer. React Hook Form + Zod, min 10 chars, live count.
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';

const schema = z.object({
  answer: z.string().trim().min(10, 'Please write at least 10 characters.'),
});
type FormValues = z.infer<typeof schema>;

interface TypedInputProps {
  disabled?: boolean;
  submitting?: boolean;
  onSubmit: (answer: string) => void;
}

export function TypedInput({ disabled, submitting, onSubmit }: TypedInputProps) {
  const {
    register,
    handleSubmit,
    watch,
    formState: { errors, isValid },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    mode: 'onChange',
    defaultValues: { answer: '' },
  });

  const value = watch('answer') ?? '';

  return (
    <form onSubmit={handleSubmit((v) => onSubmit(v.answer.trim()))}>
      <textarea
        {...register('answer')}
        disabled={disabled}
        rows={6}
        placeholder="Write your full working and answer here…"
        className="w-full resize-y rounded-[var(--control-radius)] border border-line p-3 text-ink outline-none transition focus:border-forest focus:ring-2 focus:ring-slate-200 disabled:opacity-60"
        aria-invalid={Boolean(errors.answer)}
      />
      <div className="mt-1 flex items-center justify-between text-xs">
        <span style={{ color: errors.answer ? 'var(--danger)' : undefined }} className={errors.answer ? '' : 'text-slate-400'}>
          {errors.answer?.message ?? 'Show your method for full marks.'}
        </span>
        <span className="text-slate-400">{value.trim().length} chars</span>
      </div>

      <button
        type="submit"
        disabled={disabled || submitting || !isValid}
        className="mt-4 w-full rounded-xl bg-slate-900 px-4 py-3 font-semibold text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-40"
      >
        {submitting ? 'Submitting…' : 'Submit answer'}
      </button>
    </form>
  );
}
