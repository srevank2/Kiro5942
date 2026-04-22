import { PDFParse } from 'pdf-parse';
import mammoth from 'mammoth';
import type { ExtractedText } from '@ai-recruitment/shared';

type SupportedMimeType =
  | 'application/pdf'
  | 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export class TextExtractor {
  async extract(fileBuffer: Buffer, mimeType: SupportedMimeType): Promise<ExtractedText> {
    if (fileBuffer.length === 0) {
      throw new Error('Empty file buffer provided');
    }

    if (
      mimeType !== 'application/pdf' &&
      mimeType !== 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    ) {
      throw new Error(`Unsupported MIME type: ${mimeType}`);
    }

    if (mimeType === 'application/pdf') {
      return this.extractPdf(fileBuffer);
    }

    return this.extractDocx(fileBuffer);
  }

  private async extractPdf(buffer: Buffer): Promise<ExtractedText> {
    try {
      const parser = new PDFParse({ data: buffer });
      const result = await parser.getText();
      return {
        rawText: result.text,
        pageCount: result.total,
        extractionMethod: 'pdf-parse',
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`PDF extraction failed: ${message}`);
    }
  }

  private async extractDocx(buffer: Buffer): Promise<ExtractedText> {
    try {
      const result = await mammoth.extractRawText({ buffer });
      return {
        rawText: result.value,
        extractionMethod: 'mammoth',
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`DOCX extraction failed: ${message}`);
    }
  }
}
