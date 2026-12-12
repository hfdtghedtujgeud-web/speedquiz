import React, { useEffect, useState } from 'react';
import {
  Clock,
  FilePlus2,
  Folder,
  FolderOpen,
  FolderPlus,
  History,
  Play,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  AlertCircle,
} from 'lucide-react';
import type { ActiveDraft, DriveFolder, PaperSummary } from '@speedquiz/shared';
import { api, ApiError } from '../lib/api';
import { listAllLocalDraftIds } from '../lib/indexedDb';

interface WorkspaceViewProps {
  rootPath: string;
  storageMode: 'google_drive' | 'local_dev';
  folders: DriveFolder[];
  selectedFolderId: string | null;
  papers: PaperSummary[];
  loading: boolean;
  onSelectFolder: (folderId: string | null) => void;
  onCreateFolder: (name: string) => Promise<void>;
  onOpenUpload: () => void;
  onStartQuiz: (paperId: string, startMode: 'resume' | 'retry_all' | 'retry_wrong_latest' | 'retry_wrong_all') => void;
  onViewAttemptReport: (paperId: string, attemptId: string) => void;
  onRefresh: () => Promise<void>;
  onDeletePaper: (paperId: string) => Promise<void>;
}

export const WorkspaceView: React.FC<WorkspaceViewProps> = ({
  rootPath,
  storageMode,
  folders,
  selectedFolderId,
  papers,
  loading,
  onSelectFolder,
  onCreateFolder,
  onOpenUpload,
  onStartQuiz,
  onViewAttemptReport,
  onRefresh,
  onDeletePaper,
}) => {
  const [newFolderName, setNewFolderName] = useState('');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [localDrafts, setLocalDrafts] = useState<Record<string, ActiveDraft>>({});
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);
  const [historyMap, setHistoryMap] = useState<Record<string, PaperSummary['lastAttempt'][]>>({});
  const [reanalyzingId, setReanalyzingId] = useState<string | null>(null);
  const [bannerMsg, setBannerMsg] = useState<{ type: 'info' | 'orange'; text: string } | null>(
    null,
  );

  useEffect(() => {
    void listAllLocalDraftIds().then(setLocalDrafts);
  }, [papers]);

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    setCreatingFolder(true);
    try {
      await onCreateFolder(newFolderName.trim());
      setNewFolderName('');
    } finally {
      setCreatingFolder(false);
    }
  };

  const toggleHistory = async (paperId: string) => {
    if (expandedHistoryId === paperId) {
      setExpandedHistoryId(null);
      return;
    }
    setExpandedHistoryId(paperId);
    try {
      const blankRes = await api.getBlankPaper(paperId);
      setHistoryMap((prev) => ({
        ...prev,
        [paperId]: [...blankRes.paper.attemptHistory].reverse(),
      }));
    } catch {
      // ignore
    }
  };

  const handleReanalyze = async (paperId: string) => {
    setReanalyzingId(paperId);
    setBannerMsg(null);
    try {
      const res = await api.reanalyzeKnowledge(paperId);
      setBannerMsg({
        type: 'info',
        text: `已使用当前大脑（${res.analyzedBy}）重新归纳 ${res.knowledgeTaxonomy.length} 个知识点维度，既有做题进度与历史记录 100% 保留。`,
      });
      await onRefresh();
    } catch (err) {
      setBannerMsg({
        type: 'orange',
        text: err instanceof ApiError ? err.message : '重新归类知识点失败',
      });
    } finally {
      setReanalyzingId(null);
    }
  };

  const activeFolder = folders.find((f) => f.id === selectedFolderId);

  return (
    <div className="main-container">
      <div className="workspace-grid">
        {/* Left Partition Tree Sidebar */}
        <aside className="sidebar-panel" aria-label="Google Drive 分区总仓库">
          <div className="sidebar-header">
            <span className="sidebar-title">
              <FolderOpen size={15} color="var(--brand-primary)" />
              {storageMode === 'google_drive' ? 'Google Drive 总仓库' : '本地模拟总仓库'}
            </span>
          </div>
          <div className="repo-path-tag">{rootPath}</div>

          <div className="folder-list">
            <button
              type="button"
              id="folder-all"
              className={`folder-item ${selectedFolderId === null ? 'active' : ''}`}
              onClick={() => onSelectFolder(null)}
            >
              <span className="folder-item-left">
                <FolderOpen size={15} />
                <span>全部试卷</span>
              </span>
            </button>
            {folders.map((folder) => (
              <button
                key={folder.id}
                type="button"
                className={`folder-item ${selectedFolderId === folder.id ? 'active' : ''}`}
                onClick={() => onSelectFolder(folder.id)}
              >
                <span className="folder-item-left">
                  <Folder size={15} />
                  <span>{folder.name}</span>
                </span>
              </button>
            ))}
          </div>

          <form className="new-folder-form" onSubmit={handleCreateFolder}>
            <input
              id="input-new-folder"
              className="input"
              style={{ padding: '6px 9px', fontSize: 13 }}
              placeholder="新建分区（如：法考/英语）"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
            />
            <button
              id="btn-create-folder"
              type="submit"
              className="btn btn-sm"
              disabled={creatingFolder || !newFolderName.trim()}
              title="新建子文件夹分区"
            >
              <FolderPlus size={15} />
            </button>
          </form>
        </aside>

        {/* Right Papers Workspace */}
        <section>
          <div className="workspace-header">
            <div className="workspace-heading">
              <h1>{activeFolder ? activeFolder.name : '全部题库试卷'}</h1>
              <p>
                {activeFolder
                  ? `分区路径：${activeFolder.path} · 共 ${papers.length} 套试卷`
                  : `共 ${papers.length} 套标准化中立试卷 · 点击即速刷，零 AI 阻塞`}
              </p>
            </div>
            <div style={{ display: 'flex', gap: 10 }}>
              <button type="button" className="btn" onClick={() => void onRefresh()}>
                <RefreshCw size={15} /> 刷新
              </button>
              <button
                id="btn-open-upload"
                type="button"
                className="btn btn-primary"
                onClick={onOpenUpload}
              >
                <FilePlus2 size={16} /> 上传新试卷
              </button>
            </div>
          </div>

          {bannerMsg && (
            <div className={`alert-box alert-${bannerMsg.type}`} role="status">
              <AlertCircle size={17} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{bannerMsg.text}</span>
            </div>
          )}

          {loading ? (
            <div className="empty-state">正在读取题库仓库...</div>
          ) : papers.length === 0 ? (
            <div className="empty-state">
              <FilePlus2 size={32} color="var(--text-muted)" />
              <h3>该分区暂无试卷</h3>
              <p style={{ marginBottom: 18 }}>
                上传 PDF、DOCX、TXT 或试卷图片，AI 将自动去答案还原空白卷并完成知识点归类。
              </p>
              <button type="button" className="btn btn-primary" onClick={onOpenUpload}>
                <FilePlus2 size={15} /> 上传第一套试卷
              </button>
            </div>
          ) : (
            <div className="paper-list">
              {papers.map((paper) => {
                const localDraft = localDrafts[paper.paperId];
                const localAnswered = localDraft
                  ? Object.values(localDraft.answers).filter((a) => a.length > 0).length
                  : 0;
                const hasAnyDraft = paper.hasActiveDraft || Boolean(localDraft);
                const draftAnsweredCount = Math.max(paper.activeDraftAnsweredCount, localAnswered);
                const attempts = historyMap[paper.paperId] ?? [];

                return (
                  <article key={paper.paperId} className="paper-card">
                    <div className="paper-card-top">
                      <div>
                        <div className="paper-title-row">
                          <h2 className="paper-title">{paper.title}</h2>
                          {hasAnyDraft && (
                            <span className="badge badge-warn">
                              <Clock size={12} /> 未交卷草稿（已答 {draftAnsweredCount} 题）
                            </span>
                          )}
                          {paper.lastAttempt && (
                            <span
                              className={`badge ${
                                paper.lastAttempt.wrongQuestionIds.length === 0
                                  ? 'badge-correct'
                                  : 'badge-wrong'
                              }`}
                            >
                              上次：{paper.lastAttempt.correctCount}/{paper.lastAttempt.totalCount} 正确
                              {paper.lastAttempt.score !== null
                                ? ` · ${paper.lastAttempt.score} 分`
                                : ''}
                            </span>
                          )}
                        </div>
                        <div className="paper-meta">
                          <span>分区：{paper.driveFolderPath}</span>
                          <span>题量：{paper.questionCount} 题</span>
                          <span>历史刷题：{paper.attemptCount} 次</span>
                          <span>
                            解析溯源：<code>{paper.parsedBy}</code>
                          </span>
                        </div>
                      </div>

                      <div style={{ display: 'flex', gap: 4 }}>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          title="使用当前 AI 大脑重新归类知识点"
                          disabled={reanalyzingId === paper.paperId}
                          onClick={() => void handleReanalyze(paper.paperId)}
                        >
                          <Sparkles size={14} />
                          {reanalyzingId === paper.paperId ? '归类中...' : '重归类'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger-ghost btn-sm"
                          title="删除试卷"
                          onClick={() => {
                            if (window.confirm(`确定要从仓库中删除《${paper.title}》吗？`)) {
                              void onDeletePaper(paper.paperId);
                            }
                          }}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>

                    <div className="taxonomy-row">
                      {paper.knowledgeTaxonomy.map((tag) => (
                        <span key={tag} className="badge badge-neutral">
                          {tag}
                        </span>
                      ))}
                    </div>

                    <div className="paper-card-footer">
                      <div className="paper-actions">
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={() => onStartQuiz(paper.paperId, 'resume')}
                        >
                          <Play size={15} />
                          {hasAnyDraft ? '继续刷题（恢复进度）' : '开始刷题'}
                        </button>

                        {paper.attemptCount > 0 && (
                          <>
                            <button
                              type="button"
                              className="btn"
                              onClick={() => onStartQuiz(paper.paperId, 'retry_all')}
                            >
                              <RotateCcw size={14} /> 一键重刷整卷
                            </button>

                            {paper.latestWrongCount > 0 && (
                              <button
                                type="button"
                                className="btn btn-orange"
                                onClick={() => onStartQuiz(paper.paperId, 'retry_wrong_latest')}
                              >
                                仅重刷上次错题 ({paper.latestWrongCount})
                              </button>
                            )}

                            {paper.cumulativeWrongCount > paper.latestWrongCount && (
                              <button
                                type="button"
                                className="btn"
                                style={{
                                  borderColor: 'var(--wrong-border)',
                                  color: 'var(--wrong-fg)',
                                }}
                                onClick={() => onStartQuiz(paper.paperId, 'retry_wrong_all')}
                              >
                                重刷累计错题 ({paper.cumulativeWrongCount})
                              </button>
                            )}
                          </>
                        )}
                      </div>

                      {paper.attemptCount > 0 && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => void toggleHistory(paper.paperId)}
                        >
                          <History size={14} />
                          {expandedHistoryId === paper.paperId
                            ? '收起历史记录'
                            : `查看历史记录 (${paper.attemptCount})`}
                        </button>
                      )}
                    </div>

                    {expandedHistoryId === paper.paperId && attempts.length > 0 && (
                      <div className="history-strip">
                        {attempts.map((att) => {
                          if (!att) return null;
                          const acc =
                            att.totalCount > 0
                              ? Math.round((att.correctCount / att.totalCount) * 1000) / 10
                              : 0;
                          return (
                            <div key={att.attemptId} className="history-row">
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                <span style={{ color: 'var(--text-muted)' }}>
                                  {new Date(att.submittedAt).toLocaleString('zh-CN')}
                                </span>
                                <span className="badge badge-neutral">
                                  {att.mode === 'wrong_only' ? '错题专练' : '整卷'}
                                </span>
                                <span className="badge badge-neutral">
                                  {att.scoringMode === 'scored' ? '计分模式' : '纯对错'}
                                </span>
                                <strong>
                                  {att.correctCount}/{att.totalCount}（{acc}%）
                                </strong>
                                {att.score !== null && (
                                  <span className="badge badge-brand">得分：{att.score}</span>
                                )}
                                {att.wrongQuestionIds.length > 0 && (
                                  <span className="badge badge-wrong">
                                    错 {att.wrongQuestionIds.length} 题
                                  </span>
                                )}
                              </div>
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => onViewAttemptReport(paper.paperId, att.attemptId)}
                              >
                                查看批改报告
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
