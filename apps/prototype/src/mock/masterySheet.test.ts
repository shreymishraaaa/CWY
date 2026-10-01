/**
 * The sheet's footer is the part that drifts.
 *
 * Average, Marks waiting and the band counts are all second readings of the same
 * rows, and a demo where the totals disagree with the grid above them is worse
 * than no demo — it is the one thing a viewer checks by hand.
 */
import { describe, expect, it } from 'vitest';
import { buildMasterySheet, listMasterySheets } from '~/mock/masterySheet';
import { BIN_ORDER, REFERENCE_PAPER, studentPaperId, subtopicById } from '~/mock/data';

const spId = studentPaperId('user_school_student', REFERENCE_PAPER.id);

describe('buildMasterySheet', () => {
  it('names the student from the roster, with their section', () => {
    const sheet = buildMasterySheet(spId)!;
    expect(sheet.header.studentName).toBe('Ishaan Nair');
    expect(sheet.header.gradeSection).toBe('Grade 10 · A');
    expect(sheet.header.subject).toBe('Mathematics');
    expect(sheet.rows).toHaveLength(REFERENCE_PAPER.questionIds.length);
  });

  it('totals the same rows the grid draws', () => {
    const sheet = buildMasterySheet(spId)!;
    const earned = sheet.rows.reduce((s, r) => s + r.marksObtained, 0);
    const possible = sheet.rows.reduce((s, r) => s + r.maxMarks, 0);

    expect(sheet.header.totalEarned).toBe(earned);
    expect(sheet.header.totalPossible).toBe(possible);
    expect(sheet.footer.marksWaiting).toBe(possible - earned);
    expect(sheet.footer.average).toBe(Math.round((earned / possible) * 100));
    expect(BIN_ORDER.reduce((s, b) => s + sheet.binCounts[b], 0)).toBe(sheet.rows.length);
  });

  it('orders rows Green first, serial within a band', () => {
    const rank = buildMasterySheet(spId)!.rows.map((r) => BIN_ORDER.indexOf(r.bin));
    expect([...rank].sort((a, b) => a - b)).toEqual(rank);
  });

  it('has no error to analyse on a full-marks question', () => {
    for (const row of buildMasterySheet(spId)!.rows) {
      expect(row.commonError === null).toBe(row.marksObtained === row.maxMarks);
    }
  });

  it("keeps the rest of the class out of a child's own sheet", () => {
    // Every Orange and Pink row used to read "18 students slip here", in the
    // Common error analysis cell and again in the drawer. That is a cohort
    // count on a student's own report — the comparison the client ruled out.
    // It cannot come back behind a prop either: this sheet IS the teacher's
    // one-student view, and a second mode is how the two documents drift.
    for (const row of buildMasterySheet(spId)!.rows) {
      expect(Object.keys(row)).not.toContain('commonErrorFrequency');
    }
  });

  it('carries a resolvable sub-topic id on every row', () => {
    // The drawer's tutor panel and its "rebuild from the basics" link are both
    // scoped by sub-topic. A missing id sends the link to /learn/basics/undefined
    // and makes the tutor 400 — neither shows up until someone opens a row.
    for (const row of buildMasterySheet(spId)!.rows) {
      expect(subtopicById.has(row.subtopicId)).toBe(true);
    }
  });

  it('has no sheet for a session nobody sat', () => {
    expect(buildMasterySheet('sp_live_nobody__paper_nope')).toBeNull();
  });
});

describe('listMasterySheets', () => {
  const sheets = listMasterySheets('user_school_student');

  it('lists papers newest first, so the picker opens on the latest', () => {
    const dates = sheets.map((s) => s.date);
    expect([...dates].sort((a, b) => b.localeCompare(a))).toEqual(dates);
  });

  it('names every paper — the one thing a picker has to show', () => {
    expect(sheets.length).toBeGreaterThan(0);
    for (const s of sheets) {
      expect(s.title).toBeTruthy();
      expect(s.subject).toBeTruthy();
      expect(s.percentage).toBeGreaterThanOrEqual(0);
      expect(s.percentage).toBeLessThanOrEqual(100);
    }
  });

  it('agrees with the sheet each entry opens', () => {
    for (const option of sheets.slice(0, 5)) {
      const sheet = buildMasterySheet(option.studentPaperId)!;
      expect(sheet.header.paperTitle).toBe(option.title);
      expect(sheet.header.subject).toBe(option.subject);
      expect(sheet.footer.average).toBe(option.percentage);
      expect(sheet.binCounts).toEqual(option.binCounts);
    }
  });
});
