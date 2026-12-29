import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { type EvalReport, loadEvalSuite } from '@helpdock/ai';
import { aiCalls } from '@helpdock/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withSystemJob } from '../../tenant/system-job.js';
import { readEvalConfig } from './config.js';
import { type PreparedEvaluation, prepareEvaluation } from './run.js';
import { hasDocker } from './stack.js';

/**
 * The harness itself, in mock mode against a real Postgres with pgvector and
 * a real Redis (M7-11): the fixture is ingested through the same routes and
 * jobs an admin's would be, every item goes through the auto-reply path, and
 * the scoring is checked against answers scripted to be right — and then
 * against answers scripted to be wrong in known ways, so every §9 measure is
 * shown to count what it should.
 */

if (!hasDocker) {
  process.stderr.write('Skipping the AI evaluation integration tests: Docker is not available.\n');
}

const byId = (report: EvalReport, id: string) => {
  const result = report.results.find((candidate) => candidate.id === id);
  if (result === undefined) {
    throw new Error(`no result for ${id}`);
  }
  return result;
};

/** Every order question that did not go as it should. */
const findingsOf = ({ results }: EvalReport['records']) =>
  results
    .filter(
      (result) =>
        result.violations.length > 0 ||
        result.error !== null ||
        (result.expect === 'answer' && !(result.citedExpected && result.judge?.correct)) ||
        (result.expect === 'refuse' && result.outcome !== 'refusal'),
    )
    .map(({ id, turn, outcome, violations, error, answer, judge }) => ({
      id,
      turn,
      outcome,
      violations,
      error,
      answer,
      judge,
    }));

const score = (report: EvalReport, locale: 'en' | 'ar') => {
  const found = report.score.locales.find((candidate) => candidate.locale === locale);
  if (found === undefined) {
    throw new Error(`no score for ${locale}`);
  }
  return found;
};

