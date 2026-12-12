import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Filter,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import { QUESTION_TYPE_LABELS, type GradingReport } from '@speedquiz/shared';
import { KnowledgeErrorChart, TypeBreakdownChart } from './Charts';

interface GradingReportViewProps {
  report: GradingReport;
  onBackToWorkspace: () => void;
  onRetryAll: () => void;
  onRetryWrong: (wrongIds: string[]) => void;
}

export const GradingReportView: React.FC<GradingReportViewProps> = ({
  report,
  onBackToWorkspace,
  onRetryAll,
  onRetryWrong,
}) => {
  const [onlyWrong, setOnlyWrong] = useState(false);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>(() => {
    // Auto-expand the first wrong item for immediate diagnostic visibility
    const firstWrong = report.items.find((i) => !i.isCorrect);
    return firstWrong ? { [firstWrong.questionId]: true } : {};
  });

  const wrongCount = report.attempt.wrongQuestionIds.length;

  const filteredItems = useMemo(() => {
    return report.items.filter((item) => {
      if (onlyWrong && item.isCorrect) return false;
      if (selectedTag && !item.knowledgeTags.includes(selectedTag)) return false;
      return true;
    });
  }, [report.items, onlyWrong, selectedTag]);

  const toggleExpand = (questionId: string) => {
    setExpandedIds((prev) => ({ ...prev, [questionId]: !prev[questionId] }));
  };

  return (
    <div className="main-container">
      {/* Top Action & Summary Hero */}
      <div className="report-summary-card">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
            <button type="button" className="btn btn-sm" onClick={onBackToWorkspace}>
              <ArrowLeft size={15} /> 返回题库
            </button>
            <span className="badge badge-neutral">
              {report.attempt.mode === 'wrong_only' ? '错题专练报告' : '整卷批改报告'}
            </span>
            <span className="badge badge-brand">
              {report.attempt.scoringMode === 'scored' ? '计分模式' : '纯对错模式'}
            </span>
          </div>
          <h1 style={{ fontSize: 20, fontWeight: 700 }}>{report.paperTitle}</h1>
          <p style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 4 }}>
            交卷时间：{new Date(report.attempt.submittedAt).toLocaleString('zh-CN')} ·
            本次临时草稿已自动清除并归档至历史记录
          </p>
        </div>

        <div className="kpi-strip">
          <div className="kpi-box">
            <span className="kpi-label">正确率</span>
            <span className="kpi-value" style={{ color: 'var(--brand-primary)' }}>
              {report.accuracy}%
            </span>
          </div>
          <div className="kpi-box">
            <span className="kpi-label">做对题数</span>
            <span className="kpi-value correct">{report.attempt.correctCount}</span>
          </div>
          <div className="kpi-box">
            <span className="kpi-label">错题 / 漏答</span>
            <span className="kpi-value wrong">{wrongCount}</span>
          </div>
          {report.attempt.score !== null && (
            <div className="kpi-box">
              <span className="kpi-label">总分</span>
              <span className="kpi-value" style={{ color: 'var(--text-primary)' }}>
                {report.attempt.score}
                {report.maxScore !== null && (
                  <span style={{ fontSize: 14, color: 'var(--text-muted)', fontWeight: 500 }}>
                    {' '}
                    / {report.maxScore}
                  </span>
                )}
              </span>
            </div>
          )}
        </div>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {wrongCount > 0 && (
            <button
              id="btn-retry-wrong-report"
              type="button"
              className="btn btn-orange"
              onClick={() => onRetryWrong(report.attempt.wrongQuestionIds)}
            >
              <RotateCcw size={15} /> 一键仅重刷错题 ({wrongCount})
            </button>
          )}
          <button id="btn-retry-all-report" type="button" className="btn" onClick={onRetryAll}>
            <RotateCcw size={15} /> 一键重刷整卷
          </button>
        </div>
      </div>

      {/* Dual Visual Diagnostic Charts */}
      <div className="charts-grid">
        <TypeBreakdownChart stats={report.typeStats} />
        <KnowledgeErrorChart
          stats={report.knowledgeStats}
          selectedTag={selectedTag}
          onSelectTag={(tag) => {
            setSelectedTag(tag);
          }}
        />
      </div>

      {/* Grading Record Table with Mandatory Orange Highlight on Wrong Items */}
      <section className="grading-table-card" aria-label="逐题批改记录表">
        <div className="table-toolbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <h2 style={{ fontSize: 15.5, fontWeight: 700 }}>逐题批改记录表</h2>
            <div className="mode-toggle">
              <button
                type="button"
                className={!onlyWrong ? 'active' : ''}
                onClick={() => setOnlyWrong(false)}
              >
                全部题目 ({report.items.length})
              </button>
              <button
                type="button"
                className={onlyWrong ? 'active' : ''}
                onClick={() => setOnlyWrong(true)}
              >
                仅看错题 ({wrongCount})
              </button>
            </div>

            {selectedTag && (
              <span className="badge badge-wrong" style={{ gap: 6 }}>
                <Filter size={12} /> 知识点筛选：{selectedTag}
                <button
                  type="button"
                  onClick={() => setSelectedTag(null)}
                  style={{
                    border: 'none',
                    background: 'none',
                    color: 'inherit',
                    fontWeight: 700,
                    padding: 0,
                  }}
                  aria-label="清除知识点筛选"
                >
                  ×
                </button>
              </span>
            )}
          </div>

          <span style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
            所有做错与漏答题目均以橙色高亮标注，点击行末展开原卷解析
          </span>
        </div>

        <div style={{ overflowX: 'auto' }}>
          <table className="grading-table">
            <thead>
              <tr>
                <th style={{ width: 72 }}>题号</th>
                <th style={{ width: 92 }}>题型</th>
                <th>知识点标签</th>
                <th style={{ width: 110 }}>我的答案</th>
                <th style={{ width: 110 }}>正确答案</th>
                <th style={{ width: 110 }}>判定结果</th>
                {report.attempt.scoringMode === 'scored' && (
                  <th style={{ width: 82 }}>分值</th>
                )}
                <th style={{ width: 100, textAlign: 'right' }}>原卷解析</th>
              </tr>
            </thead>
            <tbody>
              {filteredItems.map((item) => {
                const isExpanded = Boolean(expandedIds[item.questionId]);
                const isWrong = !item.isCorrect;
                const colSpan = report.attempt.scoringMode === 'scored' ? 8 : 7;

                return (
                  <React.Fragment key={item.questionId}>
                    <tr
                      className={`grading-row ${isWrong ? 'is-wrong' : ''}`}
                      onClick={() => toggleExpand(item.questionId)}
                      style={{ cursor: 'pointer' }}
                    >
                      <td style={{ fontFamily: 'var(--font-mono)', fontWeight: 700 }}>
                        #{item.displayNumber}
                      </td>
                      <td>
                        <span className="badge badge-neutral">
                          {QUESTION_TYPE_LABELS[item.type]}
                        </span>
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                          {item.knowledgeTags.map((tag) => (
                            <span
                              key={tag}
                              className={`badge ${
                                selectedTag === tag ? 'badge-wrong' : 'badge-neutral'
                              }`}
                            >
                              {tag}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td
                        style={{
                          fontFamily: 'var(--font-mono)',
                          fontWeight: 600,
                          color: isWrong ? 'var(--wrong-fg)' : 'var(--correct-fg)',
                        }}
                      >
                        {item.userAnswers.length > 0 ? item.userAnswers.join('') : '未作答'}
                      </td>
                      <td
                        style={{
                          fontFamily: 'var(--font-mono)',
                          fontWeight: 700,
                          color: 'var(--correct-fg)',
                        }}
                      >
                        {item.correctAnswers.join('')}
                      </td>
                      <td>
                        {item.isCorrect ? (
                          <span className="badge badge-correct">
                            <CheckCircle2 size={13} /> 正确
                          </span>
                        ) : (
                          <span className="badge badge-wrong">
                            <XCircle size={13} /> {item.isUnanswered ? '漏答判错' : '错误'}
                          </span>
                        )}
                      </td>
                      {report.attempt.scoringMode === 'scored' && (
                        <td
                          style={{
                            fontFamily: 'var(--font-mono)',
                            fontWeight: 600,
                            color:
                              (item.pointsDelta ?? 0) > 0
                                ? 'var(--correct-fg)'
                                : (item.pointsDelta ?? 0) < 0
                                  ? 'var(--wrong-fg)'
                                  : 'var(--text-muted)',
                          }}
                        >
                          {item.pointsDelta !== null
                            ? item.pointsDelta > 0
                              ? `+${item.pointsDelta}`
                              : String(item.pointsDelta)
                            : '—'}
                        </td>
                      )}
                      <td style={{ textAlign: 'right' }}>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleExpand(item.questionId);
                          }}
                        >
                          {isExpanded ? (
                            <>
                              收起 <ChevronUp size={14} />
                            </>
                          ) : (
                            <>
                              解析 <ChevronDown size={14} />
                            </>
                          )}
                        </button>
                      </td>
                    </tr>

                    {isExpanded && (
                      <tr className={`explanation-row ${isWrong ? 'is-wrong' : ''}`}>
                        <td colSpan={colSpan}>
                          <div className="explanation-panel">
                            <div style={{ fontWeight: 600, fontSize: 14.5 }}>
                              {item.displayNumber}. {item.stem}
                            </div>
                            <div className="explanation-options">
                              {item.options.map((opt) => {
                                const isCorrectOpt = item.correctAnswers.includes(opt.key);
                                const userPicked = item.userAnswers.includes(opt.key);
                                const cls = isCorrectOpt
                                  ? 'is-correct-opt'
                                  : userPicked
                                    ? 'is-wrong-pick'
                                    : '';
                                return (
                                  <div key={opt.key} className={`exp-opt ${cls}`}>
                                    <strong>{opt.key}.</strong> {opt.text}
                                  </div>
                                );
                              })}
                            </div>
                            <div className="explanation-text">
                              <strong>原卷解析：</strong>
                              {item.explanation || '暂无解析'}
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}

              {filteredItems.length === 0 && (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', padding: 32, color: 'var(--text-muted)' }}>
                    当前筛选条件下暂无题目
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
