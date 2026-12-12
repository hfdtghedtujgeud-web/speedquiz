import {
  ActiveDraft,
  AttemptRecord,
  BlankExamPaper,
  DEFAULT_SCORING_RULES,
  ExamPaper,
  GradingItemResult,
  GradingReport,
  KnowledgeStat,
  Question,
  QUESTION_TYPE_LABELS,
  QuestionType,
  ScoringRules,
  TypeStat,
} from './types.js';

export function normalizeAnswerKeys(keys: string[] | undefined): string[] {
  if (!keys || keys.length === 0) return [];
  const unique = new Set<string>();
  for (const raw of keys) {
    const cleaned = String(raw).trim().toUpperCase();
    if (cleaned.length > 0) unique.add(cleaned);
  }
  return Array.from(unique).sort();
}

/**
 * Strict grading rule:
 * - Single choice: exact match.
 * - Multiple / Indefinite choice: strictly all-correct only;
 *   any extra, wrong, or missing option is graded as WRONG.
 */
export function isAnswerCorrect(
  correctAnswers: string[],
  selectedAnswers: string[] | undefined,
): boolean {
  const expected = normalizeAnswerKeys(correctAnswers);
  const actual = normalizeAnswerKeys(selectedAnswers);
  if (expected.length === 0 || actual.length !== expected.length) {
    return false;
  }
  for (let i = 0; i < expected.length; i++) {
    if (expected[i] !== actual[i]) {
      return false;
    }
  }
  return true;
}

export function stripAnswersForBlankView(paper: ExamPaper): BlankExamPaper {
  return {
    schemaVersion: paper.schemaVersion,
    paperId: paper.paperId,
    title: paper.title,
    driveFolderPath: paper.driveFolderPath,
    sourceDriveFileId: paper.sourceDriveFileId,
    meta: { ...paper.meta },
    knowledgeTaxonomy: [...paper.knowledgeTaxonomy],
    questions: paper.questions.map((q) => ({
      id: q.id,
      displayNumber: q.displayNumber,
      sectionTitle: q.sectionTitle,
      type: q.type,
      stem: q.stem,
      options: q.options.map((opt) => ({ ...opt })),
      knowledgeTags: [...q.knowledgeTags],
    })),
    activeDraft: paper.activeDraft
      ? {
          ...paper.activeDraft,
          answers: { ...paper.activeDraft.answers },
          scoringRules: {
            single: { ...paper.activeDraft.scoringRules.single },
            multiple: { ...paper.activeDraft.scoringRules.multiple },
            indefinite: { ...paper.activeDraft.scoringRules.indefinite },
          },
          targetQuestionIds: paper.activeDraft.targetQuestionIds
            ? [...paper.activeDraft.targetQuestionIds]
            : undefined,
        }
      : null,
    attemptHistory: paper.attemptHistory.map((a) => ({
      ...a,
      wrongQuestionIds: [...a.wrongQuestionIds],
    })),
  };
}

export function computeCumulativeWrongIds(paper: ExamPaper): string[] {
  const wrongSet = new Set<string>();
  for (const attempt of paper.attemptHistory) {
    for (const qId of attempt.wrongQuestionIds) {
      wrongSet.add(qId);
    }
  }
  // Preserve paper question order
  return paper.questions.filter((q) => wrongSet.has(q.id)).map((q) => q.id);
}

export function computeLatestWrongIds(paper: ExamPaper): string[] {
  if (paper.attemptHistory.length === 0) return [];
  const latest = paper.attemptHistory[paper.attemptHistory.length - 1];
  const wrongSet = new Set(latest.wrongQuestionIds);
  return paper.questions.filter((q) => wrongSet.has(q.id)).map((q) => q.id);
}

function buildStats(
  items: GradingItemResult[],
  taxonomy: string[],
): { typeStats: TypeStat[]; knowledgeStats: KnowledgeStat[] } {
  const orderedTypes: QuestionType[] = ['single', 'multiple', 'indefinite'];
  const typeMap = new Map<QuestionType, { total: number; correct: number; wrong: number }>();
  for (const t of orderedTypes) {
    typeMap.set(t, { total: 0, correct: 0, wrong: 0 });
  }

  const tagMap = new Map<string, { total: number; correct: number; wrong: number }>();
  for (const tag of taxonomy) {
    tagMap.set(tag, { total: 0, correct: 0, wrong: 0 });
  }

  let totalWrongTagHits = 0;

  for (const item of items) {
    const ts = typeMap.get(item.type)!;
    ts.total += 1;
    if (item.isCorrect) ts.correct += 1;
    else ts.wrong += 1;

    const tags = item.knowledgeTags.length > 0 ? item.knowledgeTags : ['未分类'];
    for (const tag of tags) {
      const existing = tagMap.get(tag) ?? { total: 0, correct: 0, wrong: 0 };
      existing.total += 1;
      if (item.isCorrect) {
        existing.correct += 1;
      } else {
        existing.wrong += 1;
        totalWrongTagHits += 1;
      }
      tagMap.set(tag, existing);
    }
  }

  const typeStats: TypeStat[] = orderedTypes
    .map((t) => {
      const stat = typeMap.get(t)!;
      return {
        type: t,
        label: QUESTION_TYPE_LABELS[t],
        total: stat.total,
        correct: stat.correct,
        wrong: stat.wrong,
        accuracy: stat.total > 0 ? Math.round((stat.correct / stat.total) * 1000) / 10 : 0,
      };
    })
    .filter((s) => s.total > 0);

  const knowledgeStats: KnowledgeStat[] = Array.from(tagMap.entries())
    .filter(([, stat]) => stat.total > 0)
    .map(([tag, stat]) => ({
      tag,
      total: stat.total,
      correct: stat.correct,
      wrong: stat.wrong,
      wrongShare:
        totalWrongTagHits > 0
          ? Math.round((stat.wrong / totalWrongTagHits) * 1000) / 10
          : 0,
    }))
    .sort((a, b) => b.wrong - a.wrong || b.total - a.total);

  return { typeStats, knowledgeStats };
}

