---
name: add-background-job
description: Add or modify a BullMQ background job, queue, cron or worker consumer. Use when moving work off the request path, adding a scheduled task, changing job payloads, or debugging a job that runs twice or not at all. Covers idempotency, job status rows and SSE delivery.
---

# Add a background job

Durable or expensive work belongs in `apps/worker`. Interactive work — where a
user is waiting on the answer — stays in `apps/api`. Doubt and tutor are
interactive; grading and paper solving are not.

## Procedure

1. **Declare the contract** in `packages/config/src/contracts/jobs.ts`: add the
   queue name to `QUEUE_NAMES` and a Zod payload schema. Export the inferred type.

2. **Add a producer** in `packages/utilities/src/queue/index.ts`. Parse the
   payload before enqueueing and use a **natural key** as the `jobId`:

   ```ts
   const jobId = `${studentPaperId}:${questionId}:${attemptIndex}`;
   ```

   A natural key is the idempotency mechanism. A double-click or a client retry
   then reuses the existing job instead of creating a second one.

3. **Add the consumer** under `apps/worker/src/jobs/` and register it in
   `apps/worker/src/index.ts`:

   ```ts
   register(
     new Worker(
       QUEUE_NAMES.THING,
       tracked(async (job) => {
         job.data = thingJobSchema.parse(job.data);
         return processThing(job);
       }),
       { connection, concurrency: 3 },
     ),
     'thing',
   );
   ```

   - Validate **in place**. Spreading the job (`{ ...job, data }`) loses BullMQ's
     own `attemptsMade` and `opts`, which the processors read.
   - `tracked()` wraps the processor with `Job` row bookkeeping.
   - Choose concurrency deliberately. A paid model call at 16k output tokens
     should be serial; a batch of cheap work can run wider.

4. **Publish an SSE event** if a user is waiting:

   ```ts
   await publishExamEvent({ studentPaperId, event: 'question-graded', payload });
   ```

   The worker publishes to Redis and every API process relays to its own SSE
   subscribers. Do not try to reach a client from the worker any other way.

5. **Record the job** from the producer side so the polling fallback works:
   `recordJobQueued({ id, type, studentId, studentPaperId })`.

## Idempotency: the rule that matters most

A job can be delivered more than once — a crash, a retry, a duplicate enqueue.
**Every processor must short-circuit on already-done state and return the stored
result.**

The grading processor is the reference implementation. Skipping its check would
be doubly wrong: it re-pays for a model call, and re-running `finalizeAttempt`
resets the task card's SM-2 schedule, silently corrupting the student's review
queue.

Existing natural keys to respect: `Attempt(studentPaperId, questionId,
attemptIndex)`, `QuestionResult(studentPaperId, questionId)`,
`TaskCard(studentId, questionId)`, `PracticeResult(sessionId, questionId)`,
`Homework(paperId, studentId)`, `Notification.dedupeKey`,
`DailyStudyPlan(studentId, dayKey)`, `WeeklySheet(studentId, weekKey)`.

## Crons

Register repeatable jobs in `scheduleRepeatableJobs()`. All schedules run in
`Asia/Kolkata` — these are student-facing nudges, so 18:00 has to mean 18:00 where
the student is.

For anything that messages a person, **claim the dedupe key by inserting the
`Notification` row BEFORE dispatching**. A cron re-tick, a worker retry or a
second worker instance then lose the race on the unique index and skip. This is
what makes it impossible to email the same parent twice for one week.

## Failure handling

Mark a job's terminal state only once BullMQ has exhausted its attempts:

```ts
const attemptsAllowed = job.opts.attempts ?? 1;
if (job.attemptsMade + 1 >= attemptsAllowed) { /* mark failed */ }
```

A premature terminal state makes a client's poller give up on work that is still
going to succeed. `AI_JOB_RETRY` (2 attempts, exponential 5s) is the standard for
anything calling a paid provider.

## Verify

Start the worker and watch it drain:

```bash
pnpm --filter @cwy/worker dev
redis-cli --scan --pattern 'bull:<queue>*'
psql -U postgres -h localhost -d cwy -c 'SELECT id,type,state FROM "Job" ORDER BY "updatedAt" DESC LIMIT 5;'
```

Then confirm the `Job` row reached `completed` and, if it publishes, that an SSE
listener received the event.
