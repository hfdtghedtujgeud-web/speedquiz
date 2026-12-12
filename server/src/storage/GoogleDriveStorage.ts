import { Readable } from 'node:stream';
import { google, type Auth, type drive_v3 } from 'googleapis';
import type {
  ActiveDraft,
  AttemptRecord,
  DriveFolder,
  ExamPaper,
  PaperSummary,
} from '@speedquiz/shared';
import { buildPaperSummary, type StorageRepository } from './StorageRepository.js';

const ROOT_FOLDER_NAME = 'SpeedQuiz_Repo';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const PAPER_SUFFIX = '.paper.json';
const DRAFTS_META_FILE = 'speedquiz_drafts.json';

interface DraftsMetaMap {
  [paperId: string]: ActiveDraft | null;
}

/**
 * Production Google Drive repository adapter.
 * - Auto-initializes `/SpeedQuiz_Repo/` in the user's personal Google Drive.
 * - Stores original uploaded files & standardized neutral `<paperId>.paper.json`
 *   in user-chosen partition subfolders (`/SpeedQuiz_Repo/<Subfolder>/`).
 * - Stores lightweight active drafts in Drive's `appDataFolder` for fast cross-device sync
 *   and zero server disk usage.
 */
export class GoogleDriveStorage implements StorageRepository {
  readonly mode = 'google_drive' as const;
  private readonly drive: drive_v3.Drive;
  private rootFolderId: string | null = null;
  private draftsFileId: string | null = null;

  constructor(authClient: Auth.OAuth2Client) {
    this.drive = google.drive({ version: 'v3', auth: authClient });
  }

  async ensureRootRepo(): Promise<{ rootFolderId: string; rootPath: string }> {
    if (this.rootFolderId) {
      return { rootFolderId: this.rootFolderId, rootPath: `/${ROOT_FOLDER_NAME}/` };
    }

    const res = await this.drive.files.list({
      q: `name = '${ROOT_FOLDER_NAME}' and mimeType = '${FOLDER_MIME}' and 'root' in parents and trashed = false`,
      fields: 'files(id, name)',
      spaces: 'drive',
      pageSize: 1,
    });

    if (res.data.files && res.data.files.length > 0 && res.data.files[0].id) {
      this.rootFolderId = res.data.files[0].id;
    } else {
      const created = await this.drive.files.create({
        requestBody: {
          name: ROOT_FOLDER_NAME,
          mimeType: FOLDER_MIME,
          parents: ['root'],
        },
        fields: 'id',
      });
      if (!created.data.id) {
        throw new Error('无法在 Google Drive 中创建根目录 /SpeedQuiz_Repo/');
      }
      this.rootFolderId = created.data.id;
    }

    // Ensure at least a default partition folder exists if repo is brand new
    const existingSubfolders = await this.listFolders();
    if (existingSubfolders.length === 0) {
      await this.createFolder('默认题库');
    }

    return { rootFolderId: this.rootFolderId, rootPath: `/${ROOT_FOLDER_NAME}/` };
  }

  async listFolders(): Promise<DriveFolder[]> {
    const { rootFolderId } = await this.ensureRootRepo();
    const res = await this.drive.files.list({
      q: `'${rootFolderId}' in parents and mimeType = '${FOLDER_MIME}' and trashed = false`,
      fields: 'files(id, name, createdTime)',
      orderBy: 'name',
      spaces: 'drive',
      pageSize: 100,
    });

    return (res.data.files ?? [])
      .filter((f) => f.id && f.name && !f.name.startsWith('.'))
      .map((f) => ({
        id: f.id!,
        name: f.name!,
        path: `/${ROOT_FOLDER_NAME}/${f.name!}/`,
        createdTime: f.createdTime ?? undefined,
      }));
  }

