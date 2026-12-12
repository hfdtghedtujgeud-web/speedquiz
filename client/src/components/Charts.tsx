import React from 'react';
import type { KnowledgeStat, TypeStat } from '@speedquiz/shared';

const DONUT_COLORS = [
  '#ea580c', // deep orange
  '#f97316', // vivid orange
  '#fb923c', // warm amber-orange
  '#d97706', // ochre amber
  '#1a5c78', // scholarly teal
  '#0f766e', // deep cyan-teal
  '#475569', // slate
  '#9a3412', // rust
];

interface TypeBreakdownChartProps {
  stats: TypeStat[];
}

/**
 * Chart 1: 题型错题分布图
 * Grouped/stacked horizontal & vertical comparison showing correct vs wrong counts per question type.
 */
export const TypeBreakdownChart: React.FC<TypeBreakdownChartProps> = ({ stats }) => {
  if (stats.length === 0) {
    return (
      <div className="chart-card">
        <div className="chart-card-header">
          <h2>题型错题分布图</h2>
        </div>
        <p style={{ color: 'var(--text-muted)', fontSize: 13.5 }}>暂无题型统计数据</p>
      </div>
    );
  }

  const maxTotal = Math.max(...stats.map((s) => s.total), 1);

  return (
    <div className="chart-card" id="chart-type-breakdown">
      <div className="chart-card-header">
        <div>
          <h2>题型错题分布图</h2>
          <span className="chart-subtitle">对比单选、多选、不定项各自做对与做错题数</span>
        </div>
        <div style={{ display: 'flex', gap: 12, fontSize: 12 }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span
              style={{
                width: 10,
                height: 10,
                borderRadius: 2,
                background: 'var(--correct-bar)',
                display: 'inline-block',
              }}
            />
            做对
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span
              style={{
                width: 10,
                height: 10,
                borderRadius: 2,
                background: 'var(--wrong-accent)',
                display: 'inline-block',
              }}
            />
            做错/漏答
          </span>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 16, marginTop: 12 }}>
        {stats.map((s) => {
          const correctPct = Math.round((s.correct / maxTotal) * 100);
          const wrongPct = Math.round((s.wrong / maxTotal) * 100);
          return (
            <div key={s.type}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'baseline',
                  marginBottom: 6,
                  fontSize: 13.5,
                }}
              >
                <strong>{s.label}</strong>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12.5, color: 'var(--text-secondary)' }}>
                  对 <strong style={{ color: 'var(--correct-fg)' }}>{s.correct}</strong> · 错{' '}
                  <strong style={{ color: 'var(--wrong-accent)' }}>{s.wrong}</strong> / 共 {s.total} 题（正确率 {s.accuracy}%）
                </span>
              </div>

              {/* Stacked proportional bar */}
              <div
                style={{
                  height: 22,
                  width: '100%',
                  background: 'var(--bg-subtle)',
                  borderRadius: 6,
                  overflow: 'hidden',
                  display: 'flex',
                }}
              >
                {s.correct > 0 && (
                  <div
                    title={`${s.label} 做对 ${s.correct} 题`}
                    style={{
                      width: `${Math.max(correctPct, 4)}%`,
                      background: 'var(--correct-bar)',
                      color: '#fff',
                      fontSize: 11.5,
                      fontWeight: 600,
                      fontFamily: 'var(--font-mono)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      transition: 'width 260ms ease',
                    }}
                  >
                    {s.correct}
                  </div>
                )}
                {s.wrong > 0 && (
                  <div
                    title={`${s.label} 做错 ${s.wrong} 题`}
                    style={{
                      width: `${Math.max(wrongPct, 4)}%`,
                      background: 'var(--wrong-accent)',
                      color: '#fff',
                      fontSize: 11.5,
                      fontWeight: 600,
                      fontFamily: 'var(--font-mono)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      transition: 'width 260ms ease',
                    }}
                  >
                    {s.wrong}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

interface KnowledgeErrorChartProps {
  stats: KnowledgeStat[];
  selectedTag: string | null;
  onSelectTag: (tag: string | null) => void;
}

/**
 * Chart 2: 错题知识点归类分布图
 * - Renders an interactive Donut Chart when categories <= 6.
 * - Automatically switches to a sorted Horizontal Bar Chart when categories > 6 (per Section 3.5).
 * - Clicking any slice, bar, or legend row cross-filters the grading table below.
 */
export const KnowledgeErrorChart: React.FC<KnowledgeErrorChartProps> = ({
  stats,
  selectedTag,
  onSelectTag,
}) => {
  const wrongStats = stats
    .filter((s) => s.wrong > 0)
    .sort((a, b) => b.wrong - a.wrong);
  const totalWrongHits = wrongStats.reduce((sum, s) => sum + s.wrong, 0);

  const toggleTag = (tag: string) => {
    onSelectTag(selectedTag === tag ? null : tag);
  };

  if (wrongStats.length === 0) {
    return (
      <div className="chart-card" id="chart-knowledge-errors">
        <div className="chart-card-header">
          <div>
            <h2>错题知识点归类分布图</h2>
            <span className="chart-subtitle">点击知识点可联动筛选下方批改表</span>
          </div>
        </div>
        <div
          style={{
            padding: '28px 16px',
            textAlign: 'center',
            background: 'var(--correct-bg)',
            color: 'var(--correct-fg)',
            borderRadius: 10,
            fontWeight: 600,
          }}
        >
          本次全部答对，零错题！各知识点掌握稳固。
        </div>
      </div>
    );
  }

  // Auto-switch to horizontal sorted bar chart when > 6 categories (Section 3.5)
  const useHorizontalBars = wrongStats.length > 6;

  if (useHorizontalBars) {
    const maxWrong = Math.max(...wrongStats.map((s) => s.wrong), 1);
    return (
      <div className="chart-card" id="chart-knowledge-errors">
        <div className="chart-card-header">
          <div>
            <h2>错题知识点归类分布图（横向排序条形图）</h2>
            <span className="chart-subtitle">
              超过 6 个知识点已自动切换条形图 · 点击条目联动筛选下方批改表
            </span>
          </div>
          {selectedTag && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => onSelectTag(null)}
            >
              清除筛选
            </button>
          )}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {wrongStats.map((item, idx) => {
            const isSelected = selectedTag === item.tag;
            const widthPct = Math.max(Math.round((item.wrong / maxWrong) * 100), 8);
            const color = DONUT_COLORS[idx % DONUT_COLORS.length];
            return (
              <button
                key={item.tag}
                type="button"
                onClick={() => toggleTag(item.tag)}
                style={{
                  border: isSelected ? '1.5px solid var(--wrong-accent)' : '1px solid transparent',
                  background: isSelected ? 'var(--wrong-bg)' : 'transparent',
                  borderRadius: 8,
                  padding: '6px 8px',
                  textAlign: 'left',
                  width: '100%',
                  transition: 'all 150ms ease',
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    fontSize: 13,
                    marginBottom: 4,
                  }}
                >
                  <span style={{ fontWeight: isSelected ? 700 : 500 }}>{item.tag}</span>
                  <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--wrong-fg)' }}>
                    错 {item.wrong} 题（{item.wrongShare}%）
                  </span>
                </div>
                <div
                  style={{
                    height: 12,
                    borderRadius: 99,
                    background: 'var(--bg-subtle)',
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      width: `${widthPct}%`,
                      height: '100%',
                      background: color,
                      borderRadius: 99,
                    }}
                  />
                </div>
              </button>
            );
          })}
        </div>
      </div>
    );
  }

  // Donut Chart (<= 6 categories)
  const radius = 58;
  const circumference = 2 * Math.PI * radius;
  let cumulativeOffset = 0;

  return (
    <div className="chart-card" id="chart-knowledge-errors">
      <div className="chart-card-header">
        <div>
          <h2>错题知识点归类分布图（环形图）</h2>
          <span className="chart-subtitle">点击环形扇区或右侧图例联动筛选下方批改表</span>
        </div>
        {selectedTag && (
          <button type="button" className="btn btn-sm" onClick={() => onSelectTag(null)}>
            清除筛选
          </button>
        )}
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 20,
          flexWrap: 'wrap',
        }}
      >
        <svg
          width="160"
          height="160"
          viewBox="0 0 160 160"
          role="img"
          aria-label="错题知识点分布环形图"
          style={{ flexShrink: 0 }}
        >
          <circle
            cx="80"
            cy="80"
            r={radius}
            fill="none"
            stroke="var(--bg-subtle)"
            strokeWidth="22"
          />
          {wrongStats.map((item, idx) => {
            const fraction = item.wrong / totalWrongHits;
            const dashLength = fraction * circumference;
            const gap = wrongStats.length > 1 ? 2 : 0;
            const dashArray = `${Math.max(dashLength - gap, 1)} ${circumference}`;
            const strokeDashoffset = -cumulativeOffset;
            cumulativeOffset += dashLength;
            const color = DONUT_COLORS[idx % DONUT_COLORS.length];
            const isDimmed = selectedTag !== null && selectedTag !== item.tag;

            return (
              <circle
                key={item.tag}
                cx="80"
                cy="80"
                r={radius}
                fill="none"
                stroke={color}
                strokeWidth={selectedTag === item.tag ? 26 : 22}
                strokeDasharray={dashArray}
                strokeDashoffset={strokeDashoffset}
                transform="rotate(-90 80 80)"
                opacity={isDimmed ? 0.3 : 1}
                style={{ cursor: 'pointer', transition: 'all 180ms ease' }}
                onClick={() => toggleTag(item.tag)}
              >
                <title>
                  {item.tag}: 错 {item.wrong} 题 ({item.wrongShare}%)
                </title>
              </circle>
            );
          })}
          <text
            x="80"
            y="74"
            textAnchor="middle"
            fill="var(--wrong-accent)"
            fontSize="24"
            fontWeight="700"
            fontFamily="var(--font-mono)"
          >
            {totalWrongHits}
          </text>
          <text
            x="80"
            y="95"
            textAnchor="middle"
            fill="var(--text-muted)"
            fontSize="11.5"
          >
            错题标签次
          </text>
        </svg>

        <div style={{ flex: 1, minWidth: 160, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {wrongStats.map((item, idx) => {
            const color = DONUT_COLORS[idx % DONUT_COLORS.length];
            const isSelected = selectedTag === item.tag;
            return (
              <button
                key={item.tag}
                type="button"
                onClick={() => toggleTag(item.tag)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  padding: '6px 10px',
                  borderRadius: 6,
                  border: isSelected ? `1.5px solid ${color}` : '1px solid var(--border-subtle)',
                  background: isSelected ? 'var(--wrong-bg)' : 'var(--bg-canvas)',
                  fontSize: 13,
                  textAlign: 'left',
                  transition: 'all 150ms ease',
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <span
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: '50%',
                      background: color,
                      flexShrink: 0,
                    }}
                  />
                  <span style={{ fontWeight: isSelected ? 700 : 500 }}>{item.tag}</span>
                </span>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: 12, color: 'var(--wrong-fg)' }}>
                  {item.wrong}题 ({item.wrongShare}%)
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
