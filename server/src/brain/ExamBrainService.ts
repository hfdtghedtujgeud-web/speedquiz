import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  createModels,
  createProvider,
  validateToolCall,
  type Api,
  type AssistantMessage,
  type AuthEvent,
  type AuthPrompt,
  type Context,
  type CredentialStore,
  type ImageContent,
  type JsonObject,
  type Model,
  type MutableModels,
  type TextContent,
  type ToolCall,
} from '@earendil-works/pi-ai';
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy';
import { anthropicProvider } from '@earendil-works/pi-ai/providers/anthropic';
import { cloudflareWorkersAIProvider } from '@earendil-works/pi-ai/providers/cloudflare-workers-ai';
import { deepseekProvider } from '@earendil-works/pi-ai/providers/deepseek';
import { githubCopilotProvider } from '@earendil-works/pi-ai/providers/github-copilot';
import { googleProvider } from '@earendil-works/pi-ai/providers/google';
import { googleAiUltraProvider } from '@earendil-works/pi-ai/providers/google-ai-ultra';
import { googleVertexProvider } from '@earendil-works/pi-ai/providers/google-vertex';
import { groqProvider } from '@earendil-works/pi-ai/providers/groq';
import { kimiCodingProvider } from '@earendil-works/pi-ai/providers/kimi-coding';
import { mistralProvider } from '@earendil-works/pi-ai/providers/mistral';
import { moonshotaiProvider } from '@earendil-works/pi-ai/providers/moonshotai';
import { openaiProvider } from '@earendil-works/pi-ai/providers/openai';
import { openaiCodexProvider } from '@earendil-works/pi-ai/providers/openai-codex';
import { openrouterProvider } from '@earendil-works/pi-ai/providers/openrouter';
import { qwenTokenPlanProvider } from '@earendil-works/pi-ai/providers/qwen-token-plan';
import { qwenTokenPlanCnProvider } from '@earendil-works/pi-ai/providers/qwen-token-plan-cn';
import { xaiProvider } from '@earendil-works/pi-ai/providers/xai';
import type {
  BrainConfigSummary,
  ExamPaper,
  ModelInfo,
  OAuthWebMode,
  ProviderAuthStatus,
  ProviderInfo,
  Question,
} from '@speedquiz/shared';
import { RuntimeConfigStore } from '../config/runtimeConfig.js';
import type { ExtractedDocumentContent } from './documentExtractor.js';
import { EncryptedFileCredentialStore } from './EncryptedCredentialStore.js';
import {
  normalizeParsedQuestions,
  parseExamTool,
  retagKnowledgeTool,
  type ParsedExamOutput,
  type RetagKnowledgeOutput,
} from './examSchema.js';

export interface CustomEndpointConfig {
  id: string;
  name: string;
  baseUrl: string;
  modelId: string;
  modelName: string;
  supportsImage: boolean;
  contextWindow: number;
}

interface PersistedBrainSettings {
  activeProvider: string;
  activeModelId: string;
  customEndpoints: CustomEndpointConfig[];
  googleAiUltraClient?: {
    clientId: string;
    clientSecret: string;
  };
}

export class BrainServiceError extends Error {
  readonly code:
    | 'VISION_NOT_SUPPORTED'
    | 'MODEL_NOT_FOUND'
    | 'PROVIDER_NOT_CONFIGURED'
    | 'PARSE_VALIDATION_FAILED'
    | 'AI_REQUEST_FAILED'
    | 'SCANNED_PDF_NEEDS_IMAGES';
  readonly statusCode: number;
  readonly details?: Record<string, unknown>;

