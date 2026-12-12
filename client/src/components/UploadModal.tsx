import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  Cpu,
  Eye,
  EyeOff,
  FileText,
  Image as ImageIcon,
  Loader2,
  Upload,
  X,
} from 'lucide-react';
import type { BrainConfigSummary, DriveFolder, PaperSummary } from '@speedquiz/shared';
import { api, ApiError } from '../lib/api';

interface UploadModalProps {
  folders: DriveFolder[];
  defaultFolderId: string;
  brainConfig: BrainConfigSummary | null;
  onClose: () => void;
  onUploaded: (paper: PaperSummary) => void;
  onOpenBrainSettings: () => void;
}

const IMAGE_EXT_RE = /\.(jpe?g|png|webp)$/i;

export const UploadModal: React.FC<UploadModalProps> = ({
  folders,
  defaultFolderId,
  brainConfig,
  onClose,
  onUploaded,
  onOpenBrainSettings,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [folderId, setFolderId] = useState(defaultFolderId || folders[0]?.id || '');
  const [title, setTitle] = useState('');
  const [dragging, setDragging] = useState(false);
  const [useDemoParser, setUseDemoParser] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<{
    message: string;
    code?: string;
    canFallbackToText?: boolean;
  } | null>(null);

  const hasImageFiles = files.some(
    (f) => f.type.startsWith('image/') || IMAGE_EXT_RE.test(f.name),
  );
  const activeSupportsImage = brainConfig?.activeModelSupportsImage ?? true;
  const visionBlocked = hasImageFiles && !activeSupportsImage && !useDemoParser;

  const handleFilesSelected = (incoming: FileList | File[]) => {
    const arr = Array.from(incoming);
    if (arr.length === 0) return;
    setFiles(arr);
    setError(null);
    if (!title && arr[0]) {
      setTitle(arr[0].name.replace(/\.[^/.]+$/, ''));
    }
  };

  const handleSubmit = async (e: React.FormEvent, textOnlyFallback = false) => {
    e.preventDefault();
    if (files.length === 0) {
      setError({ message: '请先选择至少一个试卷文件（PDF / DOCX / TXT / 图片）。' });
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const fd = new FormData();
      for (const file of files) {
        fd.append('files', file);
      }
      fd.append('folderId', folderId);
      if (title.trim()) fd.append('title', title.trim());
      if (textOnlyFallback) fd.append('textOnlyFallback', 'true');
      if (useDemoParser) fd.append('useDemoParser', 'true');

      const res = await api.uploadPaper(fd);
      onUploaded(res.paper);
    } catch (err) {
      if (err instanceof ApiError) {
        setError({
          message: err.message,
          code: err.code,
          canFallbackToText: Boolean(err.details?.canFallbackToText),
        });
      } else {
        setError({ message: err instanceof Error ? err.message : '拆卷失败，请稍后重试。' });
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="upload-title">
      <div className="modal-card">
        <div className="modal-header">
          <h2 id="upload-title">上传试卷 · AI 智能拆卷与归类</h2>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onClose}
            aria-label="关闭弹窗"
          >
            <X size={18} />
          </button>
        </div>

        {/* Active Brain Capability Banner */}
        {brainConfig && (
          <div
            className="alert-box alert-info"
            style={{ justifyContent: 'space-between', alignItems: 'center' }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <Cpu size={16} />
              <span>
                当前大脑：
                <strong>
                  {brainConfig.activeProvider}/{brainConfig.activeModelId}
                </strong>
              </span>
              {activeSupportsImage ? (
                <span className="badge badge-correct">
                  <Eye size={12} /> 支持识图
                </span>
              ) : (
                <span className="badge badge-warn">
                  <EyeOff size={12} /> 仅文本模型
                </span>
              )}
            </div>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                onClose();
                onOpenBrainSettings();
              }}
            >
              切换模型
            </button>
          </div>
        )}

        <form onSubmit={(e) => handleSubmit(e, false)}>
          <div className="form-field">
            <label className="form-label" htmlFor="upload-folder-select">
              归档至 Google Drive 分区文件夹
            </label>
            <select
              id="upload-folder-select"
              className="select"
              value={folderId}
              onChange={(e) => setFolderId(e.target.value)}
            >
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.path}
                </option>
              ))}
            </select>
          </div>

          <div className="form-field">
            <label className="form-label" htmlFor="upload-paper-title">
              试卷名称（可选，默认自动识别）
            </label>
            <input
              id="upload-paper-title"
              className="input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如：2026 计算机网络期中真题"
            />
          </div>

          <div className="form-field">
            <label className="form-label">选择试卷文件（支持 PDF / DOCX / TXT / 多张图片）</label>
            <div
              className={`dropzone ${dragging ? 'dragging' : ''}`}
              onClick={() => fileInputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                handleFilesSelected(e.dataTransfer.files);
              }}
            >
              <Upload size={26} color="var(--brand-primary)" />
              <p style={{ fontWeight: 600, marginTop: 8 }}>
                点击选择或拖拽试卷文件至此
              </p>
              <p style={{ fontSize: 12.5, color: 'var(--text-muted)', marginTop: 4 }}>
                支持 PDF、DOCX、TXT，或一次选中多张试卷图片（JPG / PNG / WebP）
              </p>
              <input
                ref={fileInputRef}
                id="upload-file-input"
                type="file"
                multiple
                accept=".pdf,.docx,.txt,.md,.jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp,application/pdf"
                style={{ display: 'none' }}
                onChange={(e) => e.target.files && handleFilesSelected(e.target.files)}
              />
            </div>

            {files.length > 0 && (
              <div
                style={{
                  marginTop: 10,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                {files.map((f, idx) => (
                  <div
                    key={`${f.name}-${idx}`}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '6px 10px',
                      borderRadius: 6,
                      background: 'var(--bg-subtle)',
                      fontSize: 13,
                    }}
                  >
                    <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      {f.type.startsWith('image/') || IMAGE_EXT_RE.test(f.name) ? (
                        <ImageIcon size={15} color="var(--brand-primary)" />
                      ) : (
                        <FileText size={15} color="var(--brand-primary)" />
                      )}
                      {f.name}
                    </span>
                    <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                      {(f.size / 1024).toFixed(1)} KB
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {visionBlocked && (
            <div className="alert-box alert-orange" role="alert">
              <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <strong>当前所选模型不支持直接识图</strong>
                <p style={{ marginTop: 4 }}>
                  您上传了图片格式试卷，但当前模型（{brainConfig?.activeProvider}/
                  {brainConfig?.activeModelId}）为纯文本模型。请切回支持视觉的模型（如 Google /
                  OpenAI / Anthropic 等）。
                </p>
                <button
                  type="button"
                  className="btn btn-sm btn-orange"
                  style={{ marginTop: 8 }}
                  onClick={() => {
                    onClose();
                    onOpenBrainSettings();
                  }}
                >
                  前往模型面板切换视觉模型
                </button>
              </div>
            </div>
          )}

          {error && (
            <div className="alert-box alert-orange" role="alert">
              <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
              <div style={{ flex: 1 }}>
                <div>{error.message}</div>
                <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                  {(error.code === 'VISION_NOT_SUPPORTED' ||
                    error.code === 'PROVIDER_NOT_CONFIGURED') && (
                    <button
                      type="button"
                      className="btn btn-sm btn-orange"
                      onClick={() => {
                        onClose();
                        onOpenBrainSettings();
                      }}
                    >
                      前往配置 / 切换 AI 大脑
                    </button>
                  )}
                  {error.canFallbackToText && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={(e) => handleSubmit(e, true)}
                    >
                      降级为纯文本提取并重试
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginTop: 12,
              marginBottom: 16,
              padding: '8px 10px',
              borderRadius: 6,
              background: 'var(--bg-canvas)',
              fontSize: 12.5,
              color: 'var(--text-secondary)',
            }}
          >
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={useDemoParser}
                onChange={(e) => setUseDemoParser(e.target.checked)}
                disabled={hasImageFiles}
              />
              <span>本地演示规则解析（仅限标准 TXT/DOCX 文本，无 API Key 时体验闭环）</span>
            </label>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <button type="button" className="btn" onClick={onClose} disabled={submitting}>
              取消
            </button>
            <button
              id="btn-submit-upload"
              type="submit"
              className="btn btn-primary"
              disabled={submitting || files.length === 0 || visionBlocked}
            >
              {submitting ? (
                <>
                  <Loader2 size={15} className="spin" /> 正在拆卷与知识点预归类...
                </>
              ) : (
                <>
                  <Upload size={15} /> 开始拆卷并归档至云盘
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
