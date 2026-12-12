import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  createModels,
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from '@earendil-works/pi-ai';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { ExamBrainService } from './brain/ExamBrainService.js';

const tempDirs: string[] = [];
const servers: http.Server[] = [];

async function startTestServer(allowedEmails: string) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'speedquiz-e2e-'));
  tempDirs.push(dataDir);

  process.env.DEV_LOCAL_MODE = 'true';
  process.env.ALLOWED_USER_EMAILS = allowedEmails;

  const fauxA = fauxProvider({
    provider: 'vendor-alpha',
    models: [{ id: 'alpha-vision', input: ['text', 'image'] }],
  });
  const fauxB = fauxProvider({
    provider: 'vendor-beta',
    models: [{ id: 'beta-text', input: ['text'] }],
  });
  const models = createModels();
  models.setProvider(fauxA.provider);
  models.setProvider(fauxB.provider);

  const brainService = new ExamBrainService({ dataDir, models });
  await brainService.setActiveModel('vendor-alpha', 'alpha-vision');

  const { app } = createApp({ dataDir, brainService });
  const server = app.listen(0);
  servers.push(server);
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    fauxA,
    fauxB,
  };
}

afterEach(async () => {
  while (servers.length > 0) {
    const s = servers.pop()!;
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true });
  }
});