export interface GradeSubmissionInput {
  mode: ActiveDraft['mode'];
  scoringMode: ActiveDraft['scoringMode'];
  scoringRules?: ScoringRules;
  answers: Record<string, string[]>;
  targetQuestionIds?: string[];
  attemptId: string;
  submittedAt?: string;
}

export function gradeExamPaper(
  paper: ExamPaper,
  input: GradeSubmissionInput,
): { attempt: AttemptRecord; report: GradingReport } {
  const rules = input.scoringRules ?? DEFAULT_SCORING_RULES;
  const submittedAt = input.submittedAt ?? new Date().toISOString();

  let targetQuestions: Question[];
  if (input.mode === 'wrong_only' && input.targetQuestionIds && input.targetQuestionIds.length > 0) {
    const idSet = new Set(input.targetQuestionIds);
    targetQuestions = paper.questions.filter((q) => idSet.has(q.id));
  } else {
    targetQuestions = paper.questions;
  }

  let correctCount = 0;
  let totalScore = 0;
  let maxScore = 0;
  const wrongQuestionIds: string[] = [];

  const items: GradingItemResult[] = targetQuestions.map((q) => {
    const userAnswers = normalizeAnswerKeys(input.answers[q.id]);
    const correctAnswers = normalizeAnswerKeys(q.correctAnswers);
    const isUnanswered = userAnswers.length === 0;
    const isCorrect = isAnswerCorrect(correctAnswers, userAnswers);
    const rule = rules[q.type] ?? DEFAULT_SCORING_RULES[q.type];

    let pointsDelta: number | null = null;
    if (input.scoringMode === 'scored') {
      maxScore += rule.correct;
      pointsDelta = isCorrect ? rule.correct : rule.wrong;
      totalScore += pointsDelta;
    }

    if (isCorrect) {
      correctCount += 1;
    } else {
      wrongQuestionIds.push(q.id);
    }

    return {
      questionId: q.id,
      displayNumber: q.displayNumber,
      sectionTitle: q.sectionTitle,
      type: q.type,
      stem: q.stem,
      options: q.options,
      knowledgeTags: q.knowledgeTags,
      userAnswers,
      correctAnswers,
      isCorrect,
      isUnanswered,
      pointsDelta,
      explanation: q.explanation,
    };
  });

  const totalCount = targetQuestions.length;
  const accuracy = totalCount > 0 ? Math.round((correctCount / totalCount) * 1000) / 10 : 0;

  const attempt: AttemptRecord = {
    attemptId: input.attemptId,
    submittedAt,
    mode: input.mode,
    scoringMode: input.scoringMode,
    totalCount,
    correctCount,
    wrongQuestionIds,
    score: input.scoringMode === 'scored' ? Math.round(totalScore * 100) / 100 : null,
  };

  const { typeStats, knowledgeStats } = buildStats(items, paper.knowledgeTaxonomy);

  const report: GradingReport = {
    paperId: paper.paperId,
    paperTitle: paper.title,
    attempt,
    maxScore: input.scoringMode === 'scored' ? Math.round(maxScore * 100) / 100 : null,
    accuracy,
    items,
    typeStats,
    knowledgeStats,
  };

  return { attempt, report };
}

/**
 * Reconstructs a diagnostic GradingReport from a compact historical AttemptRecord
 * (since cloud history intentionally stores only compact summary + wrongQuestionIds).
 */
export function buildReportFromAttempt(
  paper: ExamPaper,
  attempt: AttemptRecord,
): GradingReport {
  const wrongSet = new Set(attempt.wrongQuestionIds);
  const questions =
    attempt.mode === 'full'
      ? paper.questions
      : paper.questions.filter((q) => wrongSet.has(q.id));

  const items: GradingItemResult[] = questions.map((q) => {
    const isCorrect = !wrongSet.has(q.id);
    return {
      questionId: q.id,
      displayNumber: q.displayNumber,
      sectionTitle: q.sectionTitle,
      type: q.type,
      stem: q.stem,
      options: q.options,
      knowledgeTags: q.knowledgeTags,
      userAnswers: isCorrect ? normalizeAnswerKeys(q.correctAnswers) : [],
      correctAnswers: normalizeAnswerKeys(q.correctAnswers),
      isCorrect,
      isUnanswered: false,
      pointsDelta: null,
      explanation: q.explanation,
    };
  });

  const accuracy =
    attempt.totalCount > 0
      ? Math.round((attempt.correctCount / attempt.totalCount) * 1000) / 10
      : 0;

  const { typeStats, knowledgeStats } = buildStats(items, paper.knowledgeTaxonomy);

  return {
    paperId: paper.paperId,
    paperTitle: paper.title,
    attempt,
    maxScore: null,
    accuracy,
    items,
    typeStats,
    knowledgeStats,
  };
}
