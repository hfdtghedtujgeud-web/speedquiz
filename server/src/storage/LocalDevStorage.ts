import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  ActiveDraft,
  AttemptRecord,
  DriveFolder,
  ExamPaper,
  PaperSummary,
} from '@speedquiz/shared';
import { buildPaperSummary, type StorageRepository } from './StorageRepository.js';

const ROOT_FOLDER_NAME = 'SpeedQuiz_Repo';
const PAPER_SUFFIX = '.paper.json';

interface FolderRecord {
  id: string;
  name: string;
  createdTime: string;
}

interface LocalRepoMeta {
  folders: FolderRecord[];
  paperFolderMap: Record<string, string>;
  drafts: Record<string, ActiveDraft | null>;
}

/**
 * Local sandbox storage mirroring the exact `/SpeedQuiz_Repo/<Subfolder>/` and `.meta/`
 * hierarchy of Google Drive. Activated ONLY when DEV_LOCAL_MODE=true for local preview/tests.
 */
export class LocalDevStorage implements StorageRepository {
  readonly mode = 'local_dev' as const;
  private readonly repoRoot: string;
  private readonly metaFile: string;
  private initialized = false;

  constructor(baseDataDir: string) {
    this.repoRoot = path.join(baseDataDir, ROOT_FOLDER_NAME);
    this.metaFile = path.join(this.repoRoot, '.meta', 'repo-index.json');
  }

  private async readMeta(): Promise<LocalRepoMeta> {
    try {
      const raw = await fs.readFile(this.metaFile, 'utf8');
      return JSON.parse(raw) as LocalRepoMeta;
    } catch {
      return { folders: [], paperFolderMap: {}, drafts: {} };
    }
  }

  private async writeMeta(meta: LocalRepoMeta): Promise<void> {
    await fs.mkdir(path.dirname(this.metaFile), { recursive: true });
    await fs.writeFile(this.metaFile, JSON.stringify(meta, null, 2), 'utf8');
  }

  async ensureRootRepo(): Promise<{ rootFolderId: string; rootPath: string }> {
    await fs.mkdir(path.join(this.repoRoot, '.meta'), { recursive: true });
    if (!this.initialized) {
      const meta = await this.readMeta();
      if (meta.folders.length === 0) {
        const defaultFolder = await this.createFolder('计算机基础');
        await this.createFolder('英语真题');
        await this.seedDemoPaperIfEmpty(defaultFolder);
      }
      this.initialized = true;
    }
    return { rootFolderId: 'local-speedquiz-root', rootPath: `/${ROOT_FOLDER_NAME}/` };
  }