  async createFolder(name: string): Promise<DriveFolder> {
    const cleaned = name.trim().replace(/[\\/]/g, '-');
    if (!cleaned) {
      throw new Error('分区文件夹名称不能为空');
    }
    const { rootFolderId } = await this.ensureRootRepo();

    // Check duplicate
    const escaped = cleaned.replace(/'/g, "\\'");
    const existing = await this.drive.files.list({
      q: `'${rootFolderId}' in parents and name = '${escaped}' and mimeType = '${FOLDER_MIME}' and trashed = false`,
      fields: 'files(id, name, createdTime)',
      spaces: 'drive',
      pageSize: 1,
    });

    if (existing.data.files && existing.data.files.length > 0 && existing.data.files[0].id) {
      const f = existing.data.files[0];
      return {
        id: f.id!,
        name: f.name!,
        path: `/${ROOT_FOLDER_NAME}/${f.name!}/`,
        createdTime: f.createdTime ?? undefined,
      };
    }

    const created = await this.drive.files.create({
      requestBody: {
        name: cleaned,
        mimeType: FOLDER_MIME,
        parents: [rootFolderId],
      },
      fields: 'id, name, createdTime',
    });

    if (!created.data.id) {
      throw new Error('创建 Google Drive 分区子文件夹失败');
    }

    return {
      id: created.data.id,
      name: created.data.name ?? cleaned,
      path: `/${ROOT_FOLDER_NAME}/${created.data.name ?? cleaned}/`,
      createdTime: created.data.createdTime ?? undefined,
    };
  }

  async uploadSourceFile(
    folderId: string,
    fileName: string,
    mimeType: string,
    buffer: Buffer,
  ): Promise<{ fileId: string }> {
    const res = await this.drive.files.create({
      requestBody: {
        name: fileName,
        parents: [folderId],
      },
      media: {
        mimeType: mimeType || 'application/octet-stream',
        body: Readable.from(buffer),
      },
      fields: 'id',
    });

    if (!res.data.id) {
      throw new Error('上传原始试卷文件至 Google Drive 失败');
    }
    return { fileId: res.data.id };
  }

  private async findPaperFileId(paperId: string): Promise<string | null> {
    const fileName = `${paperId}${PAPER_SUFFIX}`;
    const res = await this.drive.files.list({
      q: `name = '${fileName}' and trashed = false`,
      fields: 'files(id, parents)',
      spaces: 'drive',
      pageSize: 1,
    });
    return res.data.files?.[0]?.id ?? null;
  }

  async savePaper(folderId: string, paper: ExamPaper): Promise<void> {
    const fileName = `${paper.paperId}${PAPER_SUFFIX}`;
    const existingId = await this.findPaperFileId(paper.paperId);
    const body = Readable.from(Buffer.from(JSON.stringify(paper, null, 2), 'utf8'));

    if (existingId) {
      await this.drive.files.update({
        fileId: existingId,
        media: { mimeType: 'application/json', body },
      });
    } else {
      await this.drive.files.create({
        requestBody: {
          name: fileName,
          parents: [folderId],
          mimeType: 'application/json',
        },
        media: { mimeType: 'application/json', body },
        fields: 'id',
      });
    }
  }

  private async readDraftsMeta(): Promise<DraftsMetaMap> {
    if (!this.draftsFileId) {
      const list = await this.drive.files.list({
        spaces: 'appDataFolder',
        q: `name = '${DRAFTS_META_FILE}' and trashed = false`,
        fields: 'files(id)',
        pageSize: 1,
      });
      this.draftsFileId = list.data.files?.[0]?.id ?? null;
    }

    if (!this.draftsFileId) return {};
    try {
      const res = await this.drive.files.get(
        { fileId: this.draftsFileId, alt: 'media' },
        { responseType: 'json' },
      );
      if (res.data && typeof res.data === 'object') {
        return res.data as DraftsMetaMap;
      }
    } catch {
      return {};
    }
    return {};
  }

  private async writeDraftsMeta(map: DraftsMetaMap): Promise<void> {
    const body = Readable.from(Buffer.from(JSON.stringify(map), 'utf8'));
    if (this.draftsFileId) {
      await this.drive.files.update({
        fileId: this.draftsFileId,
        media: { mimeType: 'application/json', body },
      });
    } else {
      const created = await this.drive.files.create({
        requestBody: {
          name: DRAFTS_META_FILE,
          parents: ['appDataFolder'],
          mimeType: 'application/json',
        },
        media: { mimeType: 'application/json', body },
        fields: 'id',
      });
      this.draftsFileId = created.data.id ?? null;
    }
  }

  private async readPaperByFileId(fileId: string): Promise<ExamPaper | null> {
    try {
      const res = await this.drive.files.get(
        { fileId, alt: 'media' },
        { responseType: 'json' },
      );
      if (res.data && typeof res.data === 'object') {
        return res.data as ExamPaper;
      }
      return null;
    } catch {
      return null;
    }
  }

  async listPapers(folderId?: string): Promise<PaperSummary[]> {
    await this.ensureRootRepo();
    const folders = await this.listFolders();
    const targetFolderIds = folderId ? [folderId] : folders.map((f) => f.id);
    if (targetFolderIds.length === 0) return [];

    const parentQuery = targetFolderIds.map((id) => `'${id}' in parents`).join(' or ');
    const res = await this.drive.files.list({
      q: `(${parentQuery}) and name contains '${PAPER_SUFFIX}' and trashed = false`,
      fields: 'files(id, name, modifiedTime)',
      orderBy: 'modifiedTime desc',
      spaces: 'drive',
      pageSize: 100,
    });

    const drafts = await this.readDraftsMeta();
    const files = res.data.files ?? [];
    const papers = await Promise.all(
      files.map(async (f) => {
        if (!f.id) return null;
        const paper = await this.readPaperByFileId(f.id);
        if (!paper) return null;
        if (paper.paperId in drafts) {
          paper.activeDraft = drafts[paper.paperId] ?? null;
        }
        return buildPaperSummary(paper);
      }),
    );

    return papers
      .filter((p): p is PaperSummary => p !== null)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getPaper(paperId: string): Promise<ExamPaper | null> {
    const fileId = await this.findPaperFileId(paperId);
    if (!fileId) return null;
    const paper = await this.readPaperByFileId(fileId);
    if (!paper) return null;
    const drafts = await this.readDraftsMeta();
    if (paperId in drafts) {
      paper.activeDraft = drafts[paperId] ?? null;
    }
    return paper;
  }

  async deletePaper(paperId: string): Promise<void> {
    const fileId = await this.findPaperFileId(paperId);
    if (fileId) {
      await this.drive.files.delete({ fileId });
    }
    const drafts = await this.readDraftsMeta();
    if (paperId in drafts) {
      delete drafts[paperId];
      await this.writeDraftsMeta(drafts);
    }
  }

  async saveDraft(paperId: string, draft: ActiveDraft | null): Promise<void> {
    const drafts = await this.readDraftsMeta();
    if (draft === null) {
      delete drafts[paperId];
    } else {
      drafts[paperId] = draft;
    }
    await this.writeDraftsMeta(drafts);
  }

  async recordAttemptAndClearDraft(
    paperId: string,
    attempt: AttemptRecord,
  ): Promise<ExamPaper> {
    const fileId = await this.findPaperFileId(paperId);
    if (!fileId) throw new Error('未找到目标试卷');
    const paper = await this.readPaperByFileId(fileId);
    if (!paper) throw new Error('读取试卷失败');

    paper.activeDraft = null;
    paper.attemptHistory = [...paper.attemptHistory, attempt];

    const body = Readable.from(Buffer.from(JSON.stringify(paper, null, 2), 'utf8'));
    await this.drive.files.update({
      fileId,
      media: { mimeType: 'application/json', body },
    });

    // Clear cloud temporary draft from appDataFolder
    await this.saveDraft(paperId, null);
    return paper;
  }
}
