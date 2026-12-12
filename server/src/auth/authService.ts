import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { google, type Auth } from 'googleapis';
import type { AuthUser } from '@speedquiz/shared';
import { RuntimeConfigStore } from '../config/runtimeConfig.js';
import { GoogleDriveStorage } from '../storage/GoogleDriveStorage.js';
import { LocalDevStorage } from '../storage/LocalDevStorage.js';
import type { StorageRepository } from '../storage/StorageRepository.js';

export interface SessionRecord {
  sessionId: string;
  user: AuthUser;
  createdAt: string;
  googleTokens?: {
    access_token?: string | null;
    refresh_token?: string | null;
    expiry_date?: number | null;
    scope?: string;
    token_type?: string | null;
  };
}

export class AuthService {
  private readonly sessionsFile: string;
  private readonly keyBuffer: Buffer;
  private readonly dataDir: string;
  private readonly runtimeConfig: RuntimeConfigStore;
  private readonly localDevStorage: LocalDevStorage;
  private sessions = new Map<string, SessionRecord>();
  private loaded = false;

  constructor(dataDir: string, runtimeConfig?: RuntimeConfigStore) {
    this.dataDir = dataDir;
    this.runtimeConfig = runtimeConfig ?? new RuntimeConfigStore(dataDir);
    this.sessionsFile = path.join(dataDir, 'sessions.enc.json');
    this.keyBuffer = crypto
      .createHash('sha256')
      .update(this.runtimeConfig.getSessionSecret(), 'utf8')
      .digest();
    this.localDevStorage = new LocalDevStorage(dataDir);
  }

  getRuntimeConfig(): RuntimeConfigStore {
    return this.runtimeConfig;
  }

  isGoogleOAuthConfigured(): boolean {
    return this.runtimeConfig.isGoogleOAuthConfigured();
  }

  isDevLocalMode(): boolean {
    if (process.env.DEV_LOCAL_MODE === 'true') return true;
    return !this.isGoogleOAuthConfigured() && process.env.NODE_ENV !== 'production';
  }

  getAllowedEmails(): string[] {
    return this.runtimeConfig.getAllowedEmails();
  }

  isEmailAllowed(email: string): boolean {
    const allowed = this.getAllowedEmails();
    if (allowed.length === 0) {
      return this.isDevLocalMode();
    }
    return allowed.includes(email.trim().toLowerCase());
  }

  private createOAuthClient(redirectUri?: string): Auth.OAuth2Client {
    const clientId = this.runtimeConfig.getGoogleClientId();
    const clientSecret = this.runtimeConfig.getGoogleClientSecret();
    const resolvedRedirect =
      redirectUri ||
      process.env.GOOGLE_OAUTH_REDIRECT_URI ||
      `http://localhost:${process.env.PORT || 8080}/api/auth/google/callback`;
    return new google.auth.OAuth2(clientId, clientSecret, resolvedRedirect);
  }

  getGoogleAuthUrl(redirectUri?: string): string {
    if (!this.isGoogleOAuthConfigured()) {
      throw new Error('请先在网页开箱引导中完成 Google OAuth 客户端配置');
    }
    const client = this.createOAuthClient(redirectUri);
    return client.generateAuthUrl({
      access_type: 'offline',
      prompt: 'consent',
      scope: [
        'openid',
        'email',
        'profile',
        'https://www.googleapis.com/auth/drive.file',
        'https://www.googleapis.com/auth/drive.appdata',
      ],
    });
  }

  private async ensureLoaded(): Promise<void> {
    if (this.loaded) return;
    try {
      const raw = await fs.readFile(this.sessionsFile, 'utf8');
      const parsed = JSON.parse(raw) as { iv: string; tag: string; ciphertext: string };
      const decipher = crypto.createDecipheriv(
        'aes-256-gcm',
        this.keyBuffer,
        Buffer.from(parsed.iv, 'base64'),
      );
      decipher.setAuthTag(Buffer.from(parsed.tag, 'base64'));
      const decrypted = Buffer.concat([
        decipher.update(Buffer.from(parsed.ciphertext, 'base64')),
        decipher.final(),
      ]);
      const list = JSON.parse(decrypted.toString('utf8')) as SessionRecord[];
      for (const s of list) {
        this.sessions.set(s.sessionId, s);
      }
    } catch {
      // no sessions yet
    }
    this.loaded = true;
  }