  private async seedDemoPaperIfEmpty(folder: DriveFolder): Promise<void> {
    const samplePaper: ExamPaper = {
      schemaVersion: '1.0',
      paperId: 'demo-cs-core-001',
      title: '计算机核心基础综合速刷卷（示例）',
      driveFolderPath: folder.path,
      sourceDriveFileId: 'local-src-demo-001',
      meta: {
        createdAt: new Date().toISOString(),
        parsedBy: 'google/gemini-2.5-flash',
      },
      knowledgeTaxonomy: [
        '计算机网络',
        '操作系统',
        '数据库原理',
        'Web安全与鉴权',
        '数据结构与算法',
      ],
      questions: [
        {
          id: 'q-1',
          displayNumber: '1',
          sectionTitle: '一、单项选择题',
          type: 'single',
          stem: '在 TCP 三次握手建立连接的过程中，服务端在收到客户端的 SYN 报文后，回复的报文标志位组合是？',
          options: [
            { key: 'A', text: '仅 SYN' },
            { key: 'B', text: 'SYN + ACK' },
            { key: 'C', text: '仅 ACK' },
            { key: 'D', text: 'FIN + ACK' },
          ],
          correctAnswers: ['B'],
          explanation: 'TCP 第二次握手由服务端向客户端发送 SYN=1、ACK=1 的报文段，确认客户端序号并同步自身初始序号。',
          knowledgeTags: ['计算机网络'],
        },
        {
          id: 'q-2',
          displayNumber: '2',
          sectionTitle: '一、单项选择题',
          type: 'single',
          stem: 'InnoDB 存储引擎默认采用哪种索引数据结构来组织聚簇索引，从而兼顾范围查询与磁盘 I/O 效率？',
          options: [
            { key: 'A', text: '红黑树（Red-Black Tree）' },
            { key: 'B', text: '跳表（Skip List）' },
            { key: 'C', text: 'B+ 树（B+ Tree）' },
            { key: 'D', text: '哈希表（Hash Table）' },
          ],
          correctAnswers: ['C'],
          explanation: 'B+ 树非叶子节点仅存索引键，扇出大、树高低，且叶子节点以双向链表串联，非常适合磁盘页读取与区间扫描。',
          knowledgeTags: ['数据库原理'],
        },
        {
          id: 'q-3',
          displayNumber: '3',
          sectionTitle: '一、单项选择题',
          type: 'single',
          stem: '在虚拟内存管理中，引入快表（TLB）的核心目的是为了解决以下哪项性能瓶颈？',
          options: [
            { key: 'A', text: '消除磁盘碎片' },
            { key: 'B', text: '加速虚拟地址到物理地址的页表转换' },
            { key: 'C', text: '减少进程上下文切换时的寄存器保存数量' },
            { key: 'D', text: '避免多线程之间的死锁' },
          ],
          correctAnswers: ['B'],
          explanation: 'TLB 是位于 MMU 内部的高速缓存，缓存近期访问过的页表项，命中时无需访问主存中的多级页表。',
          knowledgeTags: ['操作系统'],
        },
        {
          id: 'q-4',
          displayNumber: '4',
          sectionTitle: '一、单项选择题',
          type: 'single',
          stem: '对于包含 n 个元素的有序数组，使用二分查找定位目标值的最坏时间复杂度为？',
          options: [
            { key: 'A', text: 'O(1)' },
            { key: 'B', text: 'O(log n)' },
            { key: 'C', text: 'O(n)' },
            { key: 'D', text: 'O(n log n)' },
          ],
          correctAnswers: ['B'],
          explanation: '每次比较可将搜索区间减半，因此最坏比较次数为 ⌊log₂n⌋ + 1，时间复杂度为 O(log n)。',
          knowledgeTags: ['数据结构与算法'],
        },
        {
          id: 'q-5',
          displayNumber: '5',
          sectionTitle: '二、多项选择题（严格全对得分）',
          type: 'multiple',
          stem: '根据 RFC 9110 规范，下列哪些 HTTP 请求方法在语义上被定义为“幂等（Idempotent）”方法？',
          options: [
            { key: 'A', text: 'GET' },
            { key: 'B', text: 'POST' },
            { key: 'C', text: 'PUT' },
            { key: 'D', text: 'DELETE' },
          ],
          correctAnswers: ['A', 'C', 'D'],
          explanation: 'GET、HEAD、OPTIONS、PUT、DELETE 在 HTTP 规范中均为幂等方法；POST 通常用于创建非幂等资源或触发副作用操作。',
          knowledgeTags: ['计算机网络'],
        },
        {
          id: 'q-6',
          displayNumber: '6',
          sectionTitle: '二、多项选择题（严格全对得分）',
          type: 'multiple',
          stem: '在 Web 应用安全防护中，以下哪些措施能有效降低跨站脚本攻击（XSS）造成的危害？',
          options: [
            { key: 'A', text: '对不可信用户输入进行上下文相关的 HTML/JS 输出转义' },
            { key: 'B', text: '配置严格的内容安全策略（Content-Security-Policy）' },
            { key: 'C', text: '为会话 Cookie 设置 HttpOnly 属性' },
            { key: 'D', text: '关闭 HTTPS 强制跳转' },
          ],
          correctAnswers: ['A', 'B', 'C'],
          explanation: '输出转义可防止脚本注入执行，CSP 限制脚本来源，HttpOnly 防止前端脚本窃取敏感 Cookie；关闭 HTTPS 会降低传输安全。',
          knowledgeTags: ['Web安全与鉴权'],
        },
        {
          id: 'q-7',
          displayNumber: '7',
          sectionTitle: '二、多项选择题（严格全对得分）',
          type: 'multiple',
          stem: '操作系统中，产生死锁的四个必要条件包括以下哪些选项？',
          options: [
            { key: 'A', text: '互斥条件（Mutual Exclusion）' },
            { key: 'B', text: '占有并等待（Hold and Wait）' },
            { key: 'C', text: '不可剥夺（No Preemption）' },
            { key: 'D', text: '循环等待（Circular Wait）' },
          ],
          correctAnswers: ['A', 'B', 'C', 'D'],
          explanation: 'Coffman 提出的死锁四个必要条件为互斥、占有并等待、不可剥夺和循环等待，破坏任意一条即可预防死锁。',
          knowledgeTags: ['操作系统'],
        },
        {
          id: 'q-8',
          displayNumber: '8',
          sectionTitle: '三、不定项选择题（严格全对得分）',
          type: 'indefinite',
          stem: '关于数据库事务的 ACID 特性与 MVCC（多版本并发控制），下列说法正确的有？',
          options: [
            { key: 'A', text: 'Undo Log 用于支持事务回滚与 MVCC 的历史版本读取' },
            { key: 'B', text: 'Redo Log 通过预写日志（WAL）机制保障事务的持久性（Durability）' },
            { key: 'C', text: 'MVCC 允许读写操作在某些隔离级别下不互相阻塞，提升并发吞吐' },
            { key: 'D', text: '在 Read Committed 隔离级别下完全不会出现不可重复读现象' },
          ],
          correctAnswers: ['A', 'B', 'C'],
          explanation: 'Undo Log 维护版本链与回滚，Redo Log 保障崩溃恢复与持久性，MVCC 实现非阻塞快照读；Read Committed 允许不可重复读，Repeatable Read 才消除不可重复读。',
          knowledgeTags: ['数据库原理'],
        },
      ],
      activeDraft: null,
      attemptHistory: [],
    };

    await this.savePaper(folder.id, samplePaper);
  }