  constructor(
    code: BrainServiceError['code'],
    message: string,
    statusCode = 400,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'BrainServiceError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

interface ProviderCatalogMeta {
  id: string;
  displayName: string;
  category: ProviderInfo['category'];
  envVarHint?: string;
  oauthWebMode?: OAuthWebMode;
  oauthWebHint?: string;
  apiKeyConsoleUrl?: string;
}

const PROVIDER_META: Record<string, ProviderCatalogMeta> = {
  'google-ai-ultra': {
    id: 'google-ai-ultra',
    displayName: 'Google AI Ultra (OAuth 订阅)',
    category: 'google',
    envVarHint: '需 Google 审批 Desktop OAuth Client',
    oauthWebMode: 'requires_approved_client',
    oauthWebHint:
      'Google 对 generative-language.peruserquota 权限实施独立审批（pi-ai 不内置公共 Client）。若暂无获批 Desktop Client，建议优先使用 OpenAI Codex / GitHub Copilot 订阅，或免费申请 Google AI Studio API Key。',
  },
  google: {
    id: 'google',
    displayName: 'Google Gemini API（支持 AI Studio 免费 Key）',
    category: 'google',
    envVarHint: 'GEMINI_API_KEY',
    apiKeyConsoleUrl: 'https://aistudio.google.com/apikey',
  },
  'google-vertex': {
    id: 'google-vertex',
    displayName: 'Google Vertex AI',
    category: 'google',
    envVarHint: 'GOOGLE_CLOUD_API_KEY / ADC',
  },
  'openai-codex': {
    id: 'openai-codex',
    displayName: 'OpenAI Codex（ChatGPT Plus / Pro 订阅）',
    category: 'international',
    envVarHint: '免 Key · 网页设备码直接登录',
    oauthWebMode: 'device_code',
    oauthWebHint:
      '公网网页直通（Device Code 设备码登录）：点击登录获取 8 位验证码，前往 auth.openai.com/codex/device 输入即可，无需 localhost 回调。',
  },
  'github-copilot': {
    id: 'github-copilot',
    displayName: 'GitHub Copilot（订阅账号）',
    category: 'international',
    envVarHint: '免 Key · GitHub 设备码直接登录',
    oauthWebMode: 'device_code',
    oauthWebHint:
      '公网网页直通（GitHub Device Flow）：点击登录获取设备码，前往 github.com/login/device 确认授权即可，无需 localhost 回调。',
  },
  anthropic: {
    id: 'anthropic',
    displayName: 'Anthropic Claude（Pro / Max 订阅或 API Key）',
    category: 'international',
    envVarHint: 'ANTHROPIC_API_KEY 或订阅登录',
    oauthWebMode: 'copy_code',
    oauthWebHint:
      '公网网页直通（Copy Code 模式）：授权后从 Anthropic 官方页面复制授权码并粘贴回弹窗即可完成，无需 localhost 回调。',
    apiKeyConsoleUrl: 'https://console.anthropic.com/settings/keys',
  },
  openai: {
    id: 'openai',
    displayName: 'OpenAI（Sign in with ChatGPT 或 API Key）',
    category: 'international',
    envVarHint: 'OPENAI_API_KEY 或 ChatGPT 登录',
    oauthWebMode: 'paste_redirect_url',
    oauthWebHint:
      '网页端支持手动粘贴回调地址：授权完成后浏览器跳转到 127.0.0.1（显示无法打开属正常），复制地址栏完整 URL 粘贴回弹窗即可完成。更推荐使用上方「OpenAI Codex 设备码登录」。',
    apiKeyConsoleUrl: 'https://platform.openai.com/api-keys',
  },
  openrouter: {
    id: 'openrouter',
    displayName: 'OpenRouter（OAuth 或 API Key）',
    category: 'international',
    envVarHint: 'OPENROUTER_API_KEY',
    oauthWebMode: 'paste_redirect_url',
    oauthWebHint:
      '网页端支持手动粘贴回调地址：在 OpenRouter 授权后，若浏览器跳转到 127.0.0.1 无法打开，直接复制地址栏完整 URL 粘贴回弹窗即可自动换取永久 Key。',
    apiKeyConsoleUrl: 'https://openrouter.ai/keys',
  },
  'kimi-coding': {
    id: 'kimi-coding',
    displayName: 'Kimi For Coding（订阅账号）',
    category: 'domestic',
    envVarHint: '免 Key · 设备码直接登录或 KIMI_API_KEY',
    oauthWebMode: 'device_code',
    oauthWebHint:
      '公网网页直通（RFC 8628 设备码登录）：无需 localhost 回调，直接扫码/输码授权即可。',
  },
  deepseek: {
    id: 'deepseek',
    displayName: 'DeepSeek',
    category: 'domestic',
    envVarHint: 'DEEPSEEK_API_KEY',
    apiKeyConsoleUrl: 'https://platform.deepseek.com/api_keys',
  },
  xai: {
    id: 'xai',
    displayName: 'xAI (Grok)',
    category: 'international',
    envVarHint: 'XAI_API_KEY',
  },
  moonshotai: {
    id: 'moonshotai',
    displayName: 'Moonshot AI (Kimi API)',
    category: 'domestic',
    envVarHint: 'MOONSHOT_API_KEY',
  },
  'qwen-token-plan': {
    id: 'qwen-token-plan',
    displayName: 'Qwen (通义千问 Global)',
    category: 'domestic',
    envVarHint: 'QWEN_TOKEN_PLAN_TEAM_API_KEY',
  },
  'qwen-token-plan-cn': {
    id: 'qwen-token-plan-cn',
    displayName: 'Qwen (通义千问 China)',
    category: 'domestic',
    envVarHint: 'QWEN_TOKEN_PLAN_TEAM_CN_API_KEY',
  },
  'cloudflare-workers-ai': {
    id: 'cloudflare-workers-ai',
    displayName: 'Cloudflare Workers AI',
    category: 'international',
    envVarHint: 'CLOUDFLARE_API_KEY + CLOUDFLARE_ACCOUNT_ID',
  },
  mistral: {
    id: 'mistral',
    displayName: 'Mistral AI',
    category: 'international',
    envVarHint: 'MISTRAL_API_KEY',
  },
  groq: {
    id: 'groq',
    displayName: 'Groq',
    category: 'international',
    envVarHint: 'GROQ_API_KEY',
  },
};

export interface OAuthSessionSnapshot {
  sessionId: string;
  providerId: string;
  status: 'pending' | 'waiting_input' | 'completed' | 'failed';
  oauthWebMode?: OAuthWebMode;
  oauthWebHint?: string;
  events: AuthEvent[];
  pendingPrompt?: {
    type: AuthPrompt['type'];
    message: string;
    placeholder?: string;
    options?: Array<{ id: string; label: string; description?: string }>;
  };
  error?: string;
}

interface ActiveOAuthSession {
  snapshot: OAuthSessionSnapshot;
  abortController: AbortController;
  resolvePrompt?: (value: string) => void;
  rejectPrompt?: (err: Error) => void;
  notifyFirstActivity?: () => void;
}

const EXAM_PARSER_SYSTEM_PROMPT = `你是一位严谨的试卷结构化与知识点归类专家（SpeedQuiz 超级大脑）。
你的任务是分析用户提供的完整试卷（可能包含题号、大题分区、题干、选项、标准答案与解析，答案可能紧跟每题下方，也可能统一附在卷末），然后**必须调用工具 \`save_parsed_exam\`** 输出严格符合 JSON Schema 的中立结构化数据。

必须严格遵守以下规则：
1. **彻底还原空白卷**：\`stem\` 与 \`options[].text\` 中必须完全剥离任何答案提示、括号内填入的答案字母、勾选符号（✓/√）、红色高亮答案、以及解析文本。
2. **保留原卷结构**：尽量保留 \`sectionTitle\`（如“一、单项选择题”、“二、多项选择题”）与原题号 \`displayNumber\`。
3. **精准识别题型**：
   - \`single\`：单选题（仅 1 个正确选项）
   - \`multiple\`：多选题（明确标注为多选或有 2 个及以上正确选项）
   - \`indefinite\`：不定项选择题（原卷归类为不定项选择题）
4. **提取标准答案与解析**：将所有标准答案统一整理为大写字母数组 \`correctAnswers\`（如 \`["A"]\`、\`["A", "C", "D"]\`），并在 \`explanation\` 中完整保存原卷解析（若原卷未给解析，则提供简明准确的客观解析）。
5. **全局知识点预归类**：通读整份试卷后，归纳出 **4–8 个**清晰、互斥、适合复盘诊断的核心知识点分类写入 \`knowledgeTaxonomy\`，并为每道题打上 1–2 个来自 \`knowledgeTaxonomy\` 的标签 \`knowledgeTags\`。
6. 严禁输出任何厂商私有字段，必须通过调用 \`save_parsed_exam\` 工具提交结果。`;

const RETAG_SYSTEM_PROMPT = `你是一位严谨的学科知识点架构师。请通读整份试卷的所有题目，重新归纳出 4–8 个清晰、互斥且便于错题归因诊断的核心知识点分类（knowledgeTaxonomy），并为每道题（按原 questionId）分配 1–2 个对应的知识点标签。必须调用 \`save_knowledge_taxonomy\` 工具返回结果。`;

export interface ExamBrainServiceOptions {
  dataDir: string;
  runtimeConfig?: RuntimeConfigStore;
  credentials?: CredentialStore;
  models?: MutableModels;
  encryptionKey?: string;
}

/**
 * Stateless, vendor-neutral AI Brain abstraction built strictly on @earendil-works/pi-ai.
 * - Zero API keys required to start the web server!
 * - Public-web-ready subscription OAuth flows (Device Code / Copy Code / Paste Redirect URL).
 * - Lazy-loads provider SDKs only on first request to that provider.
 */
export class ExamBrainService {
  readonly models: MutableModels;
  readonly credentials: CredentialStore;
  private readonly runtimeConfig: RuntimeConfigStore;
  private readonly settingsPath: string;
  private settings: PersistedBrainSettings;
  private initialized = false;
  private readonly oauthSessions = new Map<string, ActiveOAuthSession>();
  private readonly usesInjectedModels: boolean;

  constructor(options: ExamBrainServiceOptions) {
    this.runtimeConfig = options.runtimeConfig ?? new RuntimeConfigStore(options.dataDir);
    this.settingsPath = path.join(options.dataDir, 'brain-settings.json');
    this.credentials =
      options.credentials ??
      new EncryptedFileCredentialStore(
        path.join(options.dataDir, 'credentials.enc.json'),
        options.encryptionKey ?? this.runtimeConfig.getEncryptionKey(),
      );

    this.usesInjectedModels = Boolean(options.models);
    if (options.models) {
      this.models = options.models;
    } else {
      this.models = createModels({
        credentials: this.credentials,
        identity: {
          userAgent: 'detailed',
          version: '1.0.0',
          attribution: {
            name: 'SpeedQuiz',
            url: 'https://speedquiz.app',
            categories: ['education'],
          },
        },
      });
      this.registerBuiltinProviders();
    }

    this.settings = {
      activeProvider: 'google',
      activeModelId: '',
      customEndpoints: [],
    };
  }

  private registerBuiltinProviders(): void {
    if (process.env.GOOGLE_AI_ULTRA_CLIENT_ID && process.env.GOOGLE_AI_ULTRA_CLIENT_SECRET) {
      this.models.setProvider(
        googleAiUltraProvider({
          clientId: process.env.GOOGLE_AI_ULTRA_CLIENT_ID,
          clientSecret: process.env.GOOGLE_AI_ULTRA_CLIENT_SECRET,
        }),
      );
    }
    this.models.setProvider(googleProvider());
    this.models.setProvider(googleVertexProvider());

    // Subscription & API providers (lazy SDK loading per provider)
    this.models.setProvider(openaiCodexProvider());
    this.models.setProvider(githubCopilotProvider());
    this.models.setProvider(anthropicProvider());
    this.models.setProvider(openaiProvider());
    this.models.setProvider(openrouterProvider());
    this.models.setProvider(kimiCodingProvider());
    this.models.setProvider(deepseekProvider());
    this.models.setProvider(xaiProvider());
    this.models.setProvider(moonshotaiProvider());
    this.models.setProvider(qwenTokenPlanProvider());
    this.models.setProvider(qwenTokenPlanCnProvider());
    this.models.setProvider(cloudflareWorkersAIProvider());
    this.models.setProvider(mistralProvider());
    this.models.setProvider(groqProvider());
  }

  async init(): Promise<void> {
    if (this.initialized) return;
    try {
      const raw = await fs.readFile(this.settingsPath, 'utf8');
      const loaded = JSON.parse(raw) as Partial<PersistedBrainSettings>;
      if (loaded.googleAiUltraClient?.clientId && loaded.googleAiUltraClient?.clientSecret) {
        this.settings.googleAiUltraClient = loaded.googleAiUltraClient;
        if (!this.usesInjectedModels && !this.models.getProvider('google-ai-ultra')) {
          this.models.setProvider(googleAiUltraProvider(loaded.googleAiUltraClient));
        }
      }
      if (loaded.customEndpoints && Array.isArray(loaded.customEndpoints)) {
        this.settings.customEndpoints = loaded.customEndpoints;
        for (const ep of loaded.customEndpoints) {
          this.registerCustomProvider(ep);
        }
      }
      if (loaded.activeProvider) this.settings.activeProvider = loaded.activeProvider;
      if (loaded.activeModelId) this.settings.activeModelId = loaded.activeModelId;
    } catch {
      // First run -> pick default without requiring any API key
    }

    this.ensureValidActiveModel();
    this.initialized = true;
  }

  private ensureValidActiveModel(): void {
    const existing = this.models.getModel(
      this.settings.activeProvider,
      this.settings.activeModelId,
    );
    if (existing) return;

    const preferredProviders = [
      'google-ai-ultra',
      'openai-codex',
      'github-copilot',
      'google',
      'openai',
      'anthropic',
      'deepseek',
    ];
    for (const pid of preferredProviders) {
      const list = this.models.getModels(pid);
      if (list.length > 0) {
        const visionModel =
          list.find((m) => /flash/i.test(m.id) && m.input.includes('image')) ??
          list.find((m) => m.input.includes('image')) ??
          list[0];
        this.settings.activeProvider = pid;
        this.settings.activeModelId = visionModel.id;
        return;
      }
    }

    const all = this.models.getModels();
    if (all.length > 0) {
      this.settings.activeProvider = all[0].provider;
      this.settings.activeModelId = all[0].id;
    }
  }

  private async persistSettings(): Promise<void> {
    await fs.mkdir(path.dirname(this.settingsPath), { recursive: true });
    await fs.writeFile(this.settingsPath, JSON.stringify(this.settings, null, 2), 'utf8');
  }

  private registerCustomProvider(ep: CustomEndpointConfig): void {
    const model: Model<'openai-completions'> = {
      id: ep.modelId,
      name: ep.modelName || ep.modelId,
      api: 'openai-completions',
      provider: ep.id,
      baseUrl: ep.baseUrl.replace(/\/+$/, ''),
      reasoning: false,
      input: ep.supportsImage ? ['text', 'image'] : ['text'],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: ep.contextWindow || 128000,
      maxTokens: 16384,
      compat: {
        supportsDeveloperRole: false,
        supportsReasoningEffort: false,
      },
    };

    const custom = createProvider({
      id: ep.id,
      name: ep.name,
      baseUrl: model.baseUrl,
      auth: {
        apiKey: {
          name: `${ep.name} API Key`,
          resolve: async ({ credential }) => {
            if (credential?.key) {
              return { auth: { apiKey: credential.key }, source: 'stored credential' };
            }
            return { auth: { apiKey: 'not-required' }, source: 'keyless endpoint' };
          },
          check: async ({ credential }) => ({
            type: 'api_key',
            source: credential?.key ? 'stored credential' : 'keyless endpoint',
          }),
        },
      },
      models: [model],
      api: openAICompletionsApi(),
    });

    this.models.setProvider(custom);
  }

  async configureGoogleAiUltraClient(
    clientId: string,
    clientSecret: string,
  ): Promise<BrainConfigSummary> {
    await this.init();
    const cid = clientId.trim();
    const secret = clientSecret.trim();
    if (!cid || !secret) {
      throw new Error('请填写 Google 审批通过的 Desktop OAuth Client ID 与 Client Secret。');
    }
    this.settings.googleAiUltraClient = { clientId: cid, clientSecret: secret };
    this.models.setProvider(googleAiUltraProvider({ clientId: cid, clientSecret: secret }));
    await this.persistSettings();
    return this.getConfigSummary();
  }

  async getConfigSummary(): Promise<BrainConfigSummary> {
    await this.init();
    const storedList = await this.credentials.list();
    const storedMap = new Map(storedList.map((c) => [c.providerId, c.type]));
    const customMap = new Map(this.settings.customEndpoints.map((c) => [c.id, c]));

    const providers: ProviderInfo[] = [];
    for (const provider of this.models.getProviders()) {
      const meta = PROVIDER_META[provider.id];
      const custom = customMap.get(provider.id);
      const rawModels = this.models.getModels(provider.id);

      let authStatus: ProviderAuthStatus = 'unconfigured';
      try {
        const check = await this.models.checkAuth(provider.id);
        if (check) {
          authStatus = check.type === 'oauth' ? 'oauth_connected' : 'configured';
        } else if (storedMap.has(provider.id)) {
          authStatus = storedMap.get(provider.id) === 'oauth' ? 'oauth_connected' : 'configured';
        }
      } catch {
        if (storedMap.has(provider.id)) {
          authStatus = storedMap.get(provider.id) === 'oauth' ? 'oauth_connected' : 'configured';
        }
      }

      const hasApiKey = Boolean(provider.auth.apiKey);
      const hasOAuth = Boolean(provider.auth.oauth);
      const authType: ProviderInfo['authType'] = custom
        ? 'custom_endpoint'
        : hasApiKey && hasOAuth
          ? 'both'
          : hasOAuth
            ? 'oauth'
            : 'api_key';

      const mappedModels: ModelInfo[] = rawModels.slice(0, 40).map((m) => ({
        id: m.id,
        name: m.name || m.id,
        provider: m.provider,
        supportsImage: Array.isArray(m.input) && m.input.includes('image'),
        contextWindow: m.contextWindow,
        reasoning: Boolean(m.reasoning),
      }));

      // If google-ai-ultra IS registered (client approved & provided), it uses paste_redirect_url on remote web
      const effectiveOAuthWebMode: OAuthWebMode | undefined =
        provider.id === 'google-ai-ultra' ? 'paste_redirect_url' : meta?.oauthWebMode;

      providers.push({
        id: provider.id,
        name: custom?.name ?? meta?.displayName ?? provider.name ?? provider.id,
        category: custom ? 'custom' : (meta?.category ?? 'international'),
        authType,
        authStatus,
        envVarHint: meta?.envVarHint,
        oauthSupported: hasOAuth,
        oauthWebMode: hasOAuth ? effectiveOAuthWebMode : undefined,
        oauthWebHint: hasOAuth ? meta?.oauthWebHint : undefined,
        apiKeyConsoleUrl: meta?.apiKeyConsoleUrl,
        isCustom: Boolean(custom),
        customBaseUrl: custom?.baseUrl,
        models: mappedModels,
      });
    }

    // Always surface google-ai-ultra transparently in Google category when client is not yet provided
    if (!this.usesInjectedModels && !providers.some((p) => p.id === 'google-ai-ultra')) {
      const ultraMeta = PROVIDER_META['google-ai-ultra'];
      providers.push({
        id: 'google-ai-ultra',
        name: ultraMeta.displayName,
        category: 'google',
        authType: 'oauth',
        authStatus: 'unconfigured',
        envVarHint: ultraMeta.envVarHint,
        oauthSupported: false,
        oauthWebMode: 'requires_approved_client',
        oauthWebHint: ultraMeta.oauthWebHint,
        models: [],
      });
    }

    const order = { google: 0, international: 1, domestic: 2, custom: 3 };
    providers.sort((a, b) => {
      const catDiff = order[a.category] - order[b.category];
      if (catDiff !== 0) return catDiff;
      // Within each category, surface subscription OAuth-ready providers first
      const aScore = a.oauthWebMode === 'device_code' || a.oauthWebMode === 'copy_code' ? 0 : 1;
      const bScore = b.oauthWebMode === 'device_code' || b.oauthWebMode === 'copy_code' ? 0 : 1;
      return aScore - bScore;
    });

    const activeModel = this.models.getModel(
      this.settings.activeProvider,
      this.settings.activeModelId,
    );

    return {
      activeProvider: this.settings.activeProvider,
      activeModelId: this.settings.activeModelId,
      activeModelSupportsImage: Boolean(activeModel?.input.includes('image')),
      providers,
    };
  }

  async setActiveModel(providerId: string, modelId: string): Promise<BrainConfigSummary> {
    await this.init();
    const model = this.models.getModel(providerId, modelId);
    if (!model) {
      throw new BrainServiceError(
        'MODEL_NOT_FOUND',
        `未找到模型 ${providerId}/${modelId}，请刷新模型列表后重试。`,
        404,
      );
    }
    this.settings.activeProvider = providerId;
    this.settings.activeModelId = modelId;
    await this.persistSettings();
    return this.getConfigSummary();
  }

  async setProviderApiKey(
    providerId: string,
    apiKey: string,
    env?: Record<string, string>,
  ): Promise<BrainConfigSummary> {
    await this.init();
    const trimmed = apiKey.trim();
    if (!trimmed) {
      throw new Error('API Key 不能为空');
    }
    await this.credentials.modify(providerId, async () => ({
      type: 'api_key',
      key: trimmed,
      ...(env && Object.keys(env).length > 0 ? { env } : {}),
    }));
    return this.getConfigSummary();
  }

  async clearProviderCredential(providerId: string): Promise<BrainConfigSummary> {
    await this.init();
    await this.credentials.delete(providerId);
    return this.getConfigSummary();
  }

  async addCustomEndpoint(
    input: Omit<CustomEndpointConfig, 'id'> & { id?: string; apiKey?: string },
  ): Promise<BrainConfigSummary> {
    await this.init();
    const slug =
      (input.id || input.name)
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, '-')
        .replace(/^-+|-+$/g, '') || `custom-${Date.now()}`;
    const id = slug.startsWith('custom-') ? slug : `custom-${slug}`;
    const endpoint: CustomEndpointConfig = {
      id,
      name: input.name.trim(),
      baseUrl: input.baseUrl.trim(),
      modelId: input.modelId.trim(),
      modelName: (input.modelName || input.modelId).trim(),
      supportsImage: Boolean(input.supportsImage),
      contextWindow: Number(input.contextWindow) || 128000,
    };

    this.settings.customEndpoints = [
      ...this.settings.customEndpoints.filter((ep) => ep.id !== id),
      endpoint,
    ];
    this.registerCustomProvider(endpoint);
    if (input.apiKey && input.apiKey.trim()) {
      await this.credentials.modify(id, async () => ({
        type: 'api_key',
        key: input.apiKey!.trim(),
      }));
    }
    this.settings.activeProvider = endpoint.id;
    this.settings.activeModelId = endpoint.modelId;
    await this.persistSettings();
    return this.getConfigSummary();
  }

  async removeCustomEndpoint(providerId: string): Promise<BrainConfigSummary> {
    await this.init();
    this.settings.customEndpoints = this.settings.customEndpoints.filter(
      (ep) => ep.id !== providerId,
    );
    this.models.deleteProvider(providerId);
    await this.credentials.delete(providerId);
    this.ensureValidActiveModel();
    await this.persistSettings();
    return this.getConfigSummary();
  }

  /**
   * Public-web-aware OAuth starter using pi-ai's Models.login().
   * - Automatically selects cloud-friendly headless flows (device_code for openai-codex,
   *   copy_code for anthropic, github.com default for github-copilot) so public HTTPS deployments
   *   never stall on a localhost callback!
   * - Supplies persistent getDeviceId() UUID required by OpenAI ChatGPT OAuth.
   * - Preserves full select options and waits briefly for initial device_code / auth_url events.
   */
  async startOAuthLogin(
    providerId: string,
    options?: { preferWebFlow?: boolean; enterpriseDomain?: string },
  ): Promise<OAuthSessionSnapshot> {
    await this.init();
    const provider = this.models.getProvider(providerId);
    if (!provider || !provider.auth.oauth) {
      if (providerId === 'google-ai-ultra') {
        throw new Error(
          'Google AI Ultra 需要先填入经 Google 审批的 Desktop OAuth Client ID/Secret；建议改用 OpenAI Codex / GitHub Copilot 订阅或 Google AI Studio 免费 API Key。',
        );
      }
      throw new Error(`厂商 ${providerId} 不支持 OAuth 订阅登录。`);
    }

    const meta = PROVIDER_META[providerId];
    const preferWebFlow = options?.preferWebFlow !== false;
    const sessionId = crypto.randomUUID();
    const abortController = new AbortController();

    let firstActivityResolved = false;
    let resolveFirstActivity!: () => void;
    const firstActivityPromise = new Promise<void>((resolve) => {
      resolveFirstActivity = () => {
        if (!firstActivityResolved) {
          firstActivityResolved = true;
          resolve();
        }
      };
    });

    const session: ActiveOAuthSession = {
      abortController,
      notifyFirstActivity: resolveFirstActivity,
      snapshot: {
        sessionId,
        providerId,
        status: 'pending',
        oauthWebMode:
          providerId === 'google-ai-ultra' ? 'paste_redirect_url' : meta?.oauthWebMode,
        oauthWebHint: meta?.oauthWebHint,
        events: [],
      },
    };
    this.oauthSessions.set(sessionId, session);

    void this.models
      .login(
        providerId,
        'oauth',
        {
          signal: abortController.signal,
          notify: (event) => {
            session.snapshot.events.push(event);
            if (event.type === 'device_code' || event.type === 'auth_url') {
              session.notifyFirstActivity?.();
            }
          },
          prompt: async (prompt) => {
            // Smart public-web auto-selection so cloud web users get zero-localhost flows immediately
            if (preferWebFlow && prompt.type === 'select') {
              const optionIds = prompt.options.map((o) => o.id);
              if (providerId === 'openai-codex' && optionIds.includes('device_code')) {
                return 'device_code';
              }
              if (providerId === 'anthropic' && optionIds.includes('copy_code')) {
                return 'copy_code';
              }
            }
            if (
              preferWebFlow &&
              providerId === 'github-copilot' &&
              prompt.type === 'text' &&
              /enterprise/i.test(prompt.message)
            ) {
              return options?.enterpriseDomain?.trim() ?? '';
            }

            session.snapshot.status = 'waiting_input';
            session.snapshot.pendingPrompt = {
              type: prompt.type,
              message: prompt.message,
              placeholder: 'placeholder' in prompt ? prompt.placeholder : undefined,
              options:
                prompt.type === 'select'
                  ? prompt.options.map((o) => ({
                      id: o.id,
                      label: o.label,
                      description: o.description,
                    }))
                  : undefined,
            };
            session.notifyFirstActivity?.();

            return new Promise<string>((resolve, reject) => {
              session.resolvePrompt = resolve;
              session.rejectPrompt = reject;
              prompt.signal?.addEventListener('abort', () => {
                reject(new Error('Prompt aborted'));
              });
            });
          },
        },
        {
          getDeviceId: () => this.runtimeConfig.getDeviceId(),
          agentName: 'SpeedQuiz',
        },
      )
      .then(async () => {
        session.snapshot.status = 'completed';
        session.snapshot.pendingPrompt = undefined;
        // Automatically activate the newly logged-in subscription provider for immediate usability!
        const providerModels = this.models.getModels(providerId);
        if (providerModels.length > 0) {
          const best =
            providerModels.find((m) => m.input.includes('image')) ?? providerModels[0];
          this.settings.activeProvider = providerId;
          this.settings.activeModelId = best.id;
          await this.persistSettings().catch(() => undefined);
        }
        session.notifyFirstActivity?.();
      })
      .catch((err) => {
        session.snapshot.status = 'failed';
        session.snapshot.pendingPrompt = undefined;
        session.snapshot.error = err instanceof Error ? err.message : String(err);
        session.notifyFirstActivity?.();
      });

    // Wait up to 2.5s for device_code / auth_url / prompt to arrive so first response is immediately actionable
    await Promise.race([
      firstActivityPromise,
      new Promise<void>((r) => setTimeout(r, 2500)),
    ]);

    return structuredClone(session.snapshot);
  }

  getOAuthSession(sessionId: string): OAuthSessionSnapshot | null {
    const s = this.oauthSessions.get(sessionId);
    return s ? structuredClone(s.snapshot) : null;
  }

  submitOAuthInput(sessionId: string, value: string): OAuthSessionSnapshot {
    const s = this.oauthSessions.get(sessionId);
    if (!s) throw new Error('OAuth 会话不存在或已过期');
    if (s.resolvePrompt) {
      const fn = s.resolvePrompt;
      s.resolvePrompt = undefined;
      s.rejectPrompt = undefined;
      s.snapshot.pendingPrompt = undefined;
      s.snapshot.status = 'pending';
      fn(value.trim());
    }
    return structuredClone(s.snapshot);
  }

  cancelOAuthSession(sessionId: string): void {
    const s = this.oauthSessions.get(sessionId);
    if (!s) return;
    s.abortController.abort();
    if (s.rejectPrompt) {
      s.rejectPrompt(new Error('用户已取消授权'));
    }
    this.oauthSessions.delete(sessionId);
  }

  private getActiveModelOrThrow(): Model<Api> {
    const model = this.models.getModel(
      this.settings.activeProvider,
      this.settings.activeModelId,
    );
    if (!model) {
      throw new BrainServiceError(
        'MODEL_NOT_FOUND',
        `当前选中的模型 ${this.settings.activeProvider}/${this.settings.activeModelId} 不可用，请在模型设置中重新选择。`,
        400,
      );
    }
    return model;
  }

  private async runStructuredToolCall<T>(
    model: Model<Api>,
    context: Context,
    tool: typeof parseExamTool | typeof retagKnowledgeTool,
  ): Promise<T> {
    let lastError = '模型未返回有效的结构化工具调用结果';

    for (let attempt = 0; attempt < 2; attempt++) {
      const response: AssistantMessage = await this.models.complete(model, context);

      if (response.stopReason === 'error' || response.stopReason === 'aborted') {
        const errMsg = response.errorMessage || 'AI 模型调用失败';
        if (/api.?key|auth|credential|not configured|unauthenticated/i.test(errMsg)) {
          throw new BrainServiceError(
            'PROVIDER_NOT_CONFIGURED',
            `当前模型厂商（${model.provider}）尚未登录订阅或配置凭证：${errMsg}`,
            400,
            { provider: model.provider, modelId: model.id },
          );
        }
        throw new BrainServiceError('AI_REQUEST_FAILED', errMsg, 502, {
          provider: model.provider,
          modelId: model.id,
        });
      }

      const toolCall = response.content.find(
        (block): block is ToolCall => block.type === 'toolCall' && block.name === tool.name,
      );

      if (toolCall) {
        try {
          const validated = validateToolCall([tool], toolCall) as T;
          return validated;
        } catch (validationErr) {
          lastError =
            validationErr instanceof Error ? validationErr.message : String(validationErr);
          if (attempt === 0) {
            context.messages.push(response);
            context.messages.push({
              role: 'toolResult',
              toolCallId: toolCall.id,
              toolName: toolCall.name,
              content: [
                {
                  type: 'text',
                  text: `Schema 校验未通过，请修正以下字段错误并重新调用 ${tool.name}：\n${lastError}`,
                },
              ],
              isError: true,
              timestamp: Date.now(),
            });
            continue;
          }
        }
      } else {
        const textContent = response.content
          .filter((b): b is TextContent => b.type === 'text')
          .map((b) => b.text)
          .join('\n')
          .trim();

        const jsonCandidate = extractJsonObject(textContent);
        if (jsonCandidate) {
          try {
            const syntheticCall: ToolCall = {
              type: 'toolCall',
              id: 'synthetic-json-fallback',
              name: tool.name,
              arguments: jsonCandidate,
            };
            const validated = validateToolCall([tool], syntheticCall) as T;
            return validated;
          } catch (validationErr) {
            lastError =
              validationErr instanceof Error ? validationErr.message : String(validationErr);
          }
        }

        if (attempt === 0) {
          context.messages.push(response);
          context.messages.push({
            role: 'user',
            content: `请不要输出纯文本说明，务必直接调用工具 \`${tool.name}\` 并确保所有必填字段严格符合 Schema（上次错误：${lastError}）。`,
            timestamp: Date.now(),
          });
          continue;
        }
      }
    }

    throw new BrainServiceError(
      'PARSE_VALIDATION_FAILED',
      `模型输出经自动纠错重试后仍未通过 Schema 校验：${lastError}`,
      422,
    );
  }

  async parseExamDocument(
    extracted: ExtractedDocumentContent,
    options?: {
      paperTitle?: string;
      textOnlyFallback?: boolean;
      overrideProvider?: string;
      overrideModelId?: string;
    },
  ): Promise<{
    title: string;
    knowledgeTaxonomy: string[];
    questions: Question[];
    parsedBy: string;
  }> {
    await this.init();

    const model =
      options?.overrideProvider && options?.overrideModelId
        ? this.models.getModel(options.overrideProvider, options.overrideModelId)
        : this.getActiveModelOrThrow();

    if (!model) {
      throw new BrainServiceError('MODEL_NOT_FOUND', '所选模型不存在，请检查模型配置。', 404);
    }

    const wantsImages = extracted.images.length > 0 && !options?.textOnlyFallback;

    if (wantsImages && !model.input.includes('image')) {
      throw new BrainServiceError(
        'VISION_NOT_SUPPORTED',
        `当前所选模型（${model.provider}/${model.id}）不支持直接识图，请切回支持视觉的模型（如 Google / OpenAI / Anthropic 等）。`,
        400,
        {
          provider: model.provider,
          modelId: model.id,
          canFallbackToText: extracted.text.trim().length > 40,
        },
      );
    }

    if (extracted.isScannedPdfSuspected && extracted.text.trim().length < 40 && !wantsImages) {
      throw new BrainServiceError(
        'SCANNED_PDF_NEEDS_IMAGES',
        '检测到该 PDF 可能是纯图片扫描版（几乎无可提取文本）。请将其导出为页面图片（JPG/PNG/WebP）后上传，并使用支持视觉的模型进行拆卷。',
        400,
      );
    }

    const userBlocks: (TextContent | ImageContent)[] = [];
    const titleHint = options?.paperTitle?.trim() || extracted.suggestedTitle;
    const introLines = [
      `请解析以下完整试卷（参考标题：「${titleHint}」），完成三项任务：`,
      '1. 彻底去答案还原空白卷（保留大题分区、原题号、题干和选项）；',
      '2. 准确识别题型（single / multiple / indefinite）并后台提取标准答案与解析；',
      '3. 通读全卷归纳 4–8 个核心知识点分类（knowledgeTaxonomy），并为每道题打上标签。',
      '请直接调用 `save_parsed_exam` 工具提交结果。',
    ];

    if (extracted.text.trim().length > 0) {
      introLines.push('\n【原卷文本内容】\n' + extracted.text.trim());
    }

    userBlocks.push({ type: 'text', text: introLines.join('\n') });

    if (wantsImages) {
      for (const img of extracted.images) {
        userBlocks.push({
          type: 'image',
          data: img.data,
          mimeType: img.mimeType,
        });
      }
    }

    const context: Context = {
      systemPrompt: EXAM_PARSER_SYSTEM_PROMPT,
      messages: [
        {
          role: 'user',
          content: userBlocks,
          timestamp: Date.now(),
        },
      ],
      tools: [parseExamTool],
    };

    const parsed = await this.runStructuredToolCall<ParsedExamOutput>(
      model,
      context,
      parseExamTool,
    );

    const normalized = normalizeParsedQuestions(parsed);
    return {
      title: options?.paperTitle?.trim() || normalized.title,
      knowledgeTaxonomy: normalized.knowledgeTaxonomy,
      questions: normalized.questions,
      parsedBy: `${model.provider}/${model.id}`,
    };
  }

  async reanalyzeKnowledge(paper: ExamPaper): Promise<{
    knowledgeTaxonomy: string[];
    questions: Question[];
    analyzedBy: string;
  }> {
    await this.init();
    const model = this.getActiveModelOrThrow();

    const compactQuestions = paper.questions.map((q) => ({
      questionId: q.id,
      displayNumber: q.displayNumber,
      type: q.type,
      stem: q.stem,
      options: q.options.map((o) => `${o.key}. ${o.text}`).join(' | '),
      explanation: q.explanation,
    }));

    const context: Context = {
      systemPrompt: RETAG_SYSTEM_PROMPT,
      messages: [
        {
          role: 'user',
          content: `试卷标题：${paper.title}\n题目列表 JSON：\n${JSON.stringify(compactQuestions, null, 2)}\n\n请调用 \`save_knowledge_taxonomy\` 返回重新归纳后的 4-8 个核心知识点分类及每题标签。`,
          timestamp: Date.now(),
        },
      ],
      tools: [retagKnowledgeTool],
    };

    const result = await this.runStructuredToolCall<RetagKnowledgeOutput>(
      model,
      context,
      retagKnowledgeTool,
    );

    const taxonomy = Array.from(
      new Set(result.knowledgeTaxonomy.map((t) => t.trim()).filter(Boolean)),
    );
    const assignMap = new Map(
      result.assignments.map((a) => [
        a.questionId,
        a.knowledgeTags.map((t) => t.trim()).filter(Boolean),
      ]),
    );

    const updatedQuestions = paper.questions.map((q) => {
      const assigned = assignMap.get(q.id);
      return {
        ...q,
        knowledgeTags:
          assigned && assigned.length > 0 ? assigned : q.knowledgeTags,
      };
    });

    return {
      knowledgeTaxonomy: taxonomy.length > 0 ? taxonomy : paper.knowledgeTaxonomy,
      questions: updatedQuestions,
      analyzedBy: `${model.provider}/${model.id}`,
    };
  }
}

function extractJsonObject(raw: string): JsonObject | null {
  if (!raw) return null;
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : raw;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as JsonObject)
      : null;
  } catch {
    return null;
  }
}
