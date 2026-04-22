import { describe, it, expect, vi, beforeEach } from 'vitest';
import { TextExtractor } from './text-extractor.js';

// ---------------------------------------------------------------------------
// Mock pdf-parse and mammoth before importing the module under test
// ---------------------------------------------------------------------------

vi.mock('pdf-parse', () => {
  return {
    PDFParse: vi.fn(),
  };
});

vi.mock('mammoth', () => {
  return {
    default: {
      extractRawText: vi.fn(),
    },
  };
});

// Import mocked modules so we can configure them per test
import { PDFParse } from 'pdf-parse';
import mammoth from 'mammoth';

const MockedPDFParse = PDFParse as unknown as ReturnType<typeof vi.fn>;
const mockedMammoth = mammoth as { extractRawText: ReturnType<typeof vi.fn> };

// ---------------------------------------------------------------------------
// Fixture buffers
// ---------------------------------------------------------------------------

/** A non-empty buffer that stands in for a valid PDF file. */
const simplePdfBuffer = Buffer.from('%PDF-1.4 simple resume content');

/** A non-empty buffer that stands in for a multi-page PDF file. */
const multiPagePdfBuffer = Buffer.from('%PDF-1.4 multi-page resume content page1 page2 page3');

/** A non-empty buffer that stands in for a valid DOCX file. */
const simpleDocxBuffer = Buffer.from('PK\x03\x04 simple docx content');

/** A non-empty buffer that stands in for a section-heavy DOCX file. */
const sectionHeavyDocxBuffer = Buffer.from('PK\x03\x04 section-heavy docx content');

/** A non-empty buffer that simulates a corrupted file. */
const corruptedBuffer = Buffer.from('\x00\x01\x02\x03\xFF\xFE corrupted data');

/** An empty buffer. */
const emptyBuffer = Buffer.alloc(0);

// ---------------------------------------------------------------------------
// MIME type constants
// ---------------------------------------------------------------------------