  async listFolders(): Promise<DriveFolder[]> {
    await this.ensureRootRepo();
    const meta = await this.readMeta();
    return meta.folders.map((f) => ({
      id: f.id,
      name: f.name,
      path: `/${ROOT_FOLDER_NAME}/${f.name}/`,
      createdTime: f.createdTime,
    }));
  }

  async createFolder(name: string): Promise<DriveFolder> {
    const cleaned = name.trim().replace(/[\\/]/g, '-');
    if (!cleaned) throw new Error('分区文件夹名称不能为空');

    await fs.mkdir(path.join(this.repoRoot, cleaned), { recursive: true });
    const meta = await this.readMeta();
    const existing = meta.folders.find((f) => f.name === cleaned);
    if (existing) {
      return {
        id: existing.id,
        name: existing.name,
        path: `/${ROOT_FOLDER_NAME}/${existing.name}/`,
        createdTime: existing.createdTime,
      };
    }

    const record: FolderRecord = {
      id: `folder-${crypto.randomUUID().slice(0, 8)}`,
      name: cleaned,
      createdTime: new Date().toISOString(),
    };
    meta.folders.push(record);
    await this.writeMeta(meta);
    return {
      id: record.id,
      name: record.name,
      path: `/${ROOT_FOLDER_NAME}/${record.name}/`,
      createdTime: record.createdTime,
    };
  }

  private async resolveFolderDir(folderId: string): Promise<{ dir: string; folder: FolderRecord }> {
    const meta = await this.readMeta();
    const folder = meta.folders.find((f) => f.id === folderId) ?? meta.folders[0];
    if (!folder) {
      throw new Error('目标分区文件夹不存在');
    }
    const dir = path.join(this.repoRoot, folder.name);
    await fs.mkdir(dir, { recursive: true });
    return { dir, folder };
  }

