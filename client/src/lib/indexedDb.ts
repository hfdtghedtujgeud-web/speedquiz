import type { ActiveDraft } from '@speedquiz/shared';

const DB_NAME = 'speedquiz_local_db';
const DB_VERSION = 1;
const STORE_NAME = 'drafts';

interface DraftRecord {
  paperId: string;
  draft: ActiveDraft;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'paperId' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB'));
  });
}

/**
 * Local anti-loss layer: writes to browser IndexedDB on every single option click (<5ms).
 * Survives offline mode, page refresh, navigation away, and accidental tab closure.
 */
export async function saveLocalDraft(paperId: string, draft: ActiveDraft): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const record: DraftRecord = { paperId, draft };
      store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (err) {
    console.warn('[SpeedQuiz IndexedDB] save fallback to localStorage:', err);
    try {
      localStorage.setItem(`speedquiz_draft_${paperId}`, JSON.stringify(draft));
    } catch {
      // ignore quota error
    }
  }
}

export async function loadLocalDraft(paperId: string): Promise<ActiveDraft | null> {
  try {
    const db = await openDb();
    const record = await new Promise<DraftRecord | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(paperId);
      req.onsuccess = () => resolve(req.result as DraftRecord | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (record?.draft) return record.draft;
  } catch {
    // fallback below
  }
  try {
    const fallback = localStorage.getItem(`speedquiz_draft_${paperId}`);
    return fallback ? (JSON.parse(fallback) as ActiveDraft) : null;
  } catch {
    return null;
  }
}

export async function deleteLocalDraft(paperId: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.delete(paperId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // ignore
  }
  try {
    localStorage.removeItem(`speedquiz_draft_${paperId}`);
  } catch {
    // ignore
  }
}

export async function listAllLocalDraftIds(): Promise<Record<string, ActiveDraft>> {
  const result: Record<string, ActiveDraft> = {};
  try {
    const db = await openDb();
    const records = await new Promise<DraftRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result as DraftRecord[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    for (const r of records) {
      if (r.paperId && r.draft) result[r.paperId] = r.draft;
    }
  } catch {
    // ignore
  }
  return result;
}
