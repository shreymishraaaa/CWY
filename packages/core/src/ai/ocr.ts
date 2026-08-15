/**
 * Transcription of scanned handwritten answers.
 *
 * ⚠️ **This is the one place in the AI port that is not behavior-preserving.**
 *
 * The old pipeline sent the image to Google Cloud Vision's
 * `document_text_detection` and computed the arithmetic mean of every word's
 * confidence across pages → blocks → paragraphs → words. Grading then refused
 * anything below 0.7 and sent it to manual review.
 *
 * Gemini exposes no equivalent per-word confidence. Instead the model
 * self-reports a `legibility` score on the same 0–1 scale and the same 0.7 floor
 * is applied. A self-reported score and a mean OCR confidence are different
 * measurements, so the set of scans routed to manual review WILL differ from the
 * old system's. That trade bought the removal of an entire cloud dependency and
 * its service-account credentials; it is worth re-checking against real scans.
 */

import { logger } from '@cwy/config';
import { generateJson, type GeminiImage } from './providers/gemini';
import { SCAN_TRANSCRIPTION_PROMPT } from './prompts';
import { scanTranscriptionJsonSchema, scanTranscriptionSchema } from './schemas';

export interface TranscriptionResult {
  text: string;
  /** 0–1. Compare against OCR_CONFIDENCE_FLOOR before grading. */
  confidence: number;
}

/** Content types accepted for scan and doubt uploads. */
const SUPPORTED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
]);

export function mimeForKey(s3Key: string): string | null {
  const ext = s3Key.toLowerCase().split('.').pop();
  switch (ext) {
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'webp':
      return 'image/webp';
    case 'heic':
      return 'image/heic';
    default:
      return null;
  }
}

export function isSupportedImageType(mimeType: string): boolean {
  return SUPPORTED_MIME_TYPES.has(mimeType);
}

/** Transcribe a scanned answer image into text plus a legibility score. */
export async function transcribeScan(image: GeminiImage): Promise<TranscriptionResult> {
  const result = await generateJson({
    system: SCAN_TRANSCRIPTION_PROMPT,
    user: 'Transcribe the handwritten answer in this image.',
    schema: scanTranscriptionSchema,
    responseJsonSchema: scanTranscriptionJsonSchema,
    temperature: 0,
    images: [image],
    surface: 'ocr',
  });

  const text = result.text.trim();
  // An empty transcription is illegible by definition, whatever the model says
  // about its own confidence.
  const confidence = text ? result.legibility : 0;

  logger.info('Scan transcribed', { chars: text.length, confidence });
  return { text, confidence };
}
