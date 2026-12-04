// Practice → Question bank: every question the student may practise, by
// subject · unit · topic · sub-topic — CWY's bank, past board papers, and the
// papers their teachers set for their class. Practising one (or a sub-topic's
// worth) opens a practice sitting on the exam ladder, so it counts to their
// bins and cards. A teacher's paper's questions are listed from the day it is
// set but open only once the student has submitted that paper: the paper and
// its questions are two separate things to do.
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  QUESTION_BANK_PRACTICE_MAX,
  type QuestionBankItemDTO,
  type QuestionBankPracticeResult,
  type QuestionBankSource,
  type QuestionBankSubtopicDTO,
  type QuestionBankTreeDTO,
} from '@cwy/config/contracts';
import { apiErrorMessage, apiGet, apiPost } from '@/lib/api';
import { BinPill, Button, Card, Select, StudentPage, StudentPageHeader } from '@/components/ds';
import type { DsBin } from '@/components/ds';
import { MathText } from '@/components/exam/MathText';
import { QuestionFigure, QuestionFigures } from '@/components/exam/QuestionFigures';
import { QUESTION_TYPE_LABEL } from '@/components/teacher/paper/editorItems';

const SUBTOPIC_PARAM = 's';

function sourceLabel(source: QuestionBankSource): string {
  if (source.kind === 'TEACHER') return `Your teacher’s paper · ${source.paperTitle}`;
  if (source.kind === 'PAST_PAPER') return `Board paper · ${source.years.join(', ')}`;
  return 'CWY question bank';
}

