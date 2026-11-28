import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import { env } from '../config/env.js';

/**
 * Problems are returned as codes, so the interface shows them in the reader's language.
 * The model chooses from the first five; the ai_* codes are set by the server when the check itself fails.
 */
export const MODEL_ISSUES = ['not_waybill', 'no_stamp', 'no_signature', 'address_mismatch', 'unreadable'] as const;
export type IssueCode = (typeof MODEL_ISSUES)[number] | 'ai_unavailable' | 'ai_failed' | 'ai_interrupted';

// Ukrainian wording for the text stored next to the codes (notifications, older clients)
const ISSUE_LABELS_UK: Record<IssueCode, string> = {
  not_waybill: 'Документ не є товарно-транспортною накладною',
  no_stamp: 'Відсутня печатка вантажоодержувача',
  no_signature: 'Відсутній підпис вантажоодержувача',
  address_mismatch: 'Адреса розвантаження не відповідає замовленню',
  unreadable: 'Документ погано читається',
  ai_unavailable: 'Автоматична перевірка недоступна',
  ai_failed: 'Не вдалося виконати автоматичну перевірку',
  ai_interrupted: 'Автоматичну перевірку перервано',
};

/** Ukrainian text of issue codes; unknown values (older free-text issues) are kept as they are. */
export const issuesText = (codes: readonly string[] | undefined) =>
  (codes ?? []).map((c) => ISSUE_LABELS_UK[c as IssueCode] ?? c).join('; ');

export const waybillCheckSchema = z.object({
  isWaybill: z.boolean().describe('The photo shows a consignment note (ТТН), not another document or a random picture'),
  hasStamp: z.boolean().describe('A stamp or seal impression of the consignee is visible'),
  hasSignature: z.boolean().describe('A handwritten signature is present in the consignee ("Прийняв") section'),
  recognizedAddress: z.string().nullable().describe('Unloading address as read from the document, or null'),
  addressMatches: z.boolean().describe('The unloading address on the document is the expected one'),
  confidence: z.number().min(0).max(1).describe('Overall confidence that this is a valid signed proof of delivery for the order'),
  issues: z.array(z.enum(MODEL_ISSUES)).describe('Codes of the problems found, empty if none'),
});

export type WaybillCheck = z.infer<typeof waybillCheckSchema>;

export interface ExpectedWaybill {
  orderNumber: string;
  clientName: string;
  city: string;
  address: string;
}

/** Any multimodal model that can check a waybill photo; chosen by environment variables. */
export interface VisionProvider {
  readonly name: string;
  /** Returns the check and the name of the model that answered */
  checkWaybill(image: Buffer, mimeType: string, expected: ExpectedWaybill): Promise<WaybillCheck & { model: string }>;
}

const prompt = (e: ExpectedWaybill) => `You verify proof-of-delivery photos for a Ukrainian logistics company.
The photo should show a signed Ukrainian consignment note ("товарно-транспортна накладна", ТТН, form 1-ТН).
Expected document: number ${e.orderNumber}; consignee ${e.clientName}; unloading point ${e.city}, ${e.address}.
Check the photo and fill every field of the JSON schema:
- isWaybill: true only for a consignment note, false for any other document or picture;
- hasStamp: an ink stamp or seal of the consignee is visible (an empty "М. П." label does not count);
- hasSignature: there is a handwritten signature in the consignee's receiving section;
- recognizedAddress: the unloading address exactly as written on the document, or null if unreadable;
- addressMatches: the unloading address refers to the same place as expected (ignore abbreviations such as "вул."/"вулиця", letter case and punctuation);
- confidence: from 0 to 1, how sure you are that this is a valid signed proof of delivery for this order;
- issues: codes of every problem found, empty array if everything is fine:
  not_waybill (not a consignment note), no_stamp (no consignee stamp), no_signature (no consignee signature),
  address_mismatch (the unloading address differs from the expected one), unreadable (the photo is too blurry or cut off to check).`;

// The check runs in the background after the upload, so the model gets enough time even under high load;
// whatever isn't answered within the total budget goes to a manager
const AI_TOTAL_TIMEOUT_MS = 150_000;
const AI_ATTEMPT_TIMEOUT_MS = 60_000;

/** Overload (503), rate limit (429) and timeouts are worth another attempt; bad requests are not. */
function isTransient(error: unknown) {
  const status = (error as { status?: number })?.status;
  const name = (error as { name?: string })?.name;
  return status === 429 || (typeof status === 'number' && status >= 500) || name === 'TimeoutError' || name === 'AbortError';
}

class GeminiVisionProvider implements VisionProvider {
  readonly name = `gemini:${env.GEMINI_MODEL}`;
  private readonly ai = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY! });
  /** Main model, then the fallback one if the main model stays overloaded */
  private readonly models = [...new Set([env.GEMINI_MODEL, env.GEMINI_FALLBACK_MODEL])];

  private async ask(model: string, image: Buffer, mimeType: string, expected: ExpectedWaybill, deadline: number) {
    const response = await this.ai.models.generateContent({
      model,
      contents: [{ role: 'user', parts: [{ inlineData: { mimeType, data: image.toString('base64') } }, { text: prompt(expected) }] }],
      config: {
        abortSignal: AbortSignal.timeout(Math.max(1000, Math.min(AI_ATTEMPT_TIMEOUT_MS, deadline - Date.now()))),
        temperature: 0,
        responseMimeType: 'application/json',
        responseJsonSchema: z.toJSONSchema(waybillCheckSchema),
      },
    });
    // The model is asked for structured output, but its answer is still validated before use
    return waybillCheckSchema.parse(JSON.parse(response.text ?? ''));
  }

  async checkWaybill(image: Buffer, mimeType: string, expected: ExpectedWaybill) {
    const deadline = Date.now() + AI_TOTAL_TIMEOUT_MS;
    let lastError: unknown;
    for (const model of this.models) {
      for (let attempt = 0; attempt < 2 && Date.now() < deadline; attempt++) {
        try {
          return { ...(await this.ask(model, image, mimeType, expected, deadline)), model };
        } catch (error) {
          lastError = error;
          if (!isTransient(error)) throw error;
          await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
        }
      }
    }
    throw lastError;
  }
}

export const visionProvider: VisionProvider | null = env.GEMINI_API_KEY ? new GeminiVisionProvider() : null;

export const AUTO_APPROVE_CONFIDENCE = 0.8;

export function isAutoApproved(check: WaybillCheck) {
  return check.isWaybill && check.hasStamp && check.hasSignature && check.addressMatches && check.confidence >= AUTO_APPROVE_CONFIDENCE;
}
