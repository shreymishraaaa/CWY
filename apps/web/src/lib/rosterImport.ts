import { importStudentRow, type ImportStudentRow } from '@cwy/config/contracts';

export const ROSTER_COLUMNS = ['Name', 'Class code', 'Student ID', 'Password'] as const;

/** CSV and spreadsheet pastes share one parser; malformed rows must never disappear. */
export function parseRoster(text: string): { students: ImportStudentRow[]; errors: string[] } {
  const source = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const students: ImportStudentRow[] = [];
  const errors: string[] = [];
  // A tab outside quotes identifies a spreadsheet paste; commas in its cells are data.
  let delimiter = ',';
  let quoted = false;
  for (const char of source.trimStart()) {
    if (char === '"') quoted = !quoted;
    if (!quoted && char === '\t') delimiter = '\t';
    if (!quoted && char === '\n') break;
  }
  let cells: string[] = [];
  let cell = '';
  let line = 1;
  let rowLine = 1;
  let afterQuote = false;
  let firstRecord = true;
  quoted = false;
  const finishRow = () => {
    cells.push(cell.trim());
    if (cells.some(Boolean)) {
      const header =
        firstRecord &&
        /^(name|student|full name)$/i.test(cells[0]!) &&
        /^class(?: code)?$/i.test(cells[1] ?? '');
      firstRecord = false;
      if (!header) {
        if (cells.length !== ROSTER_COLUMNS.length)
          errors.push(
            `Row ${rowLine}: expected four columns (name, class code, student ID, password).`,
          );
        else {
          const [name, classroomCode, loginId, password] = cells;
          const parsed = importStudentRow.safeParse({ name, classroomCode, loginId, password });
          if (parsed.success) students.push(parsed.data);
          else
            errors.push(
              `Row ${rowLine}: ${String(parsed.error.issues[0]?.path[0] ?? 'value')} — ${parsed.error.issues[0]?.message ?? 'invalid row'}`,
            );
        }
      }
    }
    cells = [];
    cell = '';
    afterQuote = false;
    rowLine = line + 1;
  };
  for (let i = 0; i < source.length; i++) {
    const char = source[i]!;
    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
          afterQuote = true;
        }
      } else cell += char;
    } else if (char === delimiter) {
      cells.push(cell.trim());
      cell = '';
      afterQuote = false;
    } else if (char === '\n') finishRow();
    else if (char === '"' && !cell.trim() && !afterQuote) {
      quoted = true;
      cell = '';
    } else if ((afterQuote && char.trim()) || char === '"') {
      errors.push(
        `Row ${rowLine}: unexpected text or quote after a field. Use double quotes around a field containing separators.`,
      );
      return { students, errors };
    } else cell += char;
    if (char === '\n') line++;
  }
  if (quoted) errors.push(`Row ${rowLine}: a quoted field is not closed.`);
  else finishRow();
  return { students, errors };
}
