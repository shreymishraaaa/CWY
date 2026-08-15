// Shown after a 3rd wrong attempt (PINK). Encouraging, never punitive.
import { motion } from 'framer-motion';
import { ScaffoldIcon } from '@/components/exam/icons';

export function ScaffoldReveal({ onContinue }: { onContinue: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl bg-pink-50 p-6 text-center">
      <motion.div
        initial={{ scale: 0.6, rotate: -8, opacity: 0 }}
        animate={{ scale: 1, rotate: 0, opacity: 1 }}
        transition={{ duration: 0.3, ease: 'easeOut' }}
        style={{ color: 'var(--bin-pink-text)' }}
      >
        <ScaffoldIcon className="h-12 w-12" />
      </motion.div>
      <p className="text-lg font-bold text-slate-900">We'll get there!</p>
      <p className="max-w-xs text-sm text-slate-600">
        Your scaffold path is ready. It breaks this concept into smaller steps and unlocks right
        after you submit your paper.
      </p>
      <button
        type="button"
        onClick={onContinue}
        className="mt-2 rounded-xl bg-slate-900 px-5 py-2.5 font-semibold text-white transition hover:bg-slate-800"
      >
        Back to questions
      </button>
    </div>
  );
}
