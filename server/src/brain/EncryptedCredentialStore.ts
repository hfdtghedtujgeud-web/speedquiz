import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  AuthOperationOptions,
  Credential,
  CredentialInfo,
  CredentialStore,
} from '@earendil-works/pi-ai';

interface EncryptedPayload {
  v: 1;
  iv: string;
  tag: string;
  ciphertext: string;
}

/**
 * Persistent AES-256-GCM encrypted CredentialStore implementing @earendil-works/pi-ai's
 * CredentialStore contract with per-provider serialized read-modify-write locks.
 */
export class EncryptedFileCredentialStore implements CredentialStore {
  private readonly filePath: string;
  private readonly keyBuffer: Buffer;
  private readonly chains = new Map<string, Promise<unknown>>();
  private cache: Record<string, Credential> | null = null;

  constructor(filePath: string, secretKey?: string) {
    this.filePath = filePath;
    const rawKey =
      secretKey && secretKey.trim().length > 0
        ? secretKey.trim()
        : process.env.CREDENTIALS_ENCRYPTION_KEY ||
          process.env.SESSION_SECRET ||
          'speedquiz-dev-fallback-key-change-in-production';
    this.keyBuffer = crypto.createHash('sha256').update(rawKey, 'utf8').digest();
  }

  private async ensureLoaded(): Promise<Record<string, Credential>> {
    if (this.cache !== null) return this.cache;
    try {
      const raw = await fs.readFile(this.filePath, 'utf8');
      const parsed = JSON.parse(raw) as EncryptedPayload;
      if (parsed && parsed.v === 1 && parsed.iv && parsed.tag && parsed.ciphertext) {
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
        this.cache = JSON.parse(decrypted.toString('utf8')) as Record<string, Credential>;
        return this.cache;
      }
    } catch {
      // File missing or unreadable -> start fresh
    }
    this.cache = {};
    return this.cache;
  }

  private async persist(): Promise<void> {
    const data = this.cache ?? {};
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.keyBuffer, iv);
    const plaintext = Buffer.from(JSON.stringify(data), 'utf8');
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();
    const payload: EncryptedPayload = {
      v: 1,
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      ciphertext: ciphertext.toString('base64'),
    };
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    const tmpPath = `${this.filePath}.tmp`;
    await fs.writeFile(tmpPath, JSON.stringify(payload, null, 2), { mode: 0o600 });
    await fs.rename(tmpPath, this.filePath);
  }

  private enqueue<T>(providerId: string, task: () => Promise<T>): Promise<T> {
    const prev = this.chains.get(providerId) ?? Promise.resolve();
    const next = prev.catch(() => undefined).then(task);
    this.chains.set(providerId, next);
    void next.finally(() => {
      if (this.chains.get(providerId) === next) {
        this.chains.delete(providerId);
      }
    });
    return next;
  }

  async read(
    providerId: string,
    _options?: AuthOperationOptions,
  ): Promise<Credential | undefined> {
    const store = await this.ensureLoaded();
    const entry = store[providerId];
    return entry ? structuredClone(entry) : undefined;
  }

  async list(_options?: AuthOperationOptions): Promise<readonly CredentialInfo[]> {
    const store = await this.ensureLoaded();
    return Object.entries(store).map(([providerId, cred]) => ({
      providerId,
      type: cred.type,
    }));
  }

  async modify(
    providerId: string,
    fn: (current: Credential | undefined) => Promise<Credential | undefined>,
    _options?: AuthOperationOptions,
  ): Promise<Credential | undefined> {
    return this.enqueue(providerId, async () => {
      const store = await this.ensureLoaded();
      const current = store[providerId] ? structuredClone(store[providerId]) : undefined;
      const updated = await fn(current);
      if (updated !== undefined) {
        store[providerId] = structuredClone(updated);
        await this.persist();
        return structuredClone(updated);
      }
      return current;
    });
  }

  async delete(providerId: string, _options?: AuthOperationOptions): Promise<void> {
    return this.enqueue(providerId, async () => {
      const store = await this.ensureLoaded();
      if (providerId in store) {
        delete store[providerId];
        await this.persist();
      }
    });
  }
}