  private async persist(): Promise<void> {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.keyBuffer, iv);
    const data = Buffer.from(JSON.stringify(Array.from(this.sessions.values())), 'utf8');
    const ciphertext = Buffer.concat([cipher.update(data), cipher.final()]);
    const tag = cipher.getAuthTag();
    await fs.mkdir(this.dataDir, { recursive: true });
    await fs.writeFile(
      this.sessionsFile,
      JSON.stringify({
        iv: iv.toString('base64'),
        tag: tag.toString('base64'),
        ciphertext: ciphertext.toString('base64'),
      }),
      { mode: 0o600 },
    );
  }

  async handleGoogleCallback(code: string, redirectUri?: string): Promise<SessionRecord> {
    await this.ensureLoaded();
    const client = this.createOAuthClient(redirectUri);
    const { tokens } = await client.getToken(code);
    client.setCredentials(tokens);

    const oauth2 = google.oauth2({ version: 'v2', auth: client });
    const userInfoRes = await oauth2.userinfo.get();
    const email = userInfoRes.data.email?.trim().toLowerCase();
    if (!email) {
      throw new Error('未能从 Google 账号获取邮箱信息');
    }

    if (!this.isEmailAllowed(email)) {
      throw new Error(`FORBIDDEN_EMAIL:${email}`);
    }

    const sessionId = crypto.randomBytes(32).toString('hex');
    const record: SessionRecord = {
      sessionId,
      createdAt: new Date().toISOString(),
      user: {
        email,
        name: userInfoRes.data.name || email.split('@')[0],
        picture: userInfoRes.data.picture || undefined,
        storageMode: 'google_drive',
      },
      googleTokens: tokens,
    };

    this.sessions.set(sessionId, record);
    await this.persist();
    return record;
  }

  async createDevLocalSession(requestedEmail?: string): Promise<SessionRecord> {
    if (!this.isDevLocalMode()) {
      throw new Error('生产环境已禁用本地演示登录，请使用 Google 账号登录。');
    }
    await this.ensureLoaded();
    const allowed = this.getAllowedEmails();
    const email = requestedEmail?.trim().toLowerCase() || allowed[0] || 'owner@speedquiz.local';
    if (!this.isEmailAllowed(email)) {
      throw new Error(`FORBIDDEN_EMAIL:${email}`);
    }

    const sessionId = crypto.randomBytes(32).toString('hex');
    const record: SessionRecord = {
      sessionId,
      createdAt: new Date().toISOString(),
      user: {
        email,
        name: email.split('@')[0],
        storageMode: 'local_dev',
      },
    };
    this.sessions.set(sessionId, record);
    await this.persist();
    return record;
  }

  async getSession(sessionId: string | undefined): Promise<SessionRecord | null> {
    if (!sessionId) return null;
    await this.ensureLoaded();
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    if (!this.isEmailAllowed(session.user.email)) {
      return null;
    }
    return session;
  }

  async destroySession(sessionId: string | undefined): Promise<void> {
    if (!sessionId) return;
    await this.ensureLoaded();
    if (this.sessions.delete(sessionId)) {
      await this.persist();
    }
  }

  getStorageForSession(session: SessionRecord): StorageRepository {
    if (session.user.storageMode === 'google_drive' && session.googleTokens) {
      const client = this.createOAuthClient();
      client.setCredentials(session.googleTokens);
      client.on('tokens', (newTokens) => {
        session.googleTokens = { ...session.googleTokens, ...newTokens };
        void this.persist();
      });
      return new GoogleDriveStorage(client);
    }
    return this.localDevStorage;
  }
}