describe('End-to-End API Flow', () => {
  it('enforces email whitelist, parses exam, hides answers, clears draft on submit, and survives provider hot-swap', async () => {
    const { baseUrl, fauxA, fauxB } = await startTestServer('alice@example.com');

    // 1. Non-whitelisted email is rejected with 403
    const forbiddenRes = await fetch(`${baseUrl}/api/auth/dev-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'intruder@example.com' }),
    });
    expect(forbiddenRes.status).toBe(403);

    // 2. Whitelisted email succeeds
    const loginRes = await fetch(`${baseUrl}/api/auth/dev-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'alice@example.com' }),
    });
    expect(loginRes.status).toBe(200);
    const cookie = loginRes.headers.get('set-cookie')?.split(';')[0] ?? '';
    expect(cookie).toContain('speedquiz_session=');

    // 3. Create custom Drive partition folder
    const folderRes = await fetch(`${baseUrl}/api/folders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ name: '法考专题' }),
    });
    expect(folderRes.status).toBe(201);
    const { folder } = (await folderRes.json()) as { folder: { id: string; path: string } };
    expect(folder.path).toBe('/SpeedQuiz_Repo/法考专题/');

    // 4. Upload exam parsed by vendor-alpha
    fauxA.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall('save_parsed_exam', {
            title: '民法典速刷测验',
            knowledgeTaxonomy: ['物权编', '合同编'],
            questions: [
              {
                displayNumber: '1',
                sectionTitle: '一、单项选择题',
                type: 'single',
                stem: '不动产物权的设立一般自何时发生效力？',
                options: [
                  { key: 'A', text: '合同成立时' },
                  { key: 'B', text: '记载于不动产登记簿时' },
                ],
                correctAnswers: ['B'],
                explanation: '民法典第209条规定经依法登记发生效力。',
                knowledgeTags: ['物权编'],
              },
              {
                displayNumber: '2',
                sectionTitle: '二、多项选择题',
                type: 'multiple',
                stem: '下列哪些属于要约失效的情形？',
                options: [
                  { key: 'A', text: '要约被拒绝' },
                  { key: 'B', text: '要约被依法撤销' },
                  { key: 'C', text: '承诺期限届满未作承诺' },
                ],
                correctAnswers: ['A', 'B', 'C'],
                explanation: '三项均导致要约失效。',
                knowledgeTags: ['合同编'],
              },
            ],
          }),
        ],
        { stopReason: 'toolUse' },
      ),
    ]);

    const fd = new FormData();
    fd.append('folderId', folder.id);
    fd.append('files', new Blob(['1. 不动产物权...'], { type: 'text/plain' }), 'civil_law.txt');
    const uploadRes = await fetch(`${baseUrl}/api/papers/upload`, {
      method: 'POST',
      headers: { Cookie: cookie },
      body: fd,
    });
    expect(uploadRes.status).toBe(201);
    const { paperId } = (await uploadRes.json()) as { paperId: string };

    // 5. Blank paper strictly hides answers & explanations
    const blankRes = await fetch(`${baseUrl}/api/papers/${paperId}/blank`, {
      headers: { Cookie: cookie },
    });
    const blankData = (await blankRes.json()) as {
      paper: { questions: Record<string, unknown>[] };
    };
    expect(blankData.paper.questions).toHaveLength(2);
    expect('correctAnswers' in blankData.paper.questions[0]).toBe(false);
    expect('explanation' in blankData.paper.questions[0]).toBe(false);

    // 6. Save draft, then submit in scored mode -> draft auto-cleared & history archived
    await fetch(`${baseUrl}/api/papers/${paperId}/draft`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        draft: {
          mode: 'full',
          scoringMode: 'scored',
          scoringRules: {
            single: { correct: 2, wrong: 0 },
            multiple: { correct: 4, wrong: -1 },
            indefinite: { correct: 4, wrong: 0 },
          },
          answers: { 'q-1': ['B'], 'q-2': ['A', 'B'] }, // q-2 missing C -> wrong (-1)
          updatedAt: new Date().toISOString(),
        },
      }),
    });

    const submitRes = await fetch(`${baseUrl}/api/papers/${paperId}/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        mode: 'full',
        scoringMode: 'scored',
        scoringRules: {
          single: { correct: 2, wrong: 0 },
          multiple: { correct: 4, wrong: -1 },
          indefinite: { correct: 4, wrong: 0 },
        },
        answers: { 'q-1': ['B'], 'q-2': ['A', 'B'] },
      }),
    });
    expect(submitRes.status).toBe(200);
    const submitData = (await submitRes.json()) as {
      report: { attempt: { score: number; wrongQuestionIds: string[] } };
      paperSummary: { hasActiveDraft: boolean; attemptCount: number };
    };
    expect(submitData.report.attempt.score).toBe(1); // +2 - 1 = 1
    expect(submitData.report.attempt.wrongQuestionIds).toEqual(['q-2']);
    expect(submitData.paperSummary.hasActiveDraft).toBe(false);
    expect(submitData.paperSummary.attemptCount).toBe(1);

    // 7. Hot-swap active brain to vendor-beta and verify existing paper + re-tagging work seamlessly
    const swapRes = await fetch(`${baseUrl}/api/brain/active`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ providerId: 'vendor-beta', modelId: 'beta-text' }),
    });
    expect(swapRes.status).toBe(200);

    fauxB.setResponses([
      fauxAssistantMessage(
        [
          fauxToolCall('save_knowledge_taxonomy', {
            knowledgeTaxonomy: ['物权登记效力', '合同要约规则'],
            assignments: [
              { questionId: 'q-1', knowledgeTags: ['物权登记效力'] },
              { questionId: 'q-2', knowledgeTags: ['合同要约规则'] },
            ],
          }),
        ],
        { stopReason: 'toolUse' },
      ),
    ]);

    const retagRes = await fetch(`${baseUrl}/api/papers/${paperId}/reanalyze-knowledge`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
    expect(retagRes.status).toBe(200);
    const retagData = (await retagRes.json()) as {
      analyzedBy: string;
      knowledgeTaxonomy: string[];
      paperSummary: { attemptCount: number };
    };
    expect(retagData.analyzedBy).toBe('vendor-beta/beta-text');
    expect(retagData.knowledgeTaxonomy).toEqual(['物权登记效力', '合同要约规则']);
    expect(retagData.paperSummary.attemptCount).toBe(1); // history preserved untouched!
  });

  it('boots cleanly with zero AI keys/secrets, auto-generates secrets, and locks /api/setup/google after setup', async () => {
    const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'speedquiz-setup-'));
    tempDirs.push(dataDir);

    delete process.env.SESSION_SECRET;
    delete process.env.CREDENTIALS_ENCRYPTION_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_OAUTH_CLIENT_ID;
    delete process.env.GOOGLE_OAUTH_CLIENT_SECRET;
    delete process.env.ALLOWED_USER_EMAILS;
    process.env.DEV_LOCAL_MODE = 'true';

    const { app } = createApp({ dataDir });
    const server = app.listen(0);
    servers.push(server);
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const baseUrl = `http://127.0.0.1:${port}`;

    // 1. Secrets file auto-created with strong random values
    const secretsRaw = await fs.readFile(path.join(dataDir, 'app-secrets.json'), 'utf8');
    const secrets = JSON.parse(secretsRaw) as {
      sessionSecret: string;
      credentialsEncryptionKey: string;
      deviceId: string;
    };
    expect(secrets.sessionSecret.length).toBeGreaterThanOrEqual(64);
    expect(secrets.credentialsEncryptionKey.length).toBeGreaterThanOrEqual(64);
    expect(secrets.deviceId).toMatch(/^[0-9a-f-]{36}$/i);

    // 2. Setup status reports unconfigured + auto-detected redirect URI
    const statusRes = await fetch(`${baseUrl}/api/setup/status`);
    const statusData = (await statusRes.json()) as {
      googleOAuthConfigured: boolean;
      secretsAutoGenerated: boolean;
      detectedRedirectUri: string;
    };
    expect(statusData.googleOAuthConfigured).toBe(false);
    expect(statusData.secretsAutoGenerated).toBe(true);
    expect(statusData.detectedRedirectUri).toContain('/api/auth/google/callback');

    // 3. Invalid client ID rejected
    const badRes = await fetch(`${baseUrl}/api/setup/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientId: 'not-a-google-id',
        clientSecret: 'GOCSPX-testsecret123',
        allowedEmails: 'owner@gmail.com',
      }),
    });
    expect(badRes.status).toBe(400);

    // 4. Valid visual setup succeeds & encrypts config on disk
    const okRes = await fetch(`${baseUrl}/api/setup/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientId: '123456789-abc.apps.googleusercontent.com',
        clientSecret: 'GOCSPX-testsecret12345',
        allowedEmails: 'owner@gmail.com',
      }),
    });
    expect(okRes.status).toBe(200);
    const okData = (await okRes.json()) as {
      googleOAuthConfigured: boolean;
      googleAuthUrl: string;
    };
    expect(okData.googleOAuthConfigured).toBe(true);
    expect(okData.googleAuthUrl).toContain('accounts.google.com/o/oauth2');

    // Verify encrypted on disk (no plaintext client secret)
    const encRaw = await fs.readFile(path.join(dataDir, 'google-oauth.enc.json'), 'utf8');
    expect(encRaw).not.toContain('GOCSPX-testsecret12345');

    // 5. Subsequent unauthenticated overwrite attempt is rejected with 403 SETUP_LOCKED
    const lockedRes = await fetch(`${baseUrl}/api/setup/google`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientId: '999999999-evil.apps.googleusercontent.com',
        clientSecret: 'GOCSPX-evilsecret999',
        allowedEmails: 'attacker@gmail.com',
      }),
    });
    expect(lockedRes.status).toBe(403);
  });
});
