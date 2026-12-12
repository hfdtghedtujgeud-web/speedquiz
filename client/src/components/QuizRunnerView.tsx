import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Cloud,
  CloudOff,
  HardDrive,
  Send,
  SlidersHorizontal,
} from 'lucide-react';
import {
  DEFAULT_SCORING_RULES,
  QUESTION_TYPE_LABELS,
  type ActiveDraft,
  type BlankExamPaper,
  type BlankQuestion,
  type DraftMode,
  type GradingReport,
  type ScoringMode,
  type ScoringRules,
} from '@speedquiz/shared';
import { api } from '../lib/api';
import { deleteLocalDraft, loadLocalDraft, saveLocalDraft } from '../lib/indexedDb';

interface QuizRunnerViewProps {
  paper: BlankExamPaper;
  initialMode: DraftMode;
  targetQuestionIds?: string[];
  forceFreshStart: boolean;
  onExit: () => void;
  onSubmitted: (report: GradingReport, latestWrongIds: string[], cumulativeWrongIds: string[]) => void;
}

export const QuizRunnerView: React.FC<QuizRunnerViewProps> = ({
  paper,
  initialMode,
  targetQuestionIds,
  forceFreshStart,
  onExit,
  onSubmitted,
}) => {
  const [mode, setMode] = useState<DraftMode>(initialMode);
  const [activeTargetIds, setActiveTargetIds] = useState<string[] | undefined>(targetQuestionIds);
  const [scoringMode, setScoringMode] = useState<ScoringMode>('pass_fail');
  const [scoringRules, setScoringRules] = useState<ScoringRules>(DEFAULT_SCORING_RULES);
  const [answers, setAnswers] = useState<Record<string, string[]>>({});
  const [hydrated, setHydrated] = useState(false);

  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [syncState, setSyncState] = useState<'idle' | 'local_saved' | 'syncing' | 'cloud_synced' | 'offline'>('idle');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const syncTimerRef = useRef<number | null>(null);
  const latestDraftRef = useRef<ActiveDraft | null>(null);

  // Hydrate freshest draft by comparing IndexedDB vs Cloud draft updatedAt
  useEffect(() => {
    let cancelled = false;
    const hydrate = async () => {
      if (forceFreshStart) {
        await deleteLocalDraft(paper.paperId);
        const freshDraft: ActiveDraft = {
          mode: initialMode,
          scoringMode: 'pass_fail',
          scoringRules: DEFAULT_SCORING_RULES,
          answers: {},
          updatedAt: new Date().toISOString(),
          ...(initialMode === 'wrong_only' && targetQuestionIds
            ? { targetQuestionIds }
            : {}),
        };
        if (!cancelled) {
          setMode(freshDraft.mode);
          setActiveTargetIds(freshDraft.targetQuestionIds);
          setScoringMode(freshDraft.scoringMode);
          setScoringRules(freshDraft.scoringRules);
          setAnswers({});
          latestDraftRef.current = freshDraft;
          setHydrated(true);
          await saveLocalDraft(paper.paperId, freshDraft);
          void api.saveCloudDraft(paper.paperId, freshDraft).catch(() => undefined);
        }
        return;
      }

      const localDraft = await loadLocalDraft(paper.paperId);
      const cloudDraft = paper.activeDraft;

      let chosen: ActiveDraft | null = null;
      if (localDraft && cloudDraft) {
        chosen =
          new Date(localDraft.updatedAt).getTime() >= new Date(cloudDraft.updatedAt).getTime()
            ? localDraft
            : cloudDraft;
      } else {
        chosen = localDraft ?? cloudDraft;
      }

      if (!cancelled) {
        if (chosen) {
          setMode(chosen.mode);
          setActiveTargetIds(chosen.targetQuestionIds);
          setScoringMode(chosen.scoringMode);
          setScoringRules(chosen.scoringRules ?? DEFAULT_SCORING_RULES);
          setAnswers(chosen.answers ?? {});
          latestDraftRef.current = chosen;
          setSyncState(navigator.onLine ? 'cloud_synced' : 'offline');
        } else {
          setMode(initialMode);
          setActiveTargetIds(targetQuestionIds);
          setAnswers({});
        }
        setHydrated(true);
      }
    };

    void hydrate();
    return () => {
      cancelled = true;
    };
  }, [paper, forceFreshStart, initialMode, targetQuestionIds]);

  // Listen for online/offline events & auto-sync local IndexedDB draft back to cloud when back online
  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      if (latestDraftRef.current) {
        setSyncState('syncing');
        void api
          .saveCloudDraft(paper.paperId, latestDraftRef.current)
          .then(() => setSyncState('cloud_synced'))
          .catch(() => setSyncState('local_saved'));
      }
    };
    const handleOffline = () => {
      setIsOnline(false);
      setSyncState('offline');
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [paper.paperId]);

  useEffect(() => {
    return () => {
      if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
    };
  }, []);

  // Dual-layer persist: immediate IndexedDB write (<5ms) + 1.5s debounced cloud sync
  const persistDraftDualLayer = useCallback(
    (nextDraft: ActiveDraft) => {
      latestDraftRef.current = nextDraft;
      // 1. Millisecond local layer (IndexedDB)
      void saveLocalDraft(paper.paperId, nextDraft);
      setSyncState(isOnline ? 'local_saved' : 'offline');

      // 2. Debounced lightweight cloud layer (1.5s)
      if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
      if (!isOnline) return;

      syncTimerRef.current = window.setTimeout(() => {
        setSyncState('syncing');
        void api
          .saveCloudDraft(paper.paperId, nextDraft)
          .then(() => setSyncState('cloud_synced'))
          .catch(() => setSyncState(navigator.onLine ? 'local_saved' : 'offline'));
      }, 1500);
    },
    [paper.paperId, isOnline],
  );

  const visibleQuestions: BlankQuestion[] = useMemo(() => {
    if (mode === 'wrong_only' && activeTargetIds && activeTargetIds.length > 0) {
      const set = new Set(activeTargetIds);
      return paper.questions.filter((q) => set.has(q.id));
    }
    return paper.questions;
  }, [paper.questions, mode, activeTargetIds]);

  const sections = useMemo(() => {
    const groups: { title: string; questions: BlankQuestion[] }[] = [];
    for (const q of visibleQuestions) {
      const last = groups[groups.length - 1];
      if (!last || last.title !== q.sectionTitle) {
        groups.push({ title: q.sectionTitle, questions: [q] });
      } else {
        last.questions.push(q);
      }
    }
    return groups;
  }, [visibleQuestions]);

  const answeredCount = useMemo(() => {
    return visibleQuestions.filter((q) => (answers[q.id]?.length ?? 0) > 0).length;
  }, [visibleQuestions, answers]);

  const handleSelectOption = (question: BlankQuestion, optionKey: string) => {
    const prevSelected = answers[question.id] ?? [];
    let nextSelected: string[];

    if (question.type === 'single') {
      nextSelected = [optionKey];
    } else {
      // Multiple or indefinite: toggle cleanly
      if (prevSelected.includes(optionKey)) {
        nextSelected = prevSelected.filter((k) => k !== optionKey);
      } else {
        nextSelected = [...prevSelected, optionKey].sort();
      }
    }

    const nextAnswers = { ...answers, [question.id]: nextSelected };
    setAnswers(nextAnswers);

    const draft: ActiveDraft = {
      mode,
      scoringMode,
      scoringRules,
      answers: nextAnswers,
      updatedAt: new Date().toISOString(),
      ...(mode === 'wrong_only' && activeTargetIds
        ? { targetQuestionIds: activeTargetIds }
        : {}),
    };
    persistDraftDualLayer(draft);
  };

  const handleScoringModeChange = (nextScoringMode: ScoringMode) => {
    setScoringMode(nextScoringMode);
    const draft: ActiveDraft = {
      mode,
      scoringMode: nextScoringMode,
      scoringRules,
      answers,
      updatedAt: new Date().toISOString(),
      ...(mode === 'wrong_only' && activeTargetIds
        ? { targetQuestionIds: activeTargetIds }
        : {}),
    };
    persistDraftDualLayer(draft);
  };

  const handleRuleChange = (
    qType: keyof ScoringRules,
    field: 'correct' | 'wrong',
    rawValue: string,
  ) => {
    const parsed = Number(rawValue);
    const nextRules: ScoringRules = {
      ...scoringRules,
      [qType]: {
        ...scoringRules[qType],
        [field]: Number.isFinite(parsed) ? parsed : 0,
      },
    };
    setScoringRules(nextRules);
    const draft: ActiveDraft = {
      mode,
      scoringMode,
      scoringRules: nextRules,
      answers,
      updatedAt: new Date().toISOString(),
      ...(mode === 'wrong_only' && activeTargetIds
        ? { targetQuestionIds: activeTargetIds }
        : {}),
    };
    persistDraftDualLayer(draft);
  };

  const handleSubmit = async () => {
    const unanswered = visibleQuestions.length - answeredCount;
    if (
      unanswered > 0 &&
      !window.confirm(`还有 ${unanswered} 道题尚未作答（漏答将判错），确定现在交卷批改吗？`)
    ) {
      return;
    }

    if (syncTimerRef.current) window.clearTimeout(syncTimerRef.current);
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await api.submitPaper(paper.paperId, {
        mode,
        scoringMode,
        scoringRules,
        answers,
        targetQuestionIds: mode === 'wrong_only' ? activeTargetIds : undefined,
      });
      // Auto-clear local IndexedDB temporary draft on submit (Section 3.3)
      await deleteLocalDraft(paper.paperId);
      latestDraftRef.current = null;
      onSubmitted(res.report, res.latestWrongIds, res.cumulativeWrongIds);
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : '交卷失败（可能是离线状态），您的作答进度已安全保留在本地 IndexedDB 中，联网后可再次点击交卷。',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const progressPct =
    visibleQuestions.length > 0
      ? Math.round((answeredCount / visibleQuestions.length) * 100)
      : 0;

  if (!hydrated) {
    return (
      <div className="main-container">
        <div className="empty-state">正在恢复本地与云端作答进度...</div>
      </div>
    );
  }

  return (
    <div className="main-container">
      {/* Top Quiz Header */}
      <div className="quiz-header-bar">
        <div className="quiz-header-left">
          <button type="button" className="btn btn-sm" onClick={onExit}>
            <ArrowLeft size={15} /> 返回题库
          </button>
          <div>
            <h1>{paper.title}</h1>
            <div style={{ display: 'flex', gap: 8, marginTop: 3, alignItems: 'center' }}>
              <span className={`badge ${mode === 'wrong_only' ? 'badge-wrong' : 'badge-brand'}`}>
                {mode === 'wrong_only' ? '错题专练卷' : '整卷速刷'}
              </span>
              <span style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
                标准答案与解析作答期间严格隐藏 · 纯确定性零 AI 延迟
              </span>
            </div>
          </div>
        </div>

        <div className="quiz-header-right">
          <div
            id="draft-sync-indicator"
            className={`sync-status ${
              syncState === 'offline'
                ? 'offline'
                : syncState === 'cloud_synced'
                  ? 'synced'
                  : ''
            }`}
          >
            {syncState === 'offline' ? (
              <>
                <CloudOff size={14} /> 离线模式 · IndexedDB 点选即存保底
              </>
            ) : syncState === 'cloud_synced' ? (
              <>
                <Cloud size={14} /> 本地秒存 · 云端已同步
              </>
            ) : syncState === 'syncing' ? (
              <>
                <Cloud size={14} /> 正在同步云端草稿...
              </>
            ) : (
              <>
                <HardDrive size={14} /> IndexedDB 点选即存
              </>
            )}
          </div>

          <button
            id="btn-submit-quiz"
            type="button"
            className="btn btn-primary"
            disabled={submitting}
            onClick={() => void handleSubmit()}
          >
            <Send size={15} />
            {submitting ? '正在批改...' : '交卷批改'}
          </button>
        </div>
      </div>

      {/* Dual Grading Mode Bar */}
      <div className="scoring-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <SlidersHorizontal size={16} color="var(--brand-primary)" />
          <span style={{ fontSize: 13.5, fontWeight: 600 }}>批改模式：</span>
          <div className="mode-toggle" role="radiogroup" aria-label="批改模式切换">
            <button
              id="mode-pass-fail"
              type="button"
              className={scoringMode === 'pass_fail' ? 'active' : ''}
              onClick={() => handleScoringModeChange('pass_fail')}
            >
              纯对错模式（默认）
            </button>
            <button
              id="mode-scored"
              type="button"
              className={scoringMode === 'scored' ? 'active' : ''}
              onClick={() => handleScoringModeChange('scored')}
            >
              计分模式（加分/扣分）
            </button>
          </div>
        </div>

        {scoringMode === 'scored' && (
          <div className="scoring-rules-inputs">
            {(['single', 'multiple', 'indefinite'] as const).map((t) => (
              <div key={t} className="rule-group">
                <strong>{QUESTION_TYPE_LABELS[t]}</strong>
                <span>对</span>
                <input
                  type="number"
                  step="0.5"
                  value={scoringRules[t].correct}
                  onChange={(e) => handleRuleChange(t, 'correct', e.target.value)}
                  aria-label={`${QUESTION_TYPE_LABELS[t]}答对加分`}
                />
                <span>错</span>
                <input
                  type="number"
                  step="0.5"
                  value={scoringRules[t].wrong}
                  onChange={(e) => handleRuleChange(t, 'wrong', e.target.value)}
                  aria-label={`${QUESTION_TYPE_LABELS[t]}答错扣分`}
                />
              </div>
            ))}
          </div>
        )}
      </div>

      {submitError && (
        <div className="alert-box alert-orange" role="alert">
          {submitError}
        </div>
      )}

      {/* Main Quiz + Sticky Answer Sheet */}
      <div className="quiz-layout">
        <div>
          {sections.map((section) => (
            <div key={section.title}>
              <h2 className="section-heading">{section.title}</h2>
              {section.questions.map((q) => {
                const picked = answers[q.id] ?? [];
                return (
                  <article key={q.id} id={`question-${q.id}`} className="question-card">
                    <div className="question-head">
                      <div className="question-num-wrap">
                        <span className="question-num">第 {q.displayNumber} 题</span>
                        <span className="badge badge-brand">{QUESTION_TYPE_LABELS[q.type]}</span>
                        {q.type !== 'single' && (
                          <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                            多选/不定项 · 严格全对才算对
                          </span>
                        )}
                      </div>
                      {picked.length > 0 && (
                        <span className="badge badge-correct">
                          <CheckCircle2 size={12} /> 已选 {picked.join('')}
                        </span>
                      )}
                    </div>

                    <p className="question-stem">{q.stem}</p>

                    <div className="options-stack">
                      {q.options.map((opt) => {
                        const isSelected = picked.includes(opt.key);
                        return (
                          <button
                            key={opt.key}
                            id={`opt-${q.id}-${opt.key}`}
                            type="button"
                            className={`option-btn ${isSelected ? 'selected' : ''}`}
                            aria-pressed={isSelected}
                            onClick={() => handleSelectOption(q, opt.key)}
                          >
                            <span className="option-key">{opt.key}</span>
                            <span className="option-text">{opt.text}</span>
                          </button>
                        );
                      })}
                    </div>
                  </article>
                );
              })}
            </div>
          ))}
        </div>

        {/* Sticky Answer Sheet */}
        <aside className="answer-sheet" aria-label="答题卡进度">
          <div className="sheet-title">
            <span>答题卡</span>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: 13, color: 'var(--brand-primary)' }}>
              {answeredCount} / {visibleQuestions.length} ({progressPct}%)
            </span>
          </div>
          <div className="progress-track">
            <div className="progress-fill" style={{ width: `${progressPct}%` }} />
          </div>

          <div className="sheet-grid">
            {visibleQuestions.map((q) => {
              const isAnswered = (answers[q.id]?.length ?? 0) > 0;
              return (
                <button
                  key={q.id}
                  type="button"
                  className={`sheet-cell ${isAnswered ? 'answered' : ''}`}
                  title={`跳转至第 ${q.displayNumber} 题`}
                  onClick={() => {
                    document
                      .getElementById(`question-${q.id}`)
                      ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                  }}
                >
                  {q.displayNumber}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            className="btn btn-primary"
            style={{ width: '100%' }}
            disabled={submitting}
            onClick={() => void handleSubmit()}
          >
            <Send size={15} />
            {submitting ? '正在批改...' : '交卷并生成诊断报告'}
          </button>
        </aside>
      </div>
    </div>
  );
};