const PDF_MIME = 'application/pdf' as const;
const DOCX_MIME =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document' as const;

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('TextExtractor', () => {
  let extractor: TextExtractor;

  beforeEach(() => {
    extractor = new TextExtractor();
    vi.clearAllMocks();
  });

  // -------------------------------------------------------------------------
  // PDF extraction — Requirement 2.7: preserve reading order
  // -------------------------------------------------------------------------

  describe('PDF extraction', () => {
    it('extracts text from a simple PDF and returns pdf-parse as extractionMethod', async () => {
      const getText = vi.fn().mockResolvedValue({ text: 'Jane Doe\nSoftware Engineer', total: 1 });
      MockedPDFParse.mockImplementation(() => ({ getText }));

      const result = await extractor.extract(simplePdfBuffer, PDF_MIME);

      expect(result.extractionMethod).toBe('pdf-parse');
      expect(result.rawText).toBe('Jane Doe\nSoftware Engineer');
      expect(result.pageCount).toBe(1);
    });

    it('preserves reading order — text is returned exactly as pdf-parse provides it', async () => {
      // Reading order is preserved when the rawText equals the text returned by pdf-parse
      // without any reordering or transformation.
      const orderedText =
        'Contact Information\nJohn Smith\njohn@example.com\n\nWork Experience\nEngineer at Acme\n\nEducation\nB.Sc. Computer Science';
      const getText = vi.fn().mockResolvedValue({ text: orderedText, total: 1 });
      MockedPDFParse.mockImplementation(() => ({ getText }));

      const result = await extractor.extract(simplePdfBuffer, PDF_MIME);

      expect(result.rawText).toBe(orderedText);
    });

    it('extracts text from a multi-page PDF and reports correct pageCount', async () => {
      const getText = vi
        .fn()
        .mockResolvedValue({ text: 'Page 1 content\nPage 2 content\nPage 3 content', total: 3 });
      MockedPDFParse.mockImplementation(() => ({ getText }));

      const result = await extractor.extract(multiPagePdfBuffer, PDF_MIME);

      expect(result.pageCount).toBe(3);
      expect(result.rawText).toContain('Page 1 content');
      expect(result.rawText).toContain('Page 2 content');
      expect(result.rawText).toContain('Page 3 content');
      expect(result.extractionMethod).toBe('pdf-parse');
    });

    it('passes the file buffer to PDFParse constructor', async () => {
      const getText = vi.fn().mockResolvedValue({ text: 'some text', total: 1 });
      MockedPDFParse.mockImplementation(() => ({ getText }));

      await extractor.extract(simplePdfBuffer, PDF_MIME);

      expect(MockedPDFParse).toHaveBeenCalledWith({ data: simplePdfBuffer });
    });

    it('throws a wrapped error when pdf-parse fails on a corrupted buffer', async () => {
      const getText = vi.fn().mockRejectedValue(new Error('Invalid PDF structure'));
      MockedPDFParse.mockImplementation(() => ({ getText }));

      await expect(extractor.extract(corruptedBuffer, PDF_MIME)).rejects.toThrow(
        'PDF extraction failed: Invalid PDF structure',
      );
    });

    it('wraps non-Error throws from pdf-parse into a descriptive error', async () => {
      const getText = vi.fn().mockRejectedValue('string error from pdf-parse');
      MockedPDFParse.mockImplementation(() => ({ getText }));

      await expect(extractor.extract(corruptedBuffer, PDF_MIME)).rejects.toThrow(
        'PDF extraction failed:',
      );
    });
  });

  // -------------------------------------------------------------------------
  // DOCX extraction — Requirement 2.6: preserve section structure
  // -------------------------------------------------------------------------

  describe('DOCX extraction', () => {
    it('extracts text from a simple DOCX and returns mammoth as extractionMethod', async () => {
      mockedMammoth.extractRawText.mockResolvedValue({
        value: 'Jane Doe\nSoftware Engineer',
        messages: [],
      });

      const result = await extractor.extract(simpleDocxBuffer, DOCX_MIME);

      expect(result.extractionMethod).toBe('mammoth');
      expect(result.rawText).toBe('Jane Doe\nSoftware Engineer');
      expect(result.pageCount).toBeUndefined();
    });

    it('preserves section structure — text is returned exactly as mammoth provides it', async () => {
      // Section structure is preserved when the rawText equals the value returned by mammoth
      // without any reordering or transformation.
      const sectionedText =
        'Summary\nExperienced engineer with 5 years.\n\nWork Experience\nAcme Corp — Senior Engineer\n2020–Present\n\nEducation\nState University\nB.Sc. Computer Science, 2019\n\nSkills\nTypeScript, Node.js, PostgreSQL';
      mockedMammoth.extractRawText.mockResolvedValue({ value: sectionedText, messages: [] });

      const result = await extractor.extract(sectionHeavyDocxBuffer, DOCX_MIME);

      expect(result.rawText).toBe(sectionedText);
    });

    it('extracts text from a section-heavy DOCX preserving all sections', async () => {
      const sectionedText = [
        'Personal Information',
        'Name: Alice Johnson',
        'Email: alice@example.com',
        '',
        'Professional Summary',
        'Full-stack developer with 8 years of experience.',
        '',
        'Work Experience',
        'TechCorp — Lead Developer — 2018–Present',
        'StartupXYZ — Developer — 2015–2018',
        '',
        'Education',
        'MIT — M.Sc. Computer Science — 2015',
        '',
        'Skills',
        'React, TypeScript, Python, AWS',
      ].join('\n');

      mockedMammoth.extractRawText.mockResolvedValue({ value: sectionedText, messages: [] });

      const result = await extractor.extract(sectionHeavyDocxBuffer, DOCX_MIME);

      // All sections must be present and in order
      const text = result.rawText;
      expect(text.indexOf('Personal Information')).toBeLessThan(text.indexOf('Work Experience'));
      expect(text.indexOf('Work Experience')).toBeLessThan(text.indexOf('Education'));
      expect(text.indexOf('Education')).toBeLessThan(text.indexOf('Skills'));
    });

    it('passes the file buffer to mammoth.extractRawText', async () => {
      mockedMammoth.extractRawText.mockResolvedValue({ value: 'some text', messages: [] });

      await extractor.extract(simpleDocxBuffer, DOCX_MIME);

      expect(mockedMammoth.extractRawText).toHaveBeenCalledWith({ buffer: simpleDocxBuffer });
    });

    it('throws a wrapped error when mammoth fails on a corrupted buffer', async () => {
      mockedMammoth.extractRawText.mockRejectedValue(new Error('Invalid DOCX structure'));

      await expect(extractor.extract(corruptedBuffer, DOCX_MIME)).rejects.toThrow(
        'DOCX extraction failed: Invalid DOCX structure',
      );
    });

    it('wraps non-Error throws from mammoth into a descriptive error', async () => {
      mockedMammoth.extractRawText.mockRejectedValue('string error from mammoth');

      await expect(extractor.extract(corruptedBuffer, DOCX_MIME)).rejects.toThrow(
        'DOCX extraction failed:',
      );
    });
  });

  // -------------------------------------------------------------------------
  // Error handling — empty and corrupted buffers
  // -------------------------------------------------------------------------

  describe('error handling', () => {
    it('throws immediately for an empty buffer (PDF)', async () => {
      await expect(extractor.extract(emptyBuffer, PDF_MIME)).rejects.toThrow(
        'Empty file buffer provided',
      );
      // pdf-parse should never be called
      expect(MockedPDFParse).not.toHaveBeenCalled();
    });

    it('throws immediately for an empty buffer (DOCX)', async () => {
      await expect(extractor.extract(emptyBuffer, DOCX_MIME)).rejects.toThrow(
        'Empty file buffer provided',
      );
      // mammoth should never be called
      expect(mockedMammoth.extractRawText).not.toHaveBeenCalled();
    });

    it('throws for an unsupported MIME type', async () => {
      await expect(
        extractor.extract(simplePdfBuffer, 'image/png' as Parameters<TextExtractor['extract']>[1]),
      ).rejects.toThrow('Unsupported MIME type: image/png');
    });

    it('propagates PDF parse errors with a descriptive prefix', async () => {
      const getText = vi.fn().mockRejectedValue(new Error('Unexpected end of file'));
      MockedPDFParse.mockImplementation(() => ({ getText }));

      const error = await extractor.extract(corruptedBuffer, PDF_MIME).catch((e: Error) => e);

      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toMatch(/^PDF extraction failed:/);
    });

    it('propagates DOCX parse errors with a descriptive prefix', async () => {
      mockedMammoth.extractRawText.mockRejectedValue(new Error('Corrupt zip file'));

      const error = await extractor.extract(corruptedBuffer, DOCX_MIME).catch((e: Error) => e);

      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toMatch(/^DOCX extraction failed:/);
    });
  });
});
