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
