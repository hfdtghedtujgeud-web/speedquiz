import { describe, expect, it } from 'vitest';
import {
  computeCumulativeWrongIds,
  gradeExamPaper,
  isAnswerCorrect,
  stripAnswersForBlankView,
} from './grading.js';
import type { ExamPaper } from './types.js';

const samplePaper: ExamPaper = {
  schemaVersion: '1.0',
  paperId: 'paper-1',
  title: '计算机网络模拟卷',
  driveFolderPath: '/SpeedQuiz_Repo/计算机/',
  sourceDriveFileId: 'drive-file-1',
  meta: {
    createdAt: '2026-12-12T02:30:00Z',
    parsedBy: 'google/gemini-2.5-flash',
  },
  knowledgeTaxonomy: ['TCP/IP', 'HTTP协议', '网络安全'],
  questions: [
    {
      id: 'q-1',
      displayNumber: '1',
      sectionTitle: '一、单项选择题',
      type: 'single',
      stem: 'TCP 三次握手中，第二次握手发送的标志位是什么？',
      options: [
        { key: 'A', text: 'SYN' },
        { key: 'B', text: 'SYN + ACK' },
        { key: 'C', text: 'ACK' },
        { key: 'D', text: 'FIN + ACK' },
      ],
      correctAnswers: ['B'],
      explanation: '服务端收到 SYN 后回复 SYN+ACK。',
      knowledgeTags: ['TCP/IP'],
    },
    {
      id: 'q-2',
      displayNumber: '2',
      sectionTitle: '二、多项选择题',
      type: 'multiple',
      stem: '以下哪些属于 HTTP 幂等方法？',
      options: [
        { key: 'A', text: 'GET' },
        { key: 'B', text: 'POST' },
        { key: 'C', text: 'PUT' },
        { key: 'D', text: 'DELETE' },
      ],
      correctAnswers: ['A', 'C', 'D'],
      explanation: 'GET、PUT、DELETE 是幂等的，POST 非幂等。',
      knowledgeTags: ['HTTP协议'],
    },
    {
      id: 'q-3',
      displayNumber: '3',
      sectionTitle: '三、不定项选择题',
      type: 'indefinite',
      stem: '以下哪些措施有助于防范 XSS 攻击？',
      options: [
        { key: 'A', text: '输出转义' },
        { key: 'B', text: '配置 CSP' },
        { key: 'C', text: 'Cookie 设置 HttpOnly' },
        { key: 'D', text: '禁用 HTTPS' },
      ],
      correctAnswers: ['A', 'B', 'C'],
      explanation: '输出转义、CSP 和 HttpOnly 均可缓解 XSS。',
      knowledgeTags: ['网络安全'],
    },
  ],
  activeDraft: null,
  attemptHistory: [],
};

describe('Deterministic Grading Engine', () => {
  it('enforces strict all-correct matching for multiple and indefinite questions', () => {
    expect(isAnswerCorrect(['A', 'C', 'D'], ['d', 'a', 'c'])).toBe(true);
    // Missing option -> wrong
    expect(isAnswerCorrect(['A', 'C', 'D'], ['A', 'C'])).toBe(false);
    // Extra option -> wrong
    expect(isAnswerCorrect(['A', 'C', 'D'], ['A', 'B', 'C', 'D'])).toBe(false);
    // Empty -> wrong
    expect(isAnswerCorrect(['A'], [])).toBe(false);
  });

  it('grades pass_fail mode without score and counts wrong items & stats accurately', () => {
    const { attempt, report } = gradeExamPaper(samplePaper, {
      attemptId: 'att-1',
      mode: 'full',
      scoringMode: 'pass_fail',
      answers: {
        'q-1': ['B'], // correct
        'q-2': ['A', 'C'], // missing D -> wrong
        // q-3 unanswered -> wrong
      },
    });

    expect(attempt.totalCount).toBe(3);
    expect(attempt.correctCount).toBe(1);
    expect(attempt.wrongQuestionIds).toEqual(['q-2', 'q-3']);
    expect(attempt.score).toBeNull();
    expect(report.maxScore).toBeNull();
    expect(report.items.find((i) => i.questionId === 'q-3')?.isUnanswered).toBe(true);
    expect(report.knowledgeStats[0].wrong).toBe(1);
  });

  it('grades scored mode with positive additions and negative deductions', () => {
    const { attempt, report } = gradeExamPaper(samplePaper, {
      attemptId: 'att-2',
      mode: 'full',
      scoringMode: 'scored',
      scoringRules: {
        single: { correct: 2, wrong: 0 },
        multiple: { correct: 4, wrong: -1 },
        indefinite: { correct: 4, wrong: -1 },
      },
      answers: {
        'q-1': ['B'], // +2
        'q-2': ['A', 'C', 'D'], // +4
        'q-3': ['A'], // -1
      },
    });

    expect(attempt.score).toBe(5);
    expect(report.maxScore).toBe(10);
    expect(attempt.wrongQuestionIds).toEqual(['q-3']);
  });

  it('strips correctAnswers and explanation for blank exam view', () => {
    const blank = stripAnswersForBlankView(samplePaper);
    expect(blank.questions).toHaveLength(3);
    expect('correctAnswers' in blank.questions[0]).toBe(false);
    expect('explanation' in blank.questions[0]).toBe(false);
  });

  it('supports wrong_only retry mode and cumulative wrong ID aggregation', () => {
    const paperWithHistory: ExamPaper = {
      ...samplePaper,
      attemptHistory: [
        {
          attemptId: 'att-1',
          submittedAt: '2026-12-12T03:00:00Z',
          mode: 'full',
          scoringMode: 'pass_fail',
          totalCount: 3,
          correctCount: 1,
          wrongQuestionIds: ['q-2', 'q-3'],
          score: null,
        },
      ],
    };

    const wrongIds = computeCumulativeWrongIds(paperWithHistory);
    expect(wrongIds).toEqual(['q-2', 'q-3']);

    const { attempt } = gradeExamPaper(paperWithHistory, {
      attemptId: 'att-retry',
      mode: 'wrong_only',
      scoringMode: 'pass_fail',
      targetQuestionIds: wrongIds,
      answers: {
        'q-2': ['A', 'C', 'D'],
        'q-3': ['A', 'B', 'C'],
      },
    });

    expect(attempt.totalCount).toBe(2);
    expect(attempt.correctCount).toBe(2);
    expect(attempt.wrongQuestionIds).toEqual([]);
  });
});
