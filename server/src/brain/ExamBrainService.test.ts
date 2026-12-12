import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from '@earendil-works/pi-ai';
import { afterEach, describe, expect, it } from 'vitest';
import type { ExamPaper } from '@speedquiz/shared';
import { EncryptedFileCredentialStore } from './EncryptedCredentialStore.js';
import { BrainServiceError, ExamBrainService } from './ExamBrainService.js';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'speedquiz-brain-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('ExamBrainService (@earendil-works/pi-ai)', () => {
  it('validates structured tool output and retries once automatically on schema error', async () => {
    const dataDir = await makeTempDir();
    const faux = fauxProvider({
      provider: 'faux-google',
      models: [{ id: 'faux-flash', input: ['text', 'image'] }],
    });
    const models = createModels();
    models.setProvider(faux.provider);

    // Attempt 1: invalid schema (missing required questions) -> Attempt 2: valid
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall('save_parsed_exam', { title: 'Broken' })], {
        stopReason: 'toolUse',
      }),
      fauxAssistantMessage(
        [
          fauxToolCall('save_parsed_exam', {
            title: '操作系统期中测验',
            knowledgeTaxonomy: ['进程调度', '虚拟内存'],
            questions: [
              {
                displayNumber: '1',
                sectionTitle: '一、单项选择题',
                type: 'single',
                stem: '下列哪种调度算法可能导致饥饿？',
                options: [
                  { key: 'A', text: '时间片轮转' },
                  { key: 'B', text: '短作业优先' },
                ],
                correctAnswers: ['b'],
                explanation: '长作业可能一直得不到调度。',
                knowledgeTags: ['进程调度'],
              },
            ],
          }),
        ],
        { stopReason: 'toolUse' },
      ),
    ]);

    const brain = new ExamBrainService({ dataDir, models });
    await brain.setActiveModel('faux-google', 'faux-flash');

    const result = await brain.parseExamDocument({
      suggestedTitle: 'OS测验',
      text: '1. 下列哪种调度算法可能导致饥饿？ A. 时间片轮转 B. 短作业优先 答案：B',
      images: [],
      sourceFormat: 'txt',
      isScannedPdfSuspected: false,
    });

    expect(faux.state.callCount).toBe(2);
    expect(result.parsedBy).toBe('faux-google/faux-flash');
    expect(result.questions[0].correctAnswers).toEqual(['B']);
    expect(result.knowledgeTaxonomy).toEqual(['进程调度', '虚拟内存']);
  });

  it('checks model.input.includes("image") and rejects image upload on text-only models gracefully', async () => {
    const dataDir = await makeTempDir();
    const faux = fauxProvider({
      provider: 'faux-text-only',
      models: [{ id: 'text-only-v1', input: ['text'] }],
    });
    const models = createModels();
    models.setProvider(faux.provider);

    const brain = new ExamBrainService({ dataDir, models });
    await brain.setActiveModel('faux-text-only', 'text-only-v1');

    await expect(
      brain.parseExamDocument({
        suggestedTitle: '扫描试卷',
        text: '',
        images: [{ data: 'iVBORw0KGgo=', mimeType: 'image/png', fileName: 'page1.png' }],
        sourceFormat: 'image',
        isScannedPdfSuspected: false,
      }),
    ).rejects.toSatisfy((err: unknown) => {
      return (
        err instanceof BrainServiceError &&
        err.code === 'VISION_NOT_SUPPORTED' &&
        err.message.includes('不支持直接识图')
      );
    });
  });

  it('supports seamless hot-swap between providers to re-analyze knowledge tags on existing neutral data', async () => {
    const dataDir = await makeTempDir();
    const providerA = fauxProvider({
      provider: 'vendor-a',
      models: [{ id: 'model-a', input: ['text', 'image'] }],
    });
    const providerB = fauxProvider({
      provider: 'vendor-b',
      models: [{ id: 'model-b', input: ['text'] }],
    });

    const models = createModels();
    models.setProvider(providerA.provider);
    models.setProvider(providerB.provider);

    providerB.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall('save_knowledge_taxonomy', {
            knowledgeTaxonomy: ['并发与锁机制', '内存管理'],
            assignments: [{ questionId: 'q-1', knowledgeTags: ['并发与锁机制'] }],
          }),
        ],
        { stopReason: 'toolUse' },
      ),
    ]);

    const brain = new ExamBrainService({ dataDir, models });
    await brain.setActiveModel('vendor-b', 'model-b');

    const existingPaper: ExamPaper = {
      schemaVersion: '1.0',
      paperId: 'p-1',
      title: 'OS 试卷',
      driveFolderPath: '/SpeedQuiz_Repo/OS/',
      sourceDriveFileId: 'src-1',
      meta: { createdAt: '2026-12-12T00:00:00Z', parsedBy: 'vendor-a/model-a' },
      knowledgeTaxonomy: ['旧分类'],
      questions: [
        {
          id: 'q-1',
          displayNumber: '1',
          sectionTitle: '一、单选',
          type: 'single',
          stem: '互斥锁用于解决什么问题？',
          options: [
            { key: 'A', text: '竞态条件' },
            { key: 'B', text: '内存碎片' },
          ],
          correctAnswers: ['A'],
          explanation: '互斥锁保证临界区互斥访问。',
          knowledgeTags: ['旧分类'],
        },
      ],
      activeDraft: null,
      attemptHistory: [],
    };

    const retagged = await brain.reanalyzeKnowledge(existingPaper);
    expect(retagged.analyzedBy).toBe('vendor-b/model-b');
    expect(retagged.knowledgeTaxonomy).toEqual(['并发与锁机制', '内存管理']);
    expect(retagged.questions[0].knowledgeTags).toEqual(['并发与锁机制']);
  });

  it('encrypts stored credentials on disk using AES-256-GCM', async () => {
    const dataDir = await makeTempDir();
    const credFile = path.join(dataDir, 'credentials.enc.json');
    const store = new EncryptedFileCredentialStore(credFile, 'super-secret-master-key');

    await store.modify('openai', async () => ({
      type: 'api_key',
      key: 'sk-test-secret-value-12345',
    }));

    const rawOnDisk = await fs.readFile(credFile, 'utf8');
    expect(rawOnDisk).not.toContain('sk-test-secret-value-12345');

    const reloaded = new EncryptedFileCredentialStore(credFile, 'super-secret-master-key');
    const cred = await reloaded.read('openai');
    expect(cred).toEqual({ type: 'api_key', key: 'sk-test-secret-value-12345' });
  });

  it('auto-selects device_code flow on public web for openai-codex without blocking on localhost', async () => {
    const dataDir = await makeTempDir();
    const faux = fauxProvider({
      provider: 'openai-codex',
      models: [{ id: 'gpt-5-codex', input: ['text', 'image'] }],
    });

    // Attach a mock OAuth flow mirroring pi-ai's openai-codex select -> device_code protocol
    const providerWithOAuth = {
      ...faux.provider,
      auth: {
        ...faux.provider.auth,
        oauth: {
          name: 'OpenAI Codex (Mock)',
          isSubscription: true,
          async login(interaction: {
            prompt: (p: {
              type: 'select';
              message: string;
              options: { id: string; label: string }[];
            }) => Promise<string>;
            notify: (e: Record<string, unknown>) => void;
          }) {
            const method = await interaction.prompt({
              type: 'select',
              message: 'Select OpenAI Codex login method:',
              options: [
                { id: 'browser', label: 'Browser login' },
                { id: 'device_code', label: 'Device code login' },
              ],
            });
            expect(method).toBe('device_code');
            interaction.notify({
              type: 'device_code',
              userCode: 'TEST-8899',
              verificationUri: 'https://auth.openai.com/codex/device',
            });
            return {
              type: 'oauth' as const,
              access: 'mock-access-token',
              refresh: 'mock-refresh-token',
              expires: Date.now() + 3600_000,
            };
          },
          async refresh(cred: { type: 'oauth'; access: string; refresh: string; expires: number }) {
            return cred;
          },
          async toAuth(cred: { access: string }) {
            return { apiKey: cred.access };
          },
        },
      },
    };

    const models = createModels();
    models.setProvider(providerWithOAuth);
    const brain = new ExamBrainService({ dataDir, models });

    const session = await brain.startOAuthLogin('openai-codex', { preferWebFlow: true });
    expect(session.events.some((e) => e.type === 'device_code' && e.userCode === 'TEST-8899')).toBe(
      true,
    );
    await new Promise((r) => setTimeout(r, 50));
    const finalSession = brain.getOAuthSession(session.sessionId);
    expect(finalSession?.status).toBe('completed');
  });
});
