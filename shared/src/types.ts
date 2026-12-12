export type QuestionType = 'single' | 'multiple' | 'indefinite';

export type DraftMode = 'full' | 'wrong_only';

export type ScoringMode = 'pass_fail' | 'scored';

export interface ScoringRule {
  correct: number;
  wrong: number;
}

export interface ScoringRules {
  single: ScoringRule;
  multiple: ScoringRule;
  indefinite: ScoringRule;
}

export interface QuestionOption {
  key: string;
  text: string;
}

export interface Question {
  id: string;
  displayNumber: string;
  sectionTitle: string;
  type: QuestionType;
  stem: string;
  options: QuestionOption[];
  correctAnswers: string[];
  explanation: string;
  knowledgeTags: string[];
}

/**
 * Blank question payload sent during active exam answering.
 * Strictly strips correctAnswers and explanation.
 */
export type BlankQuestion = Omit<Question, 'correctAnswers' | 'explanation'>;

export interface ActiveDraft {
  mode: DraftMode;
  scoringMode: ScoringMode;
  scoringRules: ScoringRules;
  answers: Record<string, string[]>;
  updatedAt: string;
  /** Only set when mode === 'wrong_only' to scope the retry subset */
  targetQuestionIds?: string[];
}

export interface AttemptRecord {
  attemptId: string;
  submittedAt: string;
  mode: DraftMode;
  scoringMode: ScoringMode;
  totalCount: number;
  correctCount: number;
  wrongQuestionIds: string[];
  score: number | null;
}

export interface ExamPaperMeta {
  createdAt: string;
  /** Pure display/provenance string (e.g. "google/gemini-2.5-flash"). Business logic MUST NOT depend on this. */
  parsedBy: string;
}

/**
 * Vendor-neutral ExamPaper contract (v1.0).
 * Strictly forbids any model-provider private fields.
 */
export interface ExamPaper {
  schemaVersion: '1.0';
  paperId: string;
  title: string;
  driveFolderPath: string;
  sourceDriveFileId: string;
  meta: ExamPaperMeta;
  knowledgeTaxonomy: string[];
  questions: Question[];
  activeDraft: ActiveDraft | null;
  attemptHistory: AttemptRecord[];
}

export interface BlankExamPaper extends Omit<ExamPaper, 'questions'> {
  questions: BlankQuestion[];
}

export interface PaperSummary {
  paperId: string;
  title: string;
  driveFolderPath: string;
  sourceDriveFileId: string;
  createdAt: string;
  parsedBy: string;
  questionCount: number;
  knowledgeTaxonomy: string[];
  hasActiveDraft: boolean;
  activeDraftUpdatedAt: string | null;
  activeDraftAnsweredCount: number;
  attemptCount: number;
  lastAttempt: AttemptRecord | null;
  cumulativeWrongCount: number;
  latestWrongCount: number;
}

export interface DriveFolder {
  id: string;
  name: string;
  path: string;
  createdTime?: string;
}

export interface GradingItemResult {
  questionId: string;
  displayNumber: string;
  sectionTitle: string;
  type: QuestionType;
  stem: string;
  options: QuestionOption[];
  knowledgeTags: string[];
  userAnswers: string[];
  correctAnswers: string[];
  isCorrect: boolean;
  isUnanswered: boolean;
  pointsDelta: number | null;
  explanation: string;
}

export interface TypeStat {
  type: QuestionType;
  label: string;
  total: number;
  correct: number;
  wrong: number;
  accuracy: number;
}

export interface KnowledgeStat {
  tag: string;
  total: number;
  correct: number;
  wrong: number;
  wrongShare: number;
}

export interface GradingReport {
  paperId: string;
  paperTitle: string;
  attempt: AttemptRecord;
  maxScore: number | null;
  accuracy: number;
  items: GradingItemResult[];
  typeStats: TypeStat[];
  knowledgeStats: KnowledgeStat[];
}

export interface ModelInfo {
  id: string;
  name: string;
  provider: string;
  supportsImage: boolean;
  contextWindow: number;
  reasoning?: boolean;
}

export type ProviderAuthStatus = 'configured' | 'oauth_connected' | 'unconfigured';

export type OAuthWebMode =
  | 'device_code'
  | 'copy_code'
  | 'paste_redirect_url'
  | 'requires_approved_client';

export interface ProviderInfo {
  id: string;
  name: string;
  category: 'google' | 'international' | 'domestic' | 'custom';
  authType: 'api_key' | 'oauth' | 'both' | 'custom_endpoint';
  authStatus: ProviderAuthStatus;
  envVarHint?: string;
  oauthSupported: boolean;
  oauthWebMode?: OAuthWebMode;
  oauthWebHint?: string;
  apiKeyConsoleUrl?: string;
  isCustom?: boolean;
  customBaseUrl?: string;
  models: ModelInfo[];
}

export interface BrainConfigSummary {
  activeProvider: string;
  activeModelId: string;
  activeModelSupportsImage: boolean;
  providers: ProviderInfo[];
}

export interface AuthUser {
  email: string;
  name: string;
  picture?: string;
  storageMode: 'google_drive' | 'local_dev';
}

export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  single: '单选题',
  multiple: '多选题',
  indefinite: '不定项',
};

export const DEFAULT_SCORING_RULES: ScoringRules = {
  single: { correct: 2, wrong: 0 },
  multiple: { correct: 3, wrong: 0 },
  indefinite: { correct: 3, wrong: 0 },
};
