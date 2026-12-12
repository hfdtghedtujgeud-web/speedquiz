import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { BrainConfigSummary, OAuthWebMode, ProviderInfo } from '@speedquiz/shared';
import { api, ApiError, type OAuthSessionResponse } from '../lib/api';

interface BrainSettingsViewProps {
  config: BrainConfigSummary | null;
  onConfigUpdated: (next: BrainConfigSummary) => void;
}

const CATEGORY_LABELS: Record<ProviderInfo['category'], string> = {
  google: 'Google 官方系列',
  international: '国际主流大模型与订阅账号',
  domestic: '国内主流大模型与订阅账号',
  custom: '自定义 OpenAI 兼容端点（Ollama / vLLM / 中转）',
};

function renderWebOAuthBadge(mode?: OAuthWebMode) {
  switch (mode) {
    case 'device_code':
      return <span className="badge badge-correct">公网网页直通 · 设备码登录</span>;
    case 'copy_code':
      return <span className="badge badge-correct">公网网页直通 · 复制授权码</span>;
    case 'paste_redirect_url':
      return <span className="badge badge-brand">网页可用 · 粘贴回调链接</span>;
    case 'requires_approved_client':
      return <span className="badge badge-warn">需 Google 审批 Client</span>;
    default:
      return null;
  }
}

