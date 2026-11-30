---
name: work-on-ai
description: Change anything in packages/core/src/ai — prompts, guardrails, the Gemini and OpenAI providers, grading, OCR, doubt, tutor or paper solving. Use when editing a prompt, adjusting model behaviour, adding an AI surface, or debugging a grading result. Covers the verbatim-prompt rule and the parity gate.
---

# Work on the AI surface

Two providers, split by surface: the two student tutors (`tutor.ts` — topic
and Pink-card) run on OpenAI via `providers/openai.ts`, falling back to Gemini
only when OpenAI is unconfigured or out of credit; everything else —
grading, OCR, doubt, paper solve, TEAM/content drafting, common errors and the
video hint (`videoHint.ts`) — runs on Gemini via `providers/gemini.ts`. A new
surface goes on Gemini unless that is decided deliberately. Every AI feature runs through
`packages/core/src/ai`, and every one of them is wrapped by two independent
guardrail layers.

**This is the highest-consequence code in the repository.** It decides marks.
Read `packages/core/src/ai/guardrails.ts` and `grading.ts` before changing
anything here.

## The rule that catches people out

**System prompts are copied verbatim and must not be reworded.**

`guardrails.ts` holds `SYSTEM_PROMPT_FINGERPRINTS` — literal phrases from the
prompts — and Layer 2 uses them to detect a model that has been talked into
disclosing its instructions. Rewording a prompt does not break a test loudly; it
silently disables that check.

The four fingerprints are asserted by `port-parity.test.ts`. If you genuinely need
to change a prompt, update the fingerprints in the same commit and confirm that
test still passes.

## The guardrail sandwich

The order in `gradeAnswer()` is load-bearing:

```text
clamp → Layer 1 (screenInput) → Devanagari check → model → Layer 2 (screenOutput)
```

- **Clamp first.** OCR of a dense scan can be pages of text, and an oversized
  prompt is billed per input token whether or not the provider degrades it.
- **Layer 1 before the model.** A hostile answer then costs nothing.
- **A guardrail trip must NEVER fail a student.** Grading returns
  `isCorrect: null, manualReview: true` with a `guardrail_input` or
  `guardrail_output` flag. An answer that tries to instruct the examiner still
  deserves a human look — and the attempt is now in the audit log.

Per-surface failure modes differ deliberately: grading degrades to manual review,
doubt and tutor return a fixed refusal string, a paper's Layer-1 trip rejects
outright with 422, and its Layer-2 trip is applied **per item** so one poisoned
question cannot discard a 60-question paper.

## Adding or changing a surface

1. Put the prompt in `prompts.ts` with its injection guard. Each surface has its
   own delimiter tag (`<student_answer>`, `<problem>`, `<history>`, `<question>`,
   `<paper_text>`, `<question_content>`, `<teaching_material>`, `<practice_data>`,
   `<mistake_data>`).
   Add every new tag to `tag_injection` in `guardrails.ts`, or a student can
   type its closing tag.
2. Add the Zod response schema **and** the paired JSON Schema in `schemas.ts`.
   They sit adjacent on purpose: the JSON Schema constrains what the model emits,
   the Zod schema is what actually validates it, and a mismatch lets malformed
   output through.
3. Call `generateJson()` from `providers/gemini.ts` (or, for the tutors only,
   `generateOpenAiJson()` from `providers/openai.ts`). Never call an SDK directly —
   the retry ladder, quota classification, timeout and validation live there.
4. Screen the output with `screenOutput()` before returning it.
5. Add tests. Deterministic behaviour gets a test; a model call does not.

## The provider's contract

- 4 attempts, exponential 1/2/4/8s, a per-attempt 60s `AbortSignal.timeout`.
- Quota errors (`PerDay`, `free_tier_requests`, `insufficient_quota`) are **never
  retried** — the quota resets on Google's schedule, so retrying only burns time.
- Transient = 429, 5xx, or unclassifiable.
- Output tokens are always capped. `PAPER_MAX_OUTPUT_TOKENS` is the exception:
  the model's own ceiling, for a full solved paper. `PAPER_BUDGET_MS` bounds
  that paper instead — its solve, retries and tagging together — through the
  call's `deadline`.
- The client is lazy: importing the module never requires a key. A call without
  one throws `GeminiNotConfigured`, which routes surface as a 503.
- The OpenAI provider mirrors this for an interactive surface: 3 attempts at
  1/2s backoff, a 30s per-attempt timeout, the SDK's own retries off, strict
  Structured Outputs, `insufficient_quota` never retried, and `message.refusal`
  returned as a refusal. Both providers' "not configured" and "quota" errors
  extend `AiNotConfigured` / `AiQuotaExhausted` in `providers/errors.ts` — match
  on those in a route.

## The parity gate — do not skip it

```bash
pnpm --filter @cwy/core test
```

Two suites are the acceptance criteria for this whole subsystem, ported from the
retired Python service:

- **`guardrails.test.ts`** — 23 attack payloads must trip, 24 benign inputs must
  not. The benign half matters as much: a false positive sends a real student to
  manual review. It includes traps like *"The nervous system carries
  instructions…"* and *"Q4. Solve for x. (5 marks) Do not use a calculator."*
- **`sm2.test.ts`** — the scheduler's golden values. SM-2 previously existed twice
  in two languages with tests on only one copy.

If you change a regex, run these first and read the failures before adjusting
anything.

## SM-2 details that are easy to get wrong

- The interval uses the **new** ease factor, not the old one.
- A failed recall resets the review count **but still lowers** the ease factor.
- `computeInterval` recompounds from 6 on every call rather than storing the
  previous interval, so a changed EF retroactively reshapes the ladder. That is
  original behaviour, preserved deliberately.

## Known behavioural divergence

**Scan OCR is not equivalent to the retired pipeline.** Google Cloud Vision's mean
per-word confidence has no Gemini equivalent, so the model self-reports a
`scanConfidence` score, held to `MIN_SCAN_CONFIDENCE` (0.8) in `grading.ts`.
Different measurement, so a different set of scans routes to manual review. The
same call returns the transcript the student and teacher are shown, copied by
`TRANSCRIPTION_RULES` (shared with the handwriting reader), and its words are
screened like a typed answer's once they are known. If grading behaviour on scans
looks off, start here — it is documented in `ocr.ts` and `docs/MIGRATION.md`.
