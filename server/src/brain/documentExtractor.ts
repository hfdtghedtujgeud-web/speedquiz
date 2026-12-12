import mammoth from 'mammoth';
import { extractText } from 'unpdf';

export interface UploadedFilePayload {
  originalName: string;
  mimeType: string;
  buffer: Buffer;
}

export interface ExtractedImageBlock {
  data: string; // base64
  mimeType: string;
  fileName: string;
}

export interface ExtractedDocumentContent {
  suggestedTitle: string;
  text: string;
  images: ExtractedImageBlock[];
  sourceFormat: 'txt' | 'docx' | 'pdf' | 'image';
  isScannedPdfSuspected: boolean;
}

const IMAGE_MIME_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);

function inferMimeType(fileName: string, mimeType: string): string {
  const lower = fileName.toLowerCase();
  if (mimeType && mimeType !== 'application/octet-stream') {
    if (mimeType === 'image/jpg') return 'image/jpeg';
    return mimeType;
  }
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.docx')) {
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  }
  return 'text/plain';
}

function stripExtension(fileName: string): string {
  return fileName.replace(/\.[^/.]+$/, '').trim() || '未命名试卷';
}

export async function extractDocumentsContent(
  files: UploadedFilePayload[],
): Promise<ExtractedDocumentContent> {
  if (files.length === 0) {
    throw new Error('请至少上传一个试卷文件（支持 PDF / DOCX / TXT / 图片）。');
  }

  const first = files[0];
  const suggestedTitle = stripExtension(first.originalName);
  const textParts: string[] = [];
  const images: ExtractedImageBlock[] = [];
  let sourceFormat: ExtractedDocumentContent['sourceFormat'] = 'txt';
  let isScannedPdfSuspected = false;

  for (const file of files) {
    const mime = inferMimeType(file.originalName, file.mimeType);
    const lowerName = file.originalName.toLowerCase();

    if (IMAGE_MIME_TYPES.has(mime) || /\.(jpe?g|png|webp)$/i.test(lowerName)) {
      sourceFormat = 'image';
      images.push({
        data: file.buffer.toString('base64'),
        mimeType: mime === 'image/jpg' ? 'image/jpeg' : mime,
        fileName: file.originalName,
      });
      continue;
    }

    if (
      mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
      lowerName.endsWith('.docx')
    ) {
      sourceFormat = 'docx';
      const result = await mammoth.extractRawText({ buffer: file.buffer });
      if (result.value.trim()) {
        textParts.push(result.value.trim());
      }
      continue;
    }

    if (mime === 'application/pdf' || lowerName.endsWith('.pdf')) {
      sourceFormat = 'pdf';
      try {
        const uint8 = new Uint8Array(file.buffer);
        const extracted = await extractText(uint8, { mergePages: true });
        const pdfText = Array.isArray(extracted.text)
          ? extracted.text.join('\n\n').trim()
          : String(extracted.text ?? '').trim();
        if (pdfText.length >= 60) {
          textParts.push(pdfText);
        } else {
          isScannedPdfSuspected = true;
          if (pdfText.length > 0) {
            textParts.push(pdfText);
          }
          // Attach PDF bytes as fallback note; scanned PDFs need either OCR or image pages
        }
      } catch (err) {
        isScannedPdfSuspected = true;
        console.warn('PDF text extraction fallback:', err);
      }
      continue;
    }

    // Default: plain text / markdown
    sourceFormat = 'txt';
    const text = file.buffer.toString('utf8').trim();
    if (text) {
      textParts.push(text);
    }
  }

  return {
    suggestedTitle,
    text: textParts.join('\n\n---\n\n'),
    images,
    sourceFormat,
    isScannedPdfSuspected,
  };
}