export const BrainSettingsView: React.FC<BrainSettingsViewProps> = ({
  config,
  onConfigUpdated,
}) => {
  const [selectedModelByProvider, setSelectedModelByProvider] = useState<Record<string, string>>(
    {},
  );
  const [apiKeyDrafts, setApiKeyDrafts] = useState<Record<string, string>>({});
  const [busyProvider, setBusyProvider] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'info' | 'orange'; text: string } | null>(null);

  // Optional Google AI Ultra approved Desktop client drawer
  const [showUltraForm, setShowUltraForm] = useState(false);
  const [ultraClientId, setUltraClientId] = useState('');
  const [ultraClientSecret, setUltraClientSecret] = useState('');

  // Custom OpenAI-compatible endpoint form
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customBaseUrl, setCustomBaseUrl] = useState('http://localhost:11434/v1');
  const [customModelId, setCustomModelId] = useState('');
  const [customApiKey, setCustomApiKey] = useState('');
  const [customSupportsImage, setCustomSupportsImage] = useState(false);

  // Interactive OAuth session modal
  const [oauthSession, setOauthSession] = useState<OAuthSessionResponse['session'] | null>(null);
  const [oauthInput, setOauthInput] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);

  useEffect(() => {
    if (!config) return;
    setSelectedModelByProvider((prev) => {
      const next = { ...prev };
      for (const p of config.providers) {
        if (!next[p.id] && p.models.length > 0) {
          next[p.id] =
            p.id === config.activeProvider
              ? config.activeModelId
              : p.models[0]?.id ?? '';
        }
      }
      return next;
    });
  }, [config]);

  // Poll active OAuth session until completed/failed
  useEffect(() => {
    if (!oauthSession || oauthSession.status === 'completed' || oauthSession.status === 'failed') {
      return;
    }
    const timer = window.setInterval(() => {
      void api
        .pollOAuth(oauthSession.sessionId)
        .then((res) => {
          setOauthSession(res.session);
          if (res.session.status === 'completed') {
            void api.getBrainConfig().then(onConfigUpdated);
          }
        })
        .catch(() => undefined);
    }, 1500);
    return () => window.clearInterval(timer);
  }, [oauthSession, onConfigUpdated]);

  if (!config) {
    return (
      <div className="main-container">
        <div className="empty-state">正在加载多厂商 AI 大脑配置...</div>
      </div>
    );
  }

  const handleActivate = async (providerId: string) => {
    const modelId = selectedModelByProvider[providerId];
    if (!modelId) return;
    setBusyProvider(providerId);
    setNotice(null);
    try {
      const updated = await api.setActiveBrain(providerId, modelId);
      onConfigUpdated(updated);
      setNotice({
        type: 'info',
        text: `已热切换默认大脑为 ${providerId}/${modelId}。所有既有试卷、进度与统计图表 100% 兼容，零迁移成本。`,
      });
    } catch (err) {
      setNotice({
        type: 'orange',
        text: err instanceof ApiError ? err.message : '切换模型失败',
      });
    } finally {
      setBusyProvider(null);
    }
  };

  const handleSaveKey = async (providerId: string) => {
    const key = (apiKeyDrafts[providerId] ?? '').trim();
    if (!key) return;
    setBusyProvider(providerId);
    setNotice(null);
    try {
      const updated = await api.setProviderApiKey(providerId, key);
      onConfigUpdated(updated);
      setApiKeyDrafts((prev) => ({ ...prev, [providerId]: '' }));
      setNotice({
        type: 'info',
        text: `已将 ${providerId} 的 API Key 经后端 AES-256-GCM 加密持久化保存。`,
      });
    } catch (err) {
      setNotice({
        type: 'orange',
        text: err instanceof ApiError ? err.message : '保存 API Key 失败',
      });
    } finally {
      setBusyProvider(null);
    }
  };

  const handleClearCredential = async (providerId: string) => {
    setBusyProvider(providerId);
    try {
      const updated = await api.clearProviderCredential(providerId);
      onConfigUpdated(updated);
      setNotice({ type: 'info', text: `已清除 ${providerId} 的已保存凭证。` });
    } finally {
      setBusyProvider(null);
    }
  };

  const handleStartOAuth = async (providerId: string) => {
    setBusyProvider(providerId);
    setNotice(null);
    try {
      const res = await api.startOAuth(providerId, { preferWebFlow: true });
      setOauthSession(res.session);
      setOauthInput('');
    } catch (err) {
      setNotice({
        type: 'orange',
        text: err instanceof ApiError ? err.message : '启动订阅登录失败',
      });
    } finally {
      setBusyProvider(null);
    }
  };

  const handleSubmitOAuthValue = async (value: string) => {
    if (!oauthSession) return;
    try {
      const res = await api.submitOAuthInput(oauthSession.sessionId, value);
      setOauthSession(res.session);
      setOauthInput('');
    } catch (err) {
      setNotice({
        type: 'orange',
        text: err instanceof Error ? err.message : '提交授权码失败',
      });
    }
  };

  const handleCloseOAuthModal = () => {
    if (
      oauthSession &&
      oauthSession.status !== 'completed' &&
      oauthSession.status !== 'failed'
    ) {
      void api.cancelOAuth(oauthSession.sessionId).catch(() => undefined);
    }
    setOauthSession(null);
    setOauthInput('');
  };

  const handleSaveUltraClient = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyProvider('google-ai-ultra');
    setNotice(null);
    try {
      const updated = await api.configureGoogleAiUltraClient(ultraClientId, ultraClientSecret);
      onConfigUpdated(updated);
      setShowUltraForm(false);
      setUltraClientId('');
      setUltraClientSecret('');
      setNotice({
        type: 'info',
        text: '已保存 Google AI Ultra Desktop OAuth Client，现在可点击「OAuth 订阅登录」开始授权。',
      });
    } catch (err) {
      setNotice({
        type: 'orange',
        text: err instanceof ApiError ? err.message : '保存 Google AI Ultra Client 失败',
      });
    } finally {
      setBusyProvider(null);
    }
  };

  const handleAddCustomEndpoint = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    try {
      const updated = await api.addCustomEndpoint({
        name: customName,
        baseUrl: customBaseUrl,
        modelId: customModelId,
        apiKey: customApiKey || undefined,
        supportsImage: customSupportsImage,
      });
      onConfigUpdated(updated);
      setShowCustomForm(false);
      setCustomName('');
      setCustomModelId('');
      setCustomApiKey('');
      setNotice({
        type: 'info',
        text: '已通过 pi-ai createProvider() 挂载自定义 OpenAI 兼容端点并设为当前大脑。',
      });
    } catch (err) {
      setNotice({
        type: 'orange',
        text: err instanceof ApiError ? err.message : '添加自定义端点失败',
      });
    }
  };

  const subscriptionQuickList = config.providers.filter(
    (p) => p.oauthWebMode === 'device_code' || p.oauthWebMode === 'copy_code',
  );

  const grouped: Record<ProviderInfo['category'], ProviderInfo[]> = {
    google: [],
    international: [],
    domestic: [],
    custom: [],
  };
  for (const p of config.providers) {
    grouped[p.category].push(p);
  }

  const deviceCodeEvent = oauthSession?.events.find((e) => e.type === 'device_code');
  const authUrlEvent = oauthSession?.events.find((e) => e.type === 'auth_url');

  return (
    <div className="main-container">
      {/* Active Brain Banner */}
      <div className="settings-hero">
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
            <Cpu size={18} color="var(--brand-primary)" />
            <h1 style={{ fontSize: 19, fontWeight: 700 }}>AI 大脑配置 · 订阅账号免 Key 接入</h1>
          </div>
          <p style={{ fontSize: 13.5, color: 'var(--text-secondary)' }}>
            优先支持直接用你的 <strong>ChatGPT Plus/Pro（OpenAI Codex）、GitHub Copilot、Claude Pro/Max、Kimi Code</strong> 订阅账号在公网网页端登录拆卷；API Key 仅作可选兜底。
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div
            style={{
              padding: '8px 14px',
              borderRadius: 10,
              background: 'var(--brand-soft)',
              border: '1px solid var(--brand-border)',
              fontSize: 13,
            }}
          >
            <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>当前激活大脑</div>
            <div
              style={{
                fontWeight: 700,
                color: 'var(--brand-primary)',
                fontFamily: 'var(--font-mono)',
              }}
            >
              {config.activeProvider} / {config.activeModelId}
            </div>
          </div>
          <span
            className={`badge ${config.activeModelSupportsImage ? 'badge-correct' : 'badge-warn'}`}
          >
            {config.activeModelSupportsImage ? (
              <>
                <Eye size={13} /> 当前支持识图
              </>
            ) : (
              <>
                <EyeOff size={13} /> 当前仅文本
              </>
            )}
          </span>
          <button
            id="btn-add-custom-endpoint"
            type="button"
            className="btn"
            onClick={() => setShowCustomForm((v) => !v)}
          >
            <Plus size={15} /> 添加 OpenAI 兼容端点
          </button>
        </div>
      </div>

      {/* Quick Public-Web Subscription Login Strip */}
      {subscriptionQuickList.length > 0 && (
        <section
          className="paper-card"
          style={{
            marginBottom: 22,
            background: 'linear-gradient(180deg, #ffffff 0%, #f7fbfd 100%)',
            borderColor: 'var(--brand-border)',
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
              marginBottom: 12,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Sparkles size={17} color="var(--brand-primary)" />
              <strong style={{ fontSize: 15 }}>
                推荐：公网网页免 API Key 一键订阅登录（无需 localhost 回调）
              </strong>
            </div>
            <a
              href="https://aistudio.google.com/apikey"
              target="_blank"
              rel="noreferrer"
              className="btn btn-ghost btn-sm"
              style={{ textDecoration: 'none', color: 'var(--brand-primary)' }}
            >
              或免费申请 Google Gemini API Key <ExternalLink size={13} />
            </a>
          </div>

          <div
            style={{
              display: 'flex',
              gap: 10,
              flexWrap: 'wrap',
            }}
          >
            {subscriptionQuickList.map((p) => (
              <button
                key={p.id}
                id={`btn-quick-oauth-${p.id}`}
                type="button"
                className={
                  p.authStatus === 'oauth_connected' ? 'btn btn-sm' : 'btn btn-primary btn-sm'
                }
                disabled={busyProvider === p.id}
                onClick={() => void handleStartOAuth(p.id)}
              >
                {p.authStatus === 'oauth_connected' ? (
                  <>
                    <CheckCircle2 size={14} color="var(--correct-fg)" /> {p.name}（已登录）
                  </>
                ) : (
                  <>登录 {p.name}</>
                )}
              </button>
            ))}
          </div>
        </section>
      )}

      {notice && (
        <div className={`alert-box alert-${notice.type}`} role="status">
          <ShieldCheck size={17} style={{ flexShrink: 0, marginTop: 2 }} />
          <span>{notice.text}</span>
        </div>
      )}

      {/* Custom OpenAI-compatible Endpoint Form */}
      {showCustomForm && (
        <form
          onSubmit={handleAddCustomEndpoint}
          className="paper-card"
          style={{ marginBottom: 22, borderColor: 'var(--brand-border)' }}
        >
          <h2 style={{ fontSize: 15.5, fontWeight: 700, marginBottom: 14 }}>
            接入任意 OpenAI 兼容自定义端点（Ollama / vLLM / 自建中转）
          </h2>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
              gap: 12,
            }}
          >
            <div className="form-field">
              <label className="form-label">端点显示名称</label>
              <input
                className="input"
                required
                placeholder="例如：本地 Ollama / 公司内网 vLLM"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
              />
            </div>
            <div className="form-field">
              <label className="form-label">Base URL</label>
              <input
                className="input"
                required
                placeholder="http://localhost:11434/v1"
                value={customBaseUrl}
                onChange={(e) => setCustomBaseUrl(e.target.value)}
              />
            </div>
            <div className="form-field">
              <label className="form-label">模型 ID</label>
              <input
                className="input"
                required
                placeholder="例如：qwen2.5:14b 或 llama-3.1-8b"
                value={customModelId}
                onChange={(e) => setCustomModelId(e.target.value)}
              />
            </div>
            <div className="form-field">
              <label className="form-label">API Key（本地无鉴权可留空）</label>
              <input
                className="input"
                type="password"
                placeholder="可选"
                value={customApiKey}
                onChange={(e) => setCustomApiKey(e.target.value)}
              />
            </div>
          </div>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginTop: 8,
            }}
          >
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13.5 }}>
              <input
                type="checkbox"
                checked={customSupportsImage}
                onChange={(e) => setCustomSupportsImage(e.target.checked)}
              />
              该端点模型支持图像输入（Vision）
            </label>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="btn" onClick={() => setShowCustomForm(false)}>
                取消
              </button>
              <button type="submit" className="btn btn-primary">
                保存并启用
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Provider Groups */}
      {(['google', 'international', 'domestic', 'custom'] as const).map((cat) => {
        const list = grouped[cat];
        if (list.length === 0) return null;
        return (
          <section key={cat} className="provider-section">
            <h2 className="provider-section-title">{CATEGORY_LABELS[cat]}</h2>
            <div className="provider-grid">
              {list.map((provider) => {
                const isActive = config.activeProvider === provider.id;
                const chosenModelId =
                  selectedModelByProvider[provider.id] ?? provider.models[0]?.id ?? '';
                const chosenModel = provider.models.find((m) => m.id === chosenModelId);
                const isUltraUnapproved =
                  provider.id === 'google-ai-ultra' && !provider.oauthSupported;

                return (
                  <article
                    key={provider.id}
                    className={`provider-card ${isActive ? 'is-active' : ''}`}
                  >
                    <div className="provider-card-head">
                      <div>
                        <div className="provider-name">{provider.name}</div>
                        <div className="provider-id">
                          id: {provider.id}
                          {provider.customBaseUrl ? ` · ${provider.customBaseUrl}` : ''}
                        </div>
                      </div>

                      <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                        {provider.authStatus === 'oauth_connected' ? (
                          <span className="badge badge-correct">
                            <CheckCircle2 size={12} /> OAuth 已登录
                          </span>
                        ) : provider.authStatus === 'configured' ? (
                          <span className="badge badge-correct">
                            <CheckCircle2 size={12} /> 已配置
                          </span>
                        ) : (
                          <span className="badge badge-neutral">
                            <XCircle size={12} /> 未配置
                          </span>
                        )}

                        {provider.isCustom && (
                          <button
                            type="button"
                            className="btn btn-danger-ghost btn-sm"
                            title="移除自定义端点"
                            onClick={() =>
                              void api.removeCustomEndpoint(provider.id).then(onConfigUpdated)
                            }
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Honest Web OAuth Compatibility Badge & Hint */}
                    {provider.oauthWebMode && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        <div>{renderWebOAuthBadge(provider.oauthWebMode)}</div>
                        {provider.oauthWebHint && (
                          <p style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                            {provider.oauthWebHint}
                          </p>
                        )}
                      </div>
                    )}

                    {/* Google AI Ultra optional approved Desktop Client form */}
                    {isUltraUnapproved && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {!showUltraForm ? (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => setShowUltraForm(true)}
                          >
                            我已有 Google 审批通过的 Desktop Client，点此填入
                          </button>
                        ) : (
                          <form
                            onSubmit={handleSaveUltraClient}
                            style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
                          >
                            <input
                              className="input"
                              style={{ fontSize: 12.5, padding: '6px 9px' }}
                              placeholder="已获批 Desktop OAuth Client ID"
                              value={ultraClientId}
                              onChange={(e) => setUltraClientId(e.target.value)}
                              required
                            />
                            <input
                              className="input"
                              style={{ fontSize: 12.5, padding: '6px 9px' }}
                              type="password"
                              placeholder="已获批 Desktop OAuth Client Secret"
                              value={ultraClientSecret}
                              onChange={(e) => setUltraClientSecret(e.target.value)}
                              required
                            />
                            <div style={{ display: 'flex', gap: 6 }}>
                              <button type="submit" className="btn btn-primary btn-sm">
                                保存并启用
                              </button>
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => setShowUltraForm(false)}
                              >
                                取消
                              </button>
                            </div>
                          </form>
                        )}
                      </div>
                    )}

                    {/* Model Selector */}
                    {provider.models.length > 0 && (
                      <div>
                        <select
                          className="select"
                          style={{ fontSize: 13 }}
                          value={chosenModelId}
                          onChange={(e) =>
                            setSelectedModelByProvider((prev) => ({
                              ...prev,
                              [provider.id]: e.target.value,
                            }))
                          }
                          aria-label={`${provider.name} 模型选择`}
                        >
                          {provider.models.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.id} {m.supportsImage ? '· [识图]' : '· [纯文本]'}
                            </option>
                          ))}
                        </select>
                        {chosenModel && (
                          <div
                            style={{
                              display: 'flex',
                              gap: 8,
                              marginTop: 6,
                              fontSize: 11.5,
                              color: 'var(--text-muted)',
                            }}
                          >
                            <span>
                              能力：{chosenModel.supportsImage ? '多模态识图 + 文本' : '仅文本'}
                            </span>
                            <span>上下文：{Math.round(chosenModel.contextWindow / 1000)}K</span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Optional API Key Fallback Input */}
                    {provider.authType !== 'oauth' && (
                      <div className="key-form-row">
                        <input
                          className="input"
                          style={{ fontSize: 12.5, padding: '6px 10px' }}
                          type="password"
                          placeholder={
                            provider.envVarHint
                              ? `可选 API Key（${provider.envVarHint}）`
                              : '可选 API Key（后端加密保存）'
                          }
                          value={apiKeyDrafts[provider.id] ?? ''}
                          onChange={(e) =>
                            setApiKeyDrafts((prev) => ({
                              ...prev,
                              [provider.id]: e.target.value,
                            }))
                          }
                        />
                        <button
                          type="button"
                          className="btn btn-sm"
                          disabled={
                            busyProvider === provider.id || !(apiKeyDrafts[provider.id] ?? '').trim()
                          }
                          onClick={() => void handleSaveKey(provider.id)}
                        >
                          <KeyRound size={13} /> 保存
                        </button>
                      </div>
                    )}

                    {/* Card Footer Actions */}
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 8,
                        marginTop: 'auto',
                        paddingTop: 4,
                        flexWrap: 'wrap',
                      }}
                    >
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                        {provider.oauthSupported && (
                          <button
                            id={`btn-oauth-${provider.id}`}
                            type="button"
                            className="btn btn-primary btn-sm"
                            disabled={busyProvider === provider.id}
                            onClick={() => void handleStartOAuth(provider.id)}
                          >
                            订阅 OAuth 登录
                          </button>
                        )}
                        {provider.apiKeyConsoleUrl && (
                          <a
                            href={provider.apiKeyConsoleUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="btn btn-ghost btn-sm"
                            style={{ textDecoration: 'none' }}
                          >
                            获取 Key <ExternalLink size={12} />
                          </a>
                        )}
                        {provider.authStatus !== 'unconfigured' && !provider.isCustom && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            disabled={busyProvider === provider.id}
                            onClick={() => void handleClearCredential(provider.id)}
                          >
                            清除凭证
                          </button>
                        )}
                      </div>

                      {provider.models.length > 0 && (
                        <button
                          type="button"
                          className={`btn btn-sm ${isActive ? '' : 'btn-primary'}`}
                          disabled={busyProvider === provider.id || !chosenModelId}
                          onClick={() => void handleActivate(provider.id)}
                        >
                          {isActive && config.activeModelId === chosenModelId
                            ? '当前已启用'
                            : '切换为此大脑'}
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        );
      })}

      {/* Public-Web-Ready Interactive OAuth Modal */}
      {oauthSession && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-card">
            <div className="modal-header">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <h2>订阅账号 OAuth 登录：{oauthSession.providerId}</h2>
                {renderWebOAuthBadge(oauthSession.oauthWebMode)}
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={handleCloseOAuthModal}
              >
                关闭
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {/* Device Code Card (OpenAI Codex / GitHub Copilot / Kimi Code) */}
              {deviceCodeEvent && (
                <div
                  style={{
                    background: 'var(--brand-soft)',
                    border: '1.5px solid var(--brand-border)',
                    borderRadius: 'var(--radius-md)',
                    padding: '18px 20px',
                    textAlign: 'center',
                  }}
                >
                  <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginBottom: 8 }}>
                    第 1 步：复制下方设备验证码，然后点击按钮前往官方页面粘贴确认
                  </div>
                  <div
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 10,
                      background: '#ffffff',
                      border: '1px solid var(--border-strong)',
                      borderRadius: 8,
                      padding: '10px 18px',
                      marginBottom: 14,
                    }}
                  >
                    <strong
                      id="oauth-device-code"
                      style={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: 24,
                        letterSpacing: '0.12em',
                        color: 'var(--brand-primary)',
                      }}
                    >
                      {deviceCodeEvent.userCode}
                    </strong>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        if (deviceCodeEvent.userCode) {
                          void navigator.clipboard.writeText(deviceCodeEvent.userCode);
                          setCopiedCode(true);
                          window.setTimeout(() => setCopiedCode(false), 2000);
                        }
                      }}
                    >
                      {copiedCode ? <Check size={14} /> : <Copy size={14} />}
                      {copiedCode ? '已复制' : '复制'}
                    </button>
                  </div>

                  {deviceCodeEvent.verificationUri && (
                    <div>
                      <a
                        href={deviceCodeEvent.verificationUri}
                        target="_blank"
                        rel="noreferrer"
                        className="btn btn-primary"
                        style={{ textDecoration: 'none' }}
                      >
                        打开官方授权页输入设备码 <ExternalLink size={15} />
                      </a>
                    </div>
                  )}

                  {oauthSession.status === 'pending' && (
                    <div
                      style={{
                        marginTop: 12,
                        fontSize: 12.5,
                        color: 'var(--text-muted)',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                      }}
                    >
                      <Loader2 size={14} /> 正在自动监听授权结果，确认后将自动完成并切换为此大脑...
                    </div>
                  )}
                </div>
              )}

              {/* Auth URL Card (Anthropic Copy Code / OpenAI ChatGPT / OpenRouter / Google AI Ultra) */}
              {authUrlEvent?.url && (
                <div className="alert-box alert-info" style={{ marginBottom: 0 }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontWeight: 600, marginBottom: 6 }}>
                      第 1 步：点击下方链接在新标签页完成官方账号授权
                    </div>
                    <a
                      href={authUrlEvent.url}
                      target="_blank"
                      rel="noreferrer"
                      className="btn btn-primary btn-sm"
                      style={{ textDecoration: 'none', marginBottom: 8 }}
                    >
                      打开官方 OAuth 授权页 <ExternalLink size={14} />
                    </a>
                    {oauthSession.oauthWebMode === 'paste_redirect_url' && (
                      <p style={{ fontSize: 12.5, marginTop: 6, lineHeight: 1.55 }}>
                        <AlertTriangle
                          size={13}
                          style={{ verticalAlign: 'middle', marginRight: 4 }}
                        />
                        公网网页提示：授权确认后浏览器会跳转至 <code>127.0.0.1</code> 并显示「无法访问此网站」（属正常现象）。请直接<strong>复制浏览器地址栏中的完整 URL</strong> 粘贴到下方输入框提交即可完成登录！
                      </p>
                    )}
                    {oauthSession.oauthWebMode === 'copy_code' && (
                      <p style={{ fontSize: 12.5, marginTop: 6, lineHeight: 1.55 }}>
                        授权完成后，官方页面会显示一串授权码（如 <code>code#state</code>），请复制并粘贴到下方输入框。
                      </p>
                    )}
                  </div>
                </div>
              )}

              {/* Select Prompt Buttons (if a provider asks to choose login method) */}
              {oauthSession.pendingPrompt?.type === 'select' &&
                oauthSession.pendingPrompt.options && (
                  <div>
                    <div className="form-label">{oauthSession.pendingPrompt.message}</div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {oauthSession.pendingPrompt.options.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          className="btn"
                          style={{ justifyContent: 'flex-start' }}
                          onClick={() => void handleSubmitOAuthValue(opt.id)}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

              {/* Text / Manual Code Prompt Input */}
              {oauthSession.pendingPrompt && oauthSession.pendingPrompt.type !== 'select' && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSubmitOAuthValue(oauthInput);
                  }}
                >
                  <label className="form-label">{oauthSession.pendingPrompt.message}</label>
                  <div className="key-form-row">
                    <input
                      id="oauth-manual-input"
                      className="input"
                      value={oauthInput}
                      onChange={(e) => setOauthInput(e.target.value)}
                      placeholder={
                        oauthSession.pendingPrompt.placeholder || '粘贴完整回调 URL 或授权码'
                      }
                    />
                    <button type="submit" className="btn btn-primary">
                      提交完成
                    </button>
                  </div>
                </form>
              )}

              {oauthSession.status === 'completed' && (
                <div
                  className="alert-box"
                  style={{
                    background: 'var(--correct-bg)',
                    border: '1px solid var(--correct-border)',
                    color: 'var(--correct-fg)',
                    marginBottom: 0,
                  }}
                >
                  <CheckCircle2 size={18} />
                  <span>
                    订阅账号 OAuth 授权成功！令牌已加密保存并自动设为当前大脑，后续将由 pi-ai 自动刷新。
                  </span>
                </div>
              )}

              {oauthSession.status === 'failed' && (
                <div className="alert-box alert-orange" style={{ marginBottom: 0 }}>
                  <AlertTriangle size={18} />
                  <span>授权未完成：{oauthSession.error || '请重试'}</span>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
