/**
 * Class books, kept across page loads.
 *
 * The demo is a principal adding a book and a student then reading it — two
 * personas, and switching persona is a full navigation, so a shelf held in
 * module memory would be empty by the time the student signs in. Same stand-in
 * for the database as `paperStore.ts`: one localStorage entry, every access
 * guarded, and a private window or the node test runner starts from the seed.
 */
import type { ClassBookDTO } from '@cwy/config/contracts';

const KEY = 'cwy_prototype_books';

export interface StoredBook extends ClassBookDTO {
  /** Which school's shelf — a class id alone is not the whole address. */
  schoolSlug: string;
  /** The key the mock presign issued; the register checks its prefix. */
  s3Key: string;
  removedAt: string | null;
}

/** One book on 10-A's shelf from the start, so the student side is never blank in a demo. */
const SEED: StoredBook[] = [
  {
    id: 'book_seed_maths',
    schoolSlug: 'dps-rkp',
    classroomId: 'class_cbse_10_a',
    title: 'NCERT Mathematics — Class 10',
    fileName: 'ncert-mathematics-class-10.pdf',
    sizeBytes: 18_400_000,
    uploadedBy: 'Rakesh Menon',
    createdAt: '2026-06-02T04:30:00.000Z',
    s3Key: 'prototype/tenants/dps-rkp/books/class_cbse_10_a/seed-maths.pdf',
    removedAt: null,
  },
];

export function readBooks(): StoredBook[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return SEED.map((book) => ({ ...book }));
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as StoredBook[]) : SEED.map((book) => ({ ...book }));
  } catch {
    return SEED.map((book) => ({ ...book }));
  }
}

export function writeBooks(books: StoredBook[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(books));
  } catch {
    // Storage full or blocked: the shelf still works for the rest of this load.
  }
}

/**
 * A one-page PDF naming the book — what "Open" shows for a book whose bytes
 * the mock never kept (the seed, or one uploaded before the last reload).
 * Offsets are computed, so the cross-reference table is valid.
 */
export function placeholderPdf(title: string): Blob {
  const safe = title.replace(/[^\x20-\x7e]/g, '-').replace(/[()\\]/g, '');
  const text = `BT /F1 20 Tf 60 720 Td (${safe}) Tj 0 -32 Td /F1 12 Tf (A class book in the CWY prototype.) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((object, i) => {
    offsets.push(body.length);
    body += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += `${String(offset).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Blob([body], { type: 'application/pdf' });
}
