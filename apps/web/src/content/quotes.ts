// Growth-mindset quote library for the dashboard sticky note. Original, concise,
// board-exam-oriented microcopy. Each quote is tagged with tones so the engine
// can match the message to where the student is right now.

export type QuoteTone =
  | 'start'        // low / no streak — gentle invitation
  | 'growth'       // growth mindset
  | 'mistakes'     // learning from errors
  | 'consistency'  // daily habit
  | 'practice'     // deliberate practice
  | 'resilience'   // keep going
  | 'improvement'  // self-improvement
  | 'confidence'   // confidence through effort
  | 'exam';        // board preparation

export interface Quote {
  text: string;
  tones: QuoteTone[];
}

export const QUOTES: Quote[] = [
  // ── Growth mindset ──
  { text: 'You haven’t failed — you’ve found one more way that needs another look.', tones: ['growth', 'mistakes'] },
  { text: '“I can’t do this” is just missing one word: “yet.”', tones: ['growth', 'start'] },
  { text: 'Your brain grows most at the edge of what feels hard.', tones: ['growth', 'practice'] },
  { text: 'Smart isn’t something you are — it’s something you build, question by question.', tones: ['growth', 'confidence'] },
  { text: 'Every expert was once a beginner who refused to quit.', tones: ['growth', 'resilience'] },
  { text: 'Difficulty is not a wall. It’s the gym where understanding gets stronger.', tones: ['growth', 'practice'] },
  { text: 'Comparing today’s you to yesterday’s you is the only race that matters.', tones: ['growth', 'improvement'] },
  { text: 'A challenge means you’re about to learn something you didn’t have before.', tones: ['growth'] },
  { text: 'Talent sets the floor. Effort sets the ceiling.', tones: ['growth', 'practice'] },
  { text: 'The goal isn’t to look clever. It’s to become capable.', tones: ['growth', 'improvement'] },
  { text: 'Confusion is the feeling of your understanding rearranging itself.', tones: ['growth', 'mistakes'] },
  { text: 'You are not “bad at maths.” You’re early in the practice.', tones: ['growth', 'start'] },

  // ── Learning from mistakes ──
  { text: 'A wrong answer is a map — it shows exactly where to dig next.', tones: ['mistakes', 'growth'] },
  { text: 'Mistakes aren’t the opposite of learning. They’re the method.', tones: ['mistakes'] },
  { text: 'Miss it now in practice so you nail it in the exam.', tones: ['mistakes', 'exam'] },
  { text: 'The error you understand today is a mark you keep tomorrow.', tones: ['mistakes', 'exam'] },
  { text: 'Don’t erase the mistake — read it. It’s trying to teach you.', tones: ['mistakes'] },
  { text: 'Top scorers aren’t mistake-free. They’re just relentless about fixing them.', tones: ['mistakes', 'resilience'] },
  { text: 'Every red mark is a future green concept in disguise.', tones: ['mistakes', 'improvement'] },
  { text: 'The fastest way to mastery is a well-examined wrong answer.', tones: ['mistakes', 'practice'] },
  { text: 'You only truly lose the question you refuse to review.', tones: ['mistakes', 'resilience'] },
  { text: 'Getting it wrong twice means you’re narrowing in, not falling behind.', tones: ['mistakes', 'resilience'] },

  // ── Consistency / daily habit ──
  { text: 'A little every day beats a lot once in a while.', tones: ['consistency'] },
  { text: 'Streaks are just self-respect, repeated.', tones: ['consistency', 'confidence'] },
  { text: 'Show up today. Future-you is taking the exam on today’s habits.', tones: ['consistency', 'exam'] },
  { text: 'You don’t have to be extreme. You have to be consistent.', tones: ['consistency'] },
  { text: 'Small daily sets quietly become a syllabus mastered.', tones: ['consistency', 'exam'] },
  { text: 'Momentum is built one ordinary, on-time day at a time.', tones: ['consistency'] },
  { text: 'Miss a day, not two. Protect the chain.', tones: ['consistency', 'resilience'] },
  { text: 'The habit is the win. The marks are the receipt.', tones: ['consistency', 'confidence'] },
  { text: 'Ten focused minutes today outranks two “someday” hours.', tones: ['consistency', 'practice'] },
  { text: 'Consistency turns “I’m trying” into “I’ve got this.”', tones: ['consistency', 'confidence'] },

  // ── Deliberate practice ──
  { text: 'Practice the questions that scare you, not the ones that flatter you.', tones: ['practice', 'growth'] },
  { text: 'Easy practice feels nice. Hard practice changes your grade.', tones: ['practice'] },
  { text: 'Repetition with attention is how a method becomes a reflex.', tones: ['practice'] },
  { text: 'Don’t just do more questions — do your weak questions again.', tones: ['practice', 'improvement'] },
  { text: 'Quality reps beat endless reps. Aim, then fire.', tones: ['practice'] },
  { text: 'Drill the concept, not the panic. Method first, speed later.', tones: ['practice', 'exam'] },
  { text: 'The question you avoid is usually the one worth the most marks.', tones: ['practice', 'exam'] },
  { text: 'Spaced review is how short-term effort becomes long-term memory.', tones: ['practice', 'consistency'] },
  { text: 'Mastery is boring on purpose: same step, done right, until it’s easy.', tones: ['practice'] },
  { text: 'Train like the paper: mixed topics, real timing, honest attempts.', tones: ['practice', 'exam'] },

  // ── Resilience ──
  { text: 'Closer than you think. Keep going.', tones: ['resilience'] },
  { text: 'Falling down isn’t failure. Staying down is.', tones: ['resilience', 'mistakes'] },
  { text: 'The dip before the breakthrough always feels like quitting time. Don’t.', tones: ['resilience'] },
  { text: 'You’ve solved hard things before. This is just the next one.', tones: ['resilience', 'confidence'] },
  { text: 'One more attempt is how nearly every comeback starts.', tones: ['resilience'] },
  { text: 'Tough chapter today, strong chapter by exam day.', tones: ['resilience', 'exam'] },
  { text: 'Pressure is just energy waiting for a plan. Make the plan.', tones: ['resilience', 'exam'] },
  { text: 'When it’s hard, you’re not failing — you’re leveling up.', tones: ['resilience', 'growth'] },
  { text: 'Rest if you must, but don’t stop. Tomorrow’s set is waiting.', tones: ['resilience', 'consistency'] },
  { text: 'Grit isn’t never struggling. It’s returning after you do.', tones: ['resilience'] },

  // ── Self-improvement ──
  { text: 'Beat your last attempt. That’s the whole game.', tones: ['improvement'] },
  { text: 'Better than yesterday is good enough for today.', tones: ['improvement', 'growth'] },
  { text: 'Turn one Orange into Green and the week already counts.', tones: ['improvement'] },
  { text: 'Progress hides in small wins. Stack them.', tones: ['improvement', 'consistency'] },
  { text: 'You’re not behind. You’re building, in order.', tones: ['improvement', 'start'] },
  { text: 'Fix one weak spot fully — it’s worth more than five half-known ones.', tones: ['improvement', 'practice'] },
  { text: 'Growth you can see today is proof the plan is working.', tones: ['improvement', 'confidence'] },
  { text: 'Every concept you upgrade makes the next one easier.', tones: ['improvement'] },

  // ── Confidence through effort ──
  { text: 'Confidence isn’t a feeling you wait for — it’s a result you earn.', tones: ['confidence', 'practice'] },
  { text: 'Walk into the exam having already beaten the hard questions in practice.', tones: ['confidence', 'exam'] },
  { text: 'Preparation is the quiet kind of courage.', tones: ['confidence', 'exam'] },
  { text: 'You trust what you’ve practised. So practise the scary parts.', tones: ['confidence', 'practice'] },
  { text: 'Calm in the exam is built in the days before it.', tones: ['confidence', 'exam'] },
  { text: 'Earned confidence doesn’t shake when the paper gets hard.', tones: ['confidence', 'resilience'] },
  { text: 'Believe in the work, and belief in yourself follows.', tones: ['confidence'] },
  { text: 'The prepared mind isn’t lucky. It’s ready.', tones: ['confidence', 'exam'] },

  // ── Board exam preparation ──
  { text: 'Boards reward steady revision, not last-night heroics.', tones: ['exam', 'consistency'] },
  { text: 'Every past paper you sit makes the real one feel familiar.', tones: ['exam', 'practice'] },
  { text: 'Marks live in method steps. Show your working, win the marks.', tones: ['exam'] },
  { text: 'Cover the syllabus in small honest pieces, not one panicked sweep.', tones: ['exam', 'consistency'] },
  { text: 'Know the marking scheme and you’re half-marked already.', tones: ['exam', 'practice'] },
  { text: 'The exam tests what you practised, not what you meant to.', tones: ['exam', 'practice'] },
  { text: 'Time in the chair now buys calm in the hall later.', tones: ['exam', 'consistency'] },
  { text: 'Weak topics don’t disappear — they wait for the paper. Meet them first.', tones: ['exam', 'improvement'] },
  { text: 'Revise to recall, not just to recognise. Boards ask you to produce.', tones: ['exam', 'practice'] },
  { text: 'Two clean marks a day adds up to a transformed result sheet.', tones: ['exam', 'improvement'] },

  // ── Gentle starts (low/no streak) ──
  { text: 'One small set is all today asks of you.', tones: ['start', 'consistency'] },
  { text: 'Begin badly if you must — just begin.', tones: ['start', 'growth'] },
  { text: 'The hardest rep is the first one. You’re already here.', tones: ['start'] },
  { text: 'Plant one seed today. Gardens start with one.', tones: ['start', 'consistency'] },
  { text: 'You don’t need motivation to start — starting makes the motivation.', tones: ['start', 'resilience'] },
  { text: 'Five minutes counts. Open one question.', tones: ['start', 'practice'] },
  { text: 'Today is a great day to be a beginner again.', tones: ['start', 'growth'] },
  { text: 'Restarting a streak is not starting over — you keep everything you learned.', tones: ['start', 'resilience'] },

  // ── Mixed / universal ──
  { text: 'Effort is the one input you fully control. Spend it well.', tones: ['practice', 'confidence'] },
  { text: 'Focus on the next question, not the whole syllabus.', tones: ['resilience', 'exam'] },
  { text: 'Discipline is choosing what you want most over what you want now.', tones: ['consistency', 'confidence'] },
  { text: 'Learning is not a race against others — it’s a build for yourself.', tones: ['growth', 'improvement'] },
  { text: 'Slow is smooth, smooth is fast. Understand first, speed comes.', tones: ['practice', 'exam'] },
  { text: 'Your future self is built from today’s attempts.', tones: ['consistency', 'growth'] },
  { text: 'Curiosity beats pressure. Ask “why,” not just “what.”', tones: ['growth', 'practice'] },
  { text: 'Hard now, or hard later — early effort is the easier hard.', tones: ['exam', 'consistency'] },
  { text: 'You remember what you struggle to recall. So struggle, then recall.', tones: ['practice', 'mistakes'] },
  { text: 'Win the morning question and the day tends to follow.', tones: ['consistency', 'start'] },
  { text: 'Don’t fear the blank page. Fill it with one honest line.', tones: ['start', 'resilience'] },
  { text: 'Understanding compounds. Today’s concept funds tomorrow’s.', tones: ['growth', 'improvement'] },
  { text: 'Be patient with results, impatient with effort.', tones: ['practice', 'resilience'] },
  { text: 'A focused hour beats a distracted four.', tones: ['practice', 'consistency'] },
  { text: 'Make peace with hard questions — they’re where the marks hide.', tones: ['exam', 'growth'] },
  { text: 'The student who keeps showing up is impossible to stop.', tones: ['consistency', 'resilience'] },
  { text: 'Treat each attempt as data, not a verdict.', tones: ['mistakes', 'growth'] },
  { text: 'You’re one good habit away from a very different result.', tones: ['consistency', 'improvement'] },
  { text: 'Mastered today, automatic by exam day.', tones: ['practice', 'exam'] },
  { text: 'Progress is quiet. Trust it and keep watering.', tones: ['improvement', 'consistency'] },
];
