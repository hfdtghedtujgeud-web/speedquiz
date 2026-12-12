import type { Question, QuestionType } from '@speedquiz/shared';

/**
 * Deterministic rule-based parser used ONLY when the user explicitly opts into
 * local offline demo mode (without configuring an LLM API key yet) so they can
 * test the upload -> blank quiz -> grading -> charts loop end-to-end.
 */
export function parsePlainTextLocallyDemo(
  text: string,
  title: string,
): {
  title: string;
  knowledgeTaxonomy: string[];
  questions: Question[];
  parsedBy: string;
} {
  const lines = text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim());

  let currentSection = '一、单项选择题';
  let currentSectionType: QuestionType = 'single';

  const questions: Question[] = [];
  let current: {
    displayNumber: string;
    sectionTitle: string;
    type: QuestionType;
    stemLines: string[];
    options: { key: string; text: string }[];
    correctAnswers: string[];
    explanation: string;
    knowledgeTags: string[];
  } | null = null;

  const flush = () => {
    if (!current || current.options.length < 2) return;
    const answers =
      current.correctAnswers.length > 0 ? current.correctAnswers : [current.options[0].key];
    const resolvedType: QuestionType =
      current.type === 'indefinite'
        ? 'indefinite'
        : answers.length > 1
          ? 'multiple'
          : current.type;

    questions.push({
      id: `q-${questions.length + 1}`,
      displayNumber: current.displayNumber,
      sectionTitle: current.sectionTitle,
      type: resolvedType,
      stem: current.stemLines.join(' ').trim(),
      options: current.options,
      correctAnswers: answers,
      explanation: current.explanation || '详见原卷解析。',
      knowledgeTags:
        current.knowledgeTags.length > 0 ? current.knowledgeTags : [inferDemoTag(current.stemLines.join(' '))],
    });
    current = null;
  };

  for (const line of lines) {
    if (!line) continue;

    // Detect section headers
    if (/^[一二三四五六七八九十]+[、.．\s]/.test(line) || /^Part\s+[IVX0-9]+/i.test(line)) {
      flush();
      currentSection = line;
      if (/不定项/.test(line)) currentSectionType = 'indefinite';
      else if (/多选|多项/.test(line)) currentSectionType = 'multiple';
      else currentSectionType = 'single';
      continue;
    }

    // Detect question start: e.g. "1. ..." or "1、" or "第1题"
    const qMatch = line.match(/^(?:第\s*)?(\d+)\s*[.、．)）]\s*(.+)$/);
    if (qMatch) {
      flush();
      const rawStem = qMatch[2];
      // Strip inline answer like "(B)" or "（AC）" at end or inside parentheses
      let inlineAnswers: string[] = [];
      const cleanedStem = rawStem.replace(/[（(]\s*([A-F]{1,6})\s*[）)]/g, (_, ans: string) => {
        inlineAnswers = ans.toUpperCase().split('');
        return '（ ）';
      });
      current = {
        displayNumber: qMatch[1],
        sectionTitle: currentSection,
        type: /不定项/.test(rawStem)
          ? 'indefinite'
          : /多选/.test(rawStem)
            ? 'multiple'
            : currentSectionType,
        stemLines: [cleanedStem],
        options: [],
        correctAnswers: inlineAnswers,
        explanation: '',
        knowledgeTags: [],
      };
      continue;
    }

    if (!current) continue;

    // Detect option line: e.g. "A. ..." or "A、"
    const optMatch = line.match(/^([A-F])\s*[.、．)）:]\s*(.+)$/);
    if (optMatch) {
      current.options.push({
        key: optMatch[1].toUpperCase(),
        text: optMatch[2].replace(/[✓√]/g, '').trim(),
      });
      continue;
    }

    // Detect answer line
    const ansMatch = line.match(/^(?:标准答案|参考答案|答案|Answer)\s*[:：]\s*([A-Fa-f,\s、]+)/i);
    if (ansMatch) {
      const letters = ansMatch[1].toUpperCase().match(/[A-F]/g) ?? [];
      if (letters.length > 0) {
        current.correctAnswers = Array.from(new Set(letters)).sort();
      }
      continue;
    }

    // Detect explanation line
    const expMatch = line.match(/^(?:答案解析|试题解析|解析|Explanation)\s*[:：]\s*(.+)$/i);
    if (expMatch) {
      current.explanation = expMatch[1].trim();
      continue;
    }

    // Detect optional explicit tag line
    const tagMatch = line.match(/^(?:知识点|考点|标签)\s*[:：]\s*(.+)$/i);
    if (tagMatch) {
      current.knowledgeTags = tagMatch[1]
        .split(/[,，、;；/]/)
        .map((s) => s.trim())
        .filter(Boolean);
      continue;
    }

    // Append to stem or explanation
    if (current.explanation) {
      current.explanation += ' ' + line;
    } else if (current.options.length === 0) {
      current.stemLines.push(line);
    }
  }

  flush();

  if (questions.length === 0) {
    throw new Error('本地演示解析未能识别出标准选择题格式，请配置 AI 模型凭证后使用超级大脑拆卷。');
  }

  const taxonomy = Array.from(new Set(questions.flatMap((q) => q.knowledgeTags)));
  return {
    title,
    knowledgeTaxonomy: taxonomy.length > 0 ? taxonomy : ['综合基础'],
    questions,
    parsedBy: 'local-demo/rule-parser',
  };
}

function inferDemoTag(stem: string): string {
  if (/TCP|UDP|IP|路由|网络|DNS|ARP/i.test(stem)) return '网络基础与传输层';
  if (/HTTP|HTTPS|TLS|SSL|Cookie|CORS|REST/i.test(stem)) return 'Web与HTTP协议';
  if (/SQL|索引|事务|数据库|ACID|MVCC|B\+树/i.test(stem)) return '数据库与存储引擎';
  if (/线程|进程|死锁|内存|调度|操作系统|页表/i.test(stem)) return '操作系统原理';
  if (/XSS|CSRF|加密|安全|JWT|OAuth|注入/i.test(stem)) return '系统安全与鉴权';
  if (/排序|复杂度|算法|二叉树|哈希|动态规划/i.test(stem)) return '数据结构与算法';
  return '核心概念综合';
}
