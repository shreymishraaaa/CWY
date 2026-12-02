/**
 * `pnpm db:seed:syllabus` — the curriculum tree and nothing else.
 *
 * For an installation people already use (staging, production): it writes the
 * units, topics and sub-topics of every subject the installation ALREADY HAS,
 * and offers each new topic to the schools that follow its board·grade. It
 * never creates, renames, re-orders or deletes a subject — the list is the
 * operator's (`fill-existing` in syllabus/sync.ts) — and it does not touch
 * questions, papers, workspaces or anyone's work. The full `pnpm db:seed`
 * also re-creates the bundled Mathematics questions, and deleting a question
 * takes every student's result and review card on it with it — not something
 * to run against students' history to deliver a syllabus. Safe to run again:
 * a second run creates nothing.
 */
import { prisma } from '../src/index';
import { seedYear, syncEverySubject } from './syllabus/sync';

async function main(): Promise<void> {
  const year = await seedYear(prisma);
  console.log(`Writing the syllabus of every subject this installation has, into ${year.label}…`);
  const tree = await syncEverySubject(prisma, year, 'fill-existing');
  console.log(
    `Done. ${tree.subjects} subjects, ${tree.units} units, ${tree.chapters} topics, ` +
      `${tree.subtopics} sub-topics; ${tree.offered} new topic offering(s) to schools.`,
  );
  if (tree.notHere.length > 0) {
    console.log(`Written but not on this installation, so left alone: ${tree.notHere.join('; ')}`);
  }
  if (tree.unwritten.length > 0) {
    console.log(`On this installation with no syllabus written: ${tree.unwritten.join('; ')}`);
  }
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (err) => {
    console.error('Syllabus seed failed:', err);
    await prisma.$disconnect();
    process.exit(1);
  });
