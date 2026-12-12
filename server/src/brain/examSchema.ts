import { StringEnum, type Tool } from '@earendil-works/pi-ai';
import { arr, obj, type Static, str } from '@earendil-works/pi-schema';
import { normalizeAnswerKeys, type Question, type QuestionType } from '@speedquiz/shared';

export const OptionSchema = obj({
  key: str({ description: 'Option key letter such as A, B, C, D, E', minLength: 1 }),
  text: str({ description: 'Clean option text with no answer markers', minLength: 1 }),
});

export const ParsedQuestionSchema = obj({
  displayNumber: str({
    description: 'Original question number from the paper, e.g. "1", "2", "15"',
    minLength: 1,
  }),
  sectionTitle: str({
    description: 'Original section heading, e.g. "一、单项选择题" or "Part I Multiple Choice"',
    minLength: 1,
  }),
  type: StringEnum(['single', 'multiple', 'indefinite'], {
    description:
      'Question type: single (单选题), multiple (多选题), or indefinite (不定项选择题)',
  }),
  stem: str({
    description:
      'Clean question stem with all inline answers, checkmarks, bold answer hints, and explanations completely stripped',
    minLength: 1,
  }),
  options: arr(OptionSchema, {
    description: 'Ordered answer options without any answer markers',
    minItems: 2,
  }),
  correctAnswers: arr(str({ minLength: 1 }), {
    description: 'Standard answer option keys, e.g. ["B"] or ["A", "C", "D"]',
    minItems: 1,
  }),
  explanation: str({
    description:
      'Original explanation extracted from the exam paper (or concise factual explanation if original paper lacked one)',
  }),
  knowledgeTags: arr(str({ minLength: 1 }), {
    description: '1 to 2 knowledge tags chosen strictly from knowledgeTaxonomy',
    minItems: 1,
  }),
});

export const ParsedExamOutputSchema = obj({
  title: str({ description: 'Concise title of the exam paper', minLength: 1 }),
  knowledgeTaxonomy: arr(str({ minLength: 1 }), {
    description:
      '4 to 8 clear, non-overlapping core knowledge categories summarizing the entire exam paper',
    minItems: 1,
    maxItems: 10,
  }),
  questions: arr(ParsedQuestionSchema, {
    description: 'All parsed choice questions in their original paper order',
    minItems: 1,
  }),
});

export type ParsedExamOutput = Static<typeof ParsedExamOutputSchema>;

export const parseExamTool: Tool = {
  name: 'save_parsed_exam',
  description:
    'Save the fully parsed blank exam paper, hidden answer keys/explanations, and global knowledge taxonomy in vendor-neutral format.',
  parameters: ParsedExamOutputSchema,
  constrainedSampling: { type: 'json_schema', strict: 'prefer' },
};

export const RetagKnowledgeOutputSchema = obj({
  knowledgeTaxonomy: arr(str({ minLength: 1 }), {
    description: '4 to 8 clear, mutually distinct core knowledge categories covering the whole paper',
    minItems: 1,
    maxItems: 10,
  }),
  assignments: arr(
    obj({
      questionId: str({ minLength: 1 }),
      knowledgeTags: arr(str({ minLength: 1 }), { minItems: 1 }),
    }),
    { minItems: 1 },
  ),
});

export type RetagKnowledgeOutput = Static<typeof RetagKnowledgeOutputSchema>;

export const retagKnowledgeTool: Tool = {
  name: 'save_knowledge_taxonomy',
  description:
    'Save the re-clustered global knowledge taxonomy (4-8 dimensions) and per-question knowledge tag assignments.',
  parameters: RetagKnowledgeOutputSchema,
  constrainedSampling: { type: 'json_schema', strict: 'prefer' },
};

export function normalizeParsedQuestions(parsed: ParsedExamOutput): {
  title: string;
  knowledgeTaxonomy: string[];
  questions: Question[];
} {
  const taxonomySet = new Set<string>();
  for (const tag of parsed.knowledgeTaxonomy) {
    const cleaned = tag.trim();
    if (cleaned) taxonomySet.add(cleaned);
  }

  const questions: Question[] = parsed.questions.map((q, index) => {
    const validType: QuestionType =
      q.type === 'multiple' || q.type === 'indefinite' ? q.type : 'single';
    const options = q.options.map((opt) => ({
      key: opt.key.trim().toUpperCase().replace(/[.)、．]$/, ''),
      text: opt.text.trim(),
    }));
    const correctAnswers = normalizeAnswerKeys(q.correctAnswers);
    const tags = q.knowledgeTags
      .map((t) => t.trim())
      .filter((t) => t.length > 0);
    for (const tag of tags) {
      taxonomySet.add(tag);
    }

    return {
      id: `q-${index + 1}`,
      displayNumber: q.displayNumber.trim() || String(index + 1),
      sectionTitle: q.sectionTitle.trim() || '一、选择题',
      type: validType,
      stem: q.stem.trim(),
      options,
      correctAnswers: correctAnswers.length > 0 ? correctAnswers : [options[0]?.key ?? 'A'],
      explanation: q.explanation.trim(),
      knowledgeTags: tags.length > 0 ? tags : [Array.from(taxonomySet)[0] ?? '综合基础'],
    };
  });

  const knowledgeTaxonomy = Array.from(taxonomySet);
  if (knowledgeTaxonomy.length === 0) {
    knowledgeTaxonomy.push('综合基础');
  }

  return {
    title: parsed.title.trim() || '未命名试卷',
    knowledgeTaxonomy,
    questions,
  };
}
