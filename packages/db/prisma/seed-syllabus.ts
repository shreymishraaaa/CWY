/**
 * `pnpm db:seed:syllabus` — the curriculum tree and nothing else.
 *
 * For an installation people already use (staging, production): it adds every
 * subject's units, topics and sub-topics, and offers each new topic to the
 * schools that follow its board·grade. It never deletes, and it does not touch
 * questions, papers, workspaces or anyone's work. The full `pnpm db:seed` also
 * re-creates the bundled Mathematics questions, and deleting a question takes
 * every student's result and review card on it with it — not something to run
 * against students' history to deliver a syllabus. Safe to run again: a second
 * run creates nothing.
 */
import { prisma } from '../src/index';
import { seedYear, syncEverySubject } from './syllabus/sync';

async function main(): Promise<void> {
  const year = await seedYear(prisma);
  console.log(`Writing the syllabus of every subject into ${year.label}…`);
  const tree = await syncEverySubject(prisma, year);
  console.log(
    `Done. ${tree.subjects} subjects, ${tree.units} units, ${tree.chapters} topics, ` +
      `${tree.subtopics} sub-topics; ${tree.offered} new topic offering(s) to schools.`,
  );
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