export function QuestionBankPage() {
  const navigate = useNavigate();
  const [search, setSearch] = useSearchParams();
  const selected = search.get(SUBTOPIC_PARAM);
  const [subjectId, setSubjectId] = useState<string | null>(null);
  // On a phone the tree folds away once a sub-topic is open, so its questions
  // are not below a screenful of topics; "Change sub-topic" brings it back.
  const [browsing, setBrowsing] = useState(false);
  const [error, setError] = useState('');

  const tree = useQuery({
    queryKey: ['question-bank', 'tree'],
    queryFn: () => apiGet<QuestionBankTreeDTO>('/question-bank/tree'),
  });
  const subjects = useMemo(() => tree.data?.subjects ?? [], [tree.data]);
  // The subject of the open sub-topic, else the one chosen, else the first.
  const subject =
    subjects.find((s) =>
      s.units.some((u) =>
        u.topics.some((t) => t.subtopics.some((st) => st.subtopicId === selected)),
      ),
    ) ??
    subjects.find((s) => s.subjectId === subjectId) ??
    subjects[0];

  const list = useQuery({
    queryKey: ['question-bank', 'subtopic', selected],
    enabled: Boolean(selected),
    queryFn: () => apiGet<QuestionBankSubtopicDTO>(`/question-bank/subtopics/${selected}`),
  });

  const practise = useMutation({
    mutationFn: (body: { subtopicId: string; questionIds?: string[] }) =>
      apiPost<QuestionBankPracticeResult>('/question-bank/practice', body),
    onSuccess: (result) => navigate(`/exam/${result.studentPaperId}`),
    onError: (err) => setError(apiErrorMessage(err)),
  });

  const choose = (subtopicId: string) => {
    setError('');
    setBrowsing(false);
    setSearch({ [SUBTOPIC_PARAM]: subtopicId }, { replace: true });
  };
  const folded = Boolean(selected) && !browsing;

  const items = list.data?.items ?? [];
  const open = items.filter((item) => !item.locked);

  return (
    <StudentPage>
      <StudentPageHeader
        title="Question bank"
        subtitle="Every question you can practise, by topic and sub-topic — CWY’s bank, past board papers and your teachers’ papers. Practising one counts towards your bins and cards."
      />

      {tree.isPending && <p className="text-sm text-ink-soft">Loading your question bank…</p>}
      {tree.error && <p className="text-sm text-danger">{apiErrorMessage(tree.error)}</p>}
      {tree.data && subjects.length === 0 && (
        <Card>
          <p className="text-sm text-ink-soft">
            There are no questions to practise yet. They appear here as your teachers set papers and
            as CWY adds to the bank.
          </p>
        </Card>
      )}

      {subject && (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,300px)_minmax(0,1fr)]">
          <Card padding="14px 14px">
            {folded && (
              <button
                type="button"
                onClick={() => setBrowsing(true)}
                className="w-full text-left text-sm font-semibold text-forest lg:hidden"
              >
                {list.data
                  ? `${list.data.unitName} › ${list.data.topicName} › ${list.data.name}`
                  : subject.name}{' '}
                · <span className="underline">Change sub-topic</span>
              </button>
            )}
            <div className={`flex-col gap-3 ${folded ? 'hidden lg:flex' : 'flex'}`}>
              {subjects.length > 1 && (
                <Select
                  controlSize="sm"
                  aria-label="Subject"
                  value={subject.subjectId}
                  onChange={(e) => setSubjectId(e.target.value)}
                >
                  {subjects.map((s) => (
                    <option key={s.subjectId} value={s.subjectId}>
                      {s.name} ({s.questionCount})
                    </option>
                  ))}
                </Select>
              )}
              {subjects.length === 1 && (
                <p className="text-sm font-bold text-forest">
                  {subject.name}{' '}
                  <span className="font-normal text-ink-faint">· {subject.questionCount}</span>
                </p>
              )}
              <nav aria-label="Topics" className="flex max-h-[70vh] flex-col gap-3 overflow-y-auto">
                {subject.units.map((unit) => (
                  <div key={unit.unitId}>
                    <p className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
                      {unit.name}
                    </p>
                    {unit.topics.map((topic) => (
                      <details
                        key={topic.topicId}
                        className="mt-1"
                        open={topic.subtopics.some((st) => st.subtopicId === selected)}
                      >
                        <summary className="cursor-pointer py-1 text-sm font-semibold text-ink">
                          {topic.name}{' '}
                          <span className="font-normal text-ink-faint">
                            · {topic.questionCount}
                          </span>
                        </summary>
                        <ul className="ml-2 flex flex-col border-l border-line pl-2">
                          {topic.subtopics.map((st) => {
                            const active = st.subtopicId === selected;
                            return (
                              <li key={st.subtopicId}>
                                <button
                                  type="button"
                                  onClick={() => choose(st.subtopicId)}
                                  aria-current={active ? 'true' : undefined}
                                  className={`flex w-full items-baseline justify-between gap-2 rounded-md px-2 py-1 text-left text-sm ${
                                    active
                                      ? 'bg-paper-sunk font-semibold text-forest'
                                      : 'text-ink-soft hover:bg-paper-sunk'
                                  }`}
                                >
                                  <span className="min-w-0">{st.name}</span>
                                  <span
                                    className="flex-none text-xs text-ink-faint"
                                    data-numeric=""
                                  >
                                    {st.questionCount}
                                  </span>
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      </details>
                    ))}
                  </div>
                ))}
              </nav>
            </div>
          </Card>

          <div className="flex min-w-0 flex-col gap-4">
            {!selected && (
              <Card>
                <p className="text-sm text-ink-soft">
                  Choose a sub-topic to see its questions. Practise one at a time, or all of a
                  sub-topic at once.
                </p>
              </Card>
            )}
            {selected && list.isPending && (
              <p className="text-sm text-ink-soft">Loading questions…</p>
            )}
            {selected && list.error && (
              <p className="text-sm text-danger">{apiErrorMessage(list.error)}</p>
            )}
            {list.data && (
              <>
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs text-ink-faint">
                      {list.data.subjectName} › {list.data.unitName} › {list.data.topicName}
                    </p>
                    <h2 className="text-lg font-bold text-forest">{list.data.name}</h2>
                    <p className="text-xs text-ink-soft">
                      {items.length} question{items.length === 1 ? '' : 's'}
                      {items.length !== open.length ? ` · ${open.length} open to practise` : ''}
                    </p>
                  </div>
                  <Button
                    disabled={open.length === 0 || practise.isPending}
                    onClick={() => practise.mutate({ subtopicId: list.data.subtopicId })}
                  >
                    {practise.isPending && !practise.variables?.questionIds
                      ? 'Starting…'
                      : `Practise all (${Math.min(open.length, QUESTION_BANK_PRACTICE_MAX)})`}
                  </Button>
                </div>
                {error && <p className="text-sm text-danger">{error}</p>}
                {items.map((item, i) => (
                  <BankQuestion
                    key={item.question.id}
                    number={i + 1}
                    item={item}
                    starting={
                      practise.isPending &&
                      practise.variables?.questionIds?.[0] === item.question.id
                    }
                    disabled={practise.isPending}
                    onPractise={() =>
                      practise.mutate({
                        subtopicId: list.data.subtopicId,
                        questionIds: [item.question.id],
                      })
                    }
                    onResume={(studentPaperId) => navigate(`/exam/${studentPaperId}`)}
                  />
                ))}
              </>
            )}
          </div>
        </div>
      )}
    </StudentPage>
  );
}

function BankQuestion({
  number,
  item,
  starting,
  disabled,
  onPractise,
  onResume,
}: {
  number: number;
  item: QuestionBankItemDTO;
  starting: boolean;
  disabled: boolean;
  onPractise: () => void;
  onResume: (studentPaperId: string) => void;
}) {
  const { question } = item;
  const type =
    question.type in QUESTION_TYPE_LABEL
      ? QUESTION_TYPE_LABEL[question.type as keyof typeof QUESTION_TYPE_LABEL]
      : question.type;
  const pictureOf = (idx: number) => question.images?.find((image) => image.option === idx);
  return (
    <Card>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-soft">
          <span className="font-bold text-forest" data-numeric="">
            Q{number}
          </span>
          <span>{sourceLabel(item.source)}</span>
          <span className="text-ink-faint">
            {type} · {question.maxMarks} mark{question.maxMarks === 1 ? '' : 's'}
            {item.difficulty ? ` · ${item.difficulty.toLowerCase()}` : ''}
          </span>
          <span className="ml-auto">
            {item.bin ? (
              <BinPill bin={item.bin.toLowerCase() as DsBin} />
            ) : (
              <span className="text-ink-faint">Not tried yet</span>
            )}
          </span>
        </div>

        <div className="text-ink">
          <MathText>{question.text}</MathText>
          <QuestionFigures images={question.images} />
        </div>

        {question.options && question.options.length > 0 && (
          <ol className="flex flex-col gap-1.5">
            {question.options.map((option, idx) => {
              const picture = pictureOf(idx);
              return (
                <li key={idx} className="flex items-start gap-2 text-sm text-ink">
                  <span className="font-semibold text-ink-soft">
                    {String.fromCharCode(65 + idx)}.
                  </span>
                  <span className="min-w-0">
                    <MathText>{option}</MathText>
                    {picture && (
                      <span className="mt-1 block">
                        <QuestionFigure
                          image={picture}
                          label={`Choice ${String.fromCharCode(65 + idx)}`}
                          className="max-h-32"
                        />
                      </span>
                    )}
                  </span>
                </li>
              );
            })}
          </ol>
        )}

        <div className="flex flex-wrap items-center gap-3">
          {item.resume ? (
            <>
              <Button size="sm" variant="secondary" onClick={() => onResume(item.resume!)}>
                Continue practising
              </Button>
              <p className="text-xs text-ink-soft">{item.locked}</p>
            </>
          ) : item.locked ? (
            <p className="text-xs text-ink-soft">🔒 {item.locked}</p>
          ) : (
            <Button size="sm" variant="secondary" disabled={disabled} onClick={onPractise}>
              {starting ? 'Starting…' : item.bin ? 'Practise again' : 'Practise'}
            </Button>
          )}
        </div>
      </div>
    </Card>
  );
}
