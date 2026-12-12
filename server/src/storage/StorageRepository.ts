import type {
  ActiveDraft,
  AttemptRecord,
  DriveFolder,
  ExamPaper,
  PaperSummary,
} from '@speedquiz/shared';
import { computeCumulativeWrongIds, computeLatestWrongIds } from '@speedquiz/shared';

export interface StorageRepository {
  readonly mode: 'google_drive' | 'local_dev';
  ensureRootRepo(): Promise<{ rootFolderId: string; rootPath: string }>;
  listFolders(): Promise<DriveFolder[]>;
  createFolder(name: string): Promise<DriveFolder>;
  uploadSourceFile(
    folderId: string,
    fileName: string,
    mimeType: string,
    buffer: Buffer,
  ): Promise<{ fileId: string }>;
  savePaper(folderId: string, paper: ExamPaper): Promise<void>;
  listPapers(folderId?: string): Promise<PaperSummary[]>;
  getPaper(paperId: string): Promise<ExamPaper | null>;
  deletePaper(paperId: string): Promise<void>;
  saveDraft(paperId: string, draft: ActiveDraft | null): Promise<void>;
  recordAttemptAndClearDraft(paperId: string, attempt: AttemptRecord): Promise<ExamPaper>;
}

export function buildPaperSummary(paper: ExamPaper): PaperSummary {
  const lastAttempt =
    paper.attemptHistory.length > 0
      ? paper.attemptHistory[paper.attemptHistory.length - 1]
      : null;
  const activeDraftAnsweredCount = paper.activeDraft
    ? Object.values(paper.activeDraft.answers).filter((a) => a && a.length > 0).length
    : 0;

  return {
    paperId: paper.paperId,
    title: paper.title,
    driveFolderPath: paper.driveFolderPath,
    sourceDriveFileId: paper.sourceDriveFileId,
    createdAt: paper.meta.createdAt,
    parsedBy: paper.meta.parsedBy,
    questionCount: paper.questions.length,
    knowledgeTaxonomy: paper.knowledgeTaxonomy,
    hasActiveDraft: paper.activeDraft !== null,
    activeDraftUpdatedAt: paper.activeDraft?.updatedAt ?? null,
    activeDraftAnsweredCount,
    attemptCount: paper.attemptHistory.length,
    lastAttempt,
    cumulativeWrongCount: computeCumulativeWrongIds(paper).length,
    latestWrongCount: computeLatestWrongIds(paper).length,
  };
}