  async uploadSourceFile(
    folderId: string,
    fileName: string,
    _mimeType: string,
    buffer: Buffer,
  ): Promise<{ fileId: string }> {
    const { dir } = await this.resolveFolderDir(folderId);
    const safeName = `${Date.now()}-${fileName.replace(/[\\/]/g, '_')}`;
    const targetPath = path.join(dir, safeName);
    await fs.writeFile(targetPath, buffer);
    return { fileId: `local-file-${crypto.randomUUID().slice(0, 8)}` };
  }

  async savePaper(folderId: string, paper: ExamPaper): Promise<void> {
    const { dir, folder } = await this.resolveFolderDir(folderId);
    paper.driveFolderPath = `/${ROOT_FOLDER_NAME}/${folder.name}/`;
    const filePath = path.join(dir, `${paper.paperId}${PAPER_SUFFIX}`);
    await fs.writeFile(filePath, JSON.stringify(paper, null, 2), 'utf8');

    const meta = await this.readMeta();
    meta.paperFolderMap[paper.paperId] = folder.id;
    await this.writeMeta(meta);
  }

  async listPapers(folderId?: string): Promise<PaperSummary[]> {
    await this.ensureRootRepo();
    const meta = await this.readMeta();
    const targetFolders = folderId
      ? meta.folders.filter((f) => f.id === folderId)
      : meta.folders;

    const summaries: PaperSummary[] = [];
    for (const folder of targetFolders) {
      const dir = path.join(this.repoRoot, folder.name);
      let entries: string[] = [];
      try {
        entries = await fs.readdir(dir);
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (!entry.endsWith(PAPER_SUFFIX)) continue;
        try {
          const raw = await fs.readFile(path.join(dir, entry), 'utf8');
          const paper = JSON.parse(raw) as ExamPaper;
          if (paper.paperId in meta.drafts) {
            paper.activeDraft = meta.drafts[paper.paperId] ?? null;
          }
          summaries.push(buildPaperSummary(paper));
        } catch {
          // ignore corrupted file
        }
      }
    }

    return summaries.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getPaper(paperId: string): Promise<ExamPaper | null> {
    await this.ensureRootRepo();
    const meta = await this.readMeta();
    const folderId = meta.paperFolderMap[paperId];
    const searchFolders = folderId
      ? meta.folders.filter((f) => f.id === folderId)
      : meta.folders;

    for (const folder of searchFolders) {
      const filePath = path.join(this.repoRoot, folder.name, `${paperId}${PAPER_SUFFIX}`);
      try {
        const raw = await fs.readFile(filePath, 'utf8');
        const paper = JSON.parse(raw) as ExamPaper;
        if (paperId in meta.drafts) {
          paper.activeDraft = meta.drafts[paperId] ?? null;
        }
        return paper;
      } catch {
        // continue
      }
    }
    return null;
  }

  async deletePaper(paperId: string): Promise<void> {
    const meta = await this.readMeta();
    const folderId = meta.paperFolderMap[paperId];
    const folder = meta.folders.find((f) => f.id === folderId);
    if (folder) {
      const filePath = path.join(this.repoRoot, folder.name, `${paperId}${PAPER_SUFFIX}`);
      await fs.rm(filePath, { force: true });
    }
    delete meta.paperFolderMap[paperId];
    delete meta.drafts[paperId];
    await this.writeMeta(meta);
  }

  async saveDraft(paperId: string, draft: ActiveDraft | null): Promise<void> {
    const meta = await this.readMeta();
    if (draft === null) {
      delete meta.drafts[paperId];
    } else {
      meta.drafts[paperId] = draft;
    }
    await this.writeMeta(meta);
  }

  async recordAttemptAndClearDraft(
    paperId: string,
    attempt: AttemptRecord,
  ): Promise<ExamPaper> {
    const paper = await this.getPaper(paperId);
    if (!paper) throw new Error('未找到目标试卷');

    paper.activeDraft = null;
    paper.attemptHistory = [...paper.attemptHistory, attempt];

    const meta = await this.readMeta();
    const folderId = meta.paperFolderMap[paperId] ?? meta.folders[0]?.id;
    await this.savePaper(folderId, paper);

    delete meta.drafts[paperId];
    await this.writeMeta(meta);
    return paper;
  }
}
