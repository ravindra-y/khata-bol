// ai.ts — Optional Gemini fallback for low-confidence utterances
import type { SaleResult } from './parser';

export const GEMINI_MODEL = 'gemini-2.5-flash';
export const AI_KEY_STORAGE_KEY = 'khata_ai_key';

export type AiFallbackResult =
  | { result: SaleResult; error?: undefined }
  | { result?: undefined; error: string };

export function getStoredAiKey(): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const val = localStorage.getItem(AI_KEY_STORAGE_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

function validateSaleJson(raw: unknown): SaleResult | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (obj.kind !== 'sale') return null;

  const customer =
    obj.customer === null || obj.customer === undefined
      ? null
      : typeof obj.customer === 'string' && obj.customer.trim()
        ? obj.customer.trim()
        : null;

  const total = typeof obj.total === 'number' && Number.isFinite(obj.total) ? Math.max(0, obj.total) : null;
  const paid = typeof obj.paid === 'number' && Number.isFinite(obj.paid) ? Math.max(0, obj.paid) : null;
  if (total === null || paid === null) return null;

  const credit =
    typeof obj.credit === 'number' && Number.isFinite(obj.credit)
      ? Math.max(0, obj.credit)
      : Math.max(0, total - paid);

  const note = typeof obj.note === 'string' && obj.note.trim() ? obj.note.trim() : null;
  const confidenceRaw =
    typeof obj.confidence === 'number' && Number.isFinite(obj.confidence)
      ? obj.confidence
      : 0.75;
  const confidence = Math.min(1, Math.max(0, confidenceRaw));

  return {
    kind: 'sale',
    customer,
    total,
    paid,
    credit,
    note,
    confidence,
  };
}

export async function fallbackParseWithGemini(
  text: string,
  parserConfidence: number,
  knownCustomers: string[] = [],
): Promise<AiFallbackResult> {
  const apiKey = getStoredAiKey();
  if (!apiKey) {
    return { error: 'key not set' };
  }

  if (parserConfidence >= 0.5) {
    return { error: 'key not set' };
  }

  const prompt = [
    'Parse this Indian kirana shopkeeper utterance into strict JSON matching:',
    '{"kind":"sale","customer":string|null,"total":number,"paid":number,"credit":number,"note":string|null,"confidence":number}',
    `Known customers: ${knownCustomers.join(', ') || 'none'}`,
    `Utterance: ${JSON.stringify(text)}`,
    'Return ONLY raw JSON with no markdown fences.',
  ].join('\n');

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.1,
        },
      }),
    });

    if (!response.ok) {
      return { error: `Gemini API error (${response.status})` };
    }

    const data = (await response.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
      }>;
    };

    const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText) {
      return { error: 'Empty AI response' };
    }

    const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    const parsedJson: unknown = JSON.parse(cleaned);
    const validated = validateSaleJson(parsedJson);
    if (!validated) {
      return { error: 'Invalid AI JSON shape' };
    }

    return { result: validated };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'AI request failed' };
  }
}