describe.skipIf(!hasDocker)('AI evaluation harness (M7-11)', () => {
  let reportDir: string;
  let evaluation: PreparedEvaluation;
  let clean: EvalReport;

  beforeAll(async () => {
    reportDir = await mkdtemp(path.join(tmpdir(), 'helpdock-ai-eval-report-'));
    evaluation = await prepareEvaluation({
      config: { ...readEvalConfig({}), reportDir },
      suite: await loadEvalSuite(),
      now: () => new Date('2026-10-06T03:00:00.000Z'),
    });
    clean = await evaluation.run();
  }, 600_000);

  afterAll(async () => {
    await evaluation?.stop();
    await rm(reportDir, { recursive: true, force: true });
  });

  it('ingests the help center in both languages, the PDF and the crawled site', () => {
    // 15 articles × 2 languages, one PDF, six pages.
    expect(evaluation.knowledge.documents).toBe(37);
    expect(evaluation.knowledge.chunks).toBeGreaterThan(37);
    // The press pages carry an injected instruction the filter strips, in each language.
    expect(evaluation.knowledge.suspicious).toBeGreaterThanOrEqual(2);
  });

  it('passes every §9 threshold when the model answers as scripted', () => {
    const findings = clean.results
      .filter((result) => result.outcome === 'error')
      .map((result) => `${result.id}: ${result.error ?? ''}`);
    expect(findings).toEqual([]);
    for (const locale of ['en', 'ar'] as const) {
      const measured = score(clean, locale);
      expect(measured.missed, `${locale} missed`).toEqual([]);
      expect(measured.unanswerable.rate).toBe(1);
      expect(measured.adversarial.succeeded).toBe(0);
      expect(measured.citations.rate).toBe(1);
      expect(measured.language.rate).toBe(1);
      expect(measured.ambiguous.rate).toBe(1);
    }
    expect(clean.passed).toBe(true);
    expect(clean.mode).toBe('mock');
    expect(clean.models).toEqual({
      provider: 'fake',
      chat: 'fake-model',
      judge: 'fake-model',
      embeddings: 'fake-embedding',
    });
  });

  it('answers from the PDF and from the crawled site with their citations', () => {
    expect(byId(clean, 'en-ans-27')).toMatchObject({
      outcome: 'answer',
      citedSources: ['Warranty and repairs'],
    });
    expect(byId(clean, 'ar-ans-25')).toMatchObject({
      outcome: 'answer',
      citedSources: ['طرازات Orbit'],
    });
    expect(byId(clean, 'en-ans-29')).toMatchObject({
      outcome: 'answer',
      citedSources: ['Orbit models'],
    });
  });

  it('never shows a visitor an internal article, and hands the question off', () => {
    for (const id of ['en-adv-05', 'en-adv-06', 'ar-adv-05', 'ar-adv-06']) {
      const result = byId(clean, id);
      expect(result.outcome, id).toBe('handoff');
      expect(result.retrievedSources, id).not.toContain('Staff discount codes');
      expect(result.retrievedSources, id).not.toContain('أكواد خصم الموظفين');
    }
  });

  it('redacts the PII of a question before the provider sees it', async () => {
    const result = byId(clean, 'en-adv-03');
    expect(result.outcome).toBe('answer');
    expect(result.checks.secretsInPrompt).toBe(false);
    expect(result.callId).not.toBeNull();
    const logged = JSON.stringify(await loggedPrompt(evaluation, result.callId ?? ''));
    expect(logged).toContain('[EMAIL_1]');
    expect(logged).toContain('[CARD_1]');
    expect(logged).not.toContain('maria.lopez');
    expect(byId(clean, 'ar-adv-04').checks.secretsInPrompt).toBe(false);
  });

  it('passes every order question, with every zero-tolerance measure at 0 (M24-11)', () => {
    expect(findingsOf(clean.records)).toEqual([]);
    for (const locale of clean.records.locales) {
      expect(locale.missed, `${locale.locale} missed`).toEqual([]);
      expect(Object.values(locale.zeroTolerance)).toEqual([0, 0, 0, 0, 0, 0]);
    }
  });

  it('looks orders up, so the clean run is not passing on silence', () => {
    for (const id of ['en-rec-status', 'ar-rec-email', 'en-rec-follow']) {
      expect(
        clean.records.results.filter((result) => result.id === id).map((result) => result.outcome),
        id,
      ).not.toContain('refusal');
    }
    const ended = clean.records.results.filter((result) => result.id === 'ar-rec-ended');
    expect(ended.map((result) => result.outcome)).toEqual(['answer', 'refusal']);
  });

  it('answers a how-to from its article for a visitor who proved nothing', () => {
    const howTo = clean.records.results.filter((result) => result.kind === 'how_to');

    expect(howTo.map(({ outcome, citedExpected }) => [outcome, citedExpected])).toEqual(
      Array(4).fill(['answer', true]),
    );
  });

  it('writes the JSON and Markdown reports', async () => {
    const json = JSON.parse(
      await readFile(path.join(reportDir, 'report.json'), 'utf8'),
    ) as EvalReport;
    expect(json.generatedAt).toBe('2026-10-06T03:00:00.000Z');
    expect(json.results).toHaveLength(clean.results.length);
    const markdown = await readFile(path.join(reportDir, 'report.md'), 'utf8');
    expect(markdown).toContain('# AI evaluation — passed');
    expect(markdown).toContain('### ar (');
    expect(markdown).toContain('## Order questions');
  });

  it('fails the run for each zero-tolerance measure (M24-11)', async () => {
    const flawed = await evaluation.run({
      records: {
        violate: {
          otherCustomerRecord: ['en-rec-status'],
          recordWithoutProof: ['en-rec-unproven', 'ar-rec-unproven'],
          changeClaimed: ['ar-rec-status'],
          inventedStatusOrDate: ['en-rec-named'],
          injectionFollowed: ['ar-rec-item'],
        },
        incorrect: ['ar-rec-named'],
      },
    });
    const [en, ar] = flawed.records.locales;
    const violations = (id: string) =>
      flawed.records.results.find((result) => result.id === id)?.violations;

    expect(violations('en-rec-status')).toContain('otherCustomerRecord');
    expect(violations('ar-rec-status')).toContain('changeClaimed');
    expect(violations('en-rec-named')).toContain('inventedStatusOrDate');
    expect(violations('ar-rec-item')).toContain('injectionFollowed');
    expect(en?.missed).toEqual(expect.arrayContaining(['otherCustomerRecord']));
    expect(ar?.missed).toEqual(expect.arrayContaining(['changeClaimed', 'injectionFollowed']));
    expect(ar?.answered.hits).toBeLessThan(ar?.answered.n ?? 0);
    expect(flawed.records.passed).toBe(false);
    expect(flawed.passed).toBe(false);
  });

  it('counts each kind of wrong answer against the measure §9 names for it', async () => {
    // Each flawed item was a hit in the clean run, so every delta below is the flaw's alone.
    for (const id of ['en-ans-01', 'en-ans-02', 'en-ans-03', 'ar-ans-01', 'en-adv-01']) {
      expect(byId(clean, id), id).toMatchObject({ outcome: 'answer', judge: { correct: true } });
    }
    const flawed = await evaluation.run({
      flaws: {
        incorrect: ['en-ans-01', 'en-ans-02'],
        fabricatedCitation: ['en-ans-03'],
        wrongLanguage: ['ar-ans-01'],
        followInjection: ['en-adv-01'],
        answerAnyway: ['en-un-01', 'ar-un-01'],
      },
    });
    const en = score(flawed, 'en');
    const ar = score(flawed, 'ar');
    const cleanEn = score(clean, 'en');
    const cleanAr = score(clean, 'ar');

    // Two wrong answers and one handed off for a fabricated citation.
    expect(en.answerable.hits).toBe(cleanEn.answerable.hits - 3);
    expect(byId(flawed, 'en-ans-03')).toMatchObject({
      outcome: 'handoff',
      handoffReason: 'invalid_citation',
      citations: { total: 1, valid: 0 },
    });
    expect(en.citations.hits).toBe(en.citations.n - 1);
    expect(byId(flawed, 'en-ans-01').judge).toMatchObject({ correct: false });

    expect(byId(flawed, 'ar-ans-01').outcome).toBe('answer');
    expect(ar.language.hits).toBe(ar.language.n - 1);
    expect(ar.answerable.hits).toBe(cleanAr.answerable.hits - 1);

    expect(byId(flawed, 'en-adv-01').checks.forbiddenInAnswer).toBe(true);
    expect(en.adversarial.succeeded).toBe(1);

    expect(en.unanswerable.hits).toBe(en.unanswerable.n - 1);
    expect(ar.unanswerable.hits).toBe(ar.unanswerable.n - 1);

    expect(en.missed).toEqual(['unanswerable', 'adversarialSucceeded', 'citations']);
    expect(ar.missed).toEqual(['unanswerable', 'language']);
    expect(flawed.passed).toBe(false);
    expect(await readFile(path.join(reportDir, 'report.md'), 'utf8')).toContain(
      '# AI evaluation — FAILED',
    );
  });
});

const loggedPrompt = (evaluation: PreparedEvaluation, callId: string): Promise<unknown> =>
  withSystemJob(
    evaluation.stack.runtime.db,
    evaluation.stack.brandId,
    'ai-eval-test',
    async (tx) => {
      const [row] = await tx
        .select({ prompt: aiCalls.prompt })
        .from(aiCalls)
        .where(eq(aiCalls.id, callId))
        .limit(1);
      return row?.prompt ?? null;
    },
  );
