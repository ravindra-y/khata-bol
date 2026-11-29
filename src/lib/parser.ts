// parser.ts — Khata Bol NLU layer
// Handles Devanagari + Roman Hinglish + English utterances.

// ─── Types ───────────────────────────────────────────────────────────────────

export type ParseResult =
  | SaleResult
  | PaymentResult
  | QueryResult
  | ConfirmResult
  | CancelResult
  | CorrectionResult
  | UnknownResult;

export interface SaleResult {
  kind: 'sale';
  customer: string | null;
  total: number;
  paid: number;
  credit: number;
  note: string | null;
  confidence: number;
}

export interface PaymentResult {
  kind: 'payment';
  customer: string | null;
  amount: number;
  confidence: number;
}

export interface QueryResult {
  kind: 'query';
  query: 'today' | 'oldest' | 'balance' | 'remind';
  customer?: string;
}

export interface ConfirmResult { kind: 'confirm' }
export interface CancelResult  { kind: 'cancel' }

export interface CorrectionResult {
  kind: 'correction';
  field: 'total' | 'paid' | 'customer';
  value: string | number;
}

export interface UnknownResult { kind: 'unknown' }

// ─── Match-customer helper ─────────────────────────────────────────────────

export interface MatchResult {
  match: string | null;
  score: number;           // 0..1 — 1 means exact
  candidates: string[];    // 2 closest alternatives
}

export function matchCustomer(raw: string, known: string[]): MatchResult {
  if (!known.length) return { match: null, score: 0, candidates: [] };
  const q = normalizeName(raw);
  const scored = known.map(k => ({ k, d: lev(q, normalizeName(k)) }));
  scored.sort((a, b) => a.d - b.d);
  const best = scored[0];
  const maxLen = Math.max(q.length, normalizeName(best.k).length, 1);
  const score = Math.max(0, 1 - best.d / maxLen);
  const candidates = scored.slice(1, 3).map(x => x.k);
  // threshold: accept if score >= 0.5 or distance <= 2
  const match = (score >= 0.5 || best.d <= 2) ? best.k : null;
  return { match, score, candidates };
}

// ─── Main entry ───────────────────────────────────────────────────────────

export function parseUtterance(
  text: string,
  knownCustomers: string[] = [],
): ParseResult {
  const norm = normalize(text);

  // 1. Confirm
  if (isConfirm(norm)) return { kind: 'confirm' };

  // 2. Cancel
  if (isCancel(norm)) return { kind: 'cancel' };

  // 3. Correction
  const corr = tryCorrection(norm, text);
  if (corr) return corr;

  // 4. Query
  const q = tryQuery(norm, knownCustomers);
  if (q) return q;

  // 5. Payment
  const pay = tryPayment(norm, knownCustomers);
  if (pay) return pay;

  // 6. Sale
  const sale = trySale(norm, knownCustomers);
  if (sale) return sale;

  return { kind: 'unknown' };
}

// ═══════════════════════════════════════════════════════════════════════════
// NORMALISATION
// ═══════════════════════════════════════════════════════════════════════════

/** Convert Devanagari digits 0-9 to ASCII */
function devanagariToAscii(s: string): string {
  return s.replace(/[०-९]/g, d => String(d.codePointAt(0)! - 0x0966));
}

/**
 * Full normalize: lowercase, dev-digits→ascii, strip punctuation except
 * hyphens between words, collapse spaces.
 */
function normalize(s: string): string {
  let r = s.trim();
  r = devanagariToAscii(r);
  r = r.toLowerCase();
  // strip punctuation except hyphen/apostrophe inside words
  r = r.replace(/[.,!?;:"""''`।॥]/g, ' ');
  r = r.replace(/\s+/g, ' ').trim();
  return r;
}

function normalizeName(s: string): string {
  return normalize(s)
    .replace(/\b(ji|bhai|bhaiya|aunty|uncle|sahab|जी|भाई|भैया|आंटी|अंकल|साहब)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// ═══════════════════════════════════════════════════════════════════════════
// NUMBER PARSER
// ═══════════════════════════════════════════════════════════════════════════

type TokenVal = { word: string; val: number; isMultiplier: boolean };

/** Map of Hindi/English number words to values */
const NUM_WORDS: Record<string, number> = {
  // English
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60,
  seventy: 70, eighty: 80, ninety: 90,
  hundred: 100, thousand: 1000,

  // Hindi 0-19
  shunya: 0, ek: 1, do: 2, teen: 3, char: 4, chaar: 4,
  paanch: 5, panch: 5, chhe: 6, chah: 6, chha: 6, saat: 7, sat: 7,
  aath: 8, nau: 9, das: 10,
  gyarah: 11, barah: 12, terah: 13, chaudah: 14, pandrah: 15,
  solah: 16, satrah: 17, aathrah: 18, unnis: 19,

  // Hindi 20-99
  bees: 20, ikees: 21, bais: 22, teis: 23, chaubis: 24,
  pachees: 25, pachhees: 25, chabbees: 26, sattaees: 27, atthais: 28, unanties: 29,
  tees: 30, ikatees: 31, battees: 32, taintees: 33, chauntees: 34,
  paintees: 35, chattees: 36, sainties: 37, artees: 38, unties: 39,
  chalis: 40, ikatalis: 41, bayalis: 42, taintalis: 43, chavalis: 44,
  paintalis: 45, chiyalis: 46, saintalis: 47, artalis: 48, unchaas: 49,
  pachaas: 50, pachas: 50, ikyavan: 51, bavan: 52, trepan: 53, chauvan: 54,
  pachpan: 55, chappan: 56, sattavan: 57, atthavan: 58, unsath: 59,
  saath: 60, iksath: 61, basath: 62, tirsath: 63, chausath: 64,
  painsath: 65, chiyasath: 66, sarsath: 67, arsath: 68, unhattar: 69,
  sattar: 70, ikhattar: 71, bahattar: 72, tihattar: 73, chauhattar: 74,
  pachhattar: 75, chiyahattar: 76, sathattar: 77, atthattar: 78, unassi: 79,
  assi: 80, ikyasi: 81, bayasi: 82, tirasi: 83, chaurasi: 84,
  pachasi: 85, chiyasi: 86, sattasi: 87, atthasi: 88, navasi: 89,
  nabbe: 90, ikyanabbe: 91, banabbe: 92, tiranabbe: 93, chauranbbe: 94,
  pachanabbe: 95, chiyanabbe: 96, sattanabbe: 97, attanabbe: 98, ninyanabbe: 99,
  sau: 100, सौ: 100,
  hazaar: 1000, hazar: 1000, हजार: 1000,

  // Devanagari words for 1-19
  एक: 1, दो: 2, तीन: 3, चार: 4, पाँच: 5, पांच: 5,
  छह: 6, छः: 6, सात: 7, आठ: 8, नौ: 9, दस: 10,
  ग्यारह: 11, बारह: 12, तेरह: 13, चौदह: 14, पंद्रह: 15,
  सोलह: 16, सत्रह: 17, अठारह: 18, उन्नीस: 19,

  // Devanagari 20-99
  बीस: 20, इक्कीस: 21, बाईस: 22, तेईस: 23, चौबीस: 24,
  पच्चीस: 25, छब्बीस: 26, सत्ताईस: 27, अट्ठाईस: 28, उनतीस: 29,
  तीस: 30, इकतीस: 31, बत्तीस: 32, तेंतीस: 33, चौंतीस: 34,
  पैंतीस: 35, छत्तीस: 36, सैंतीस: 37, अड़तीस: 38, उनतालीस: 39,
  चालीस: 40, इकतालीस: 41, बयालीस: 42, तैंतालीस: 43, चवालीस: 44,
  पैंतालीस: 45, छियालीस: 46, सैंतालीस: 47, अड़तालीस: 48, उनचास: 49,
  पचास: 50, इक्यावन: 51, बावन: 52, तिरपन: 53, चौवन: 54,
  पचपन: 55, छप्पन: 56, सत्तावन: 57, अट्ठावन: 58, उनसठ: 59,
  साठ: 60, इकसठ: 61, बासठ: 62, तिरसठ: 63, चौसठ: 64,
  पैंसठ: 65, छियासठ: 66, सरसठ: 67, अड़सठ: 68, उनहत्तर: 69,
  सत्तर: 70, इकहत्तर: 71, बहत्तर: 72, तिहत्तर: 73, चौहत्तर: 74,
  पचहत्तर: 75, छिहत्तर: 76, सतहत्तर: 77, अठहत्तर: 78, उन्यासी: 79,
  अस्सी: 80, इक्यासी: 81, बयासी: 82, तिरासी: 83, चौरासी: 84,
  पचासी: 85, छियासी: 86, सत्तासी: 87, अट्ठासी: 88, नवासी: 89,
  नब्बे: 90, इक्यानबे: 91, बानबे: 92, तिरानबे: 93, चौरानबे: 94,
  पचानबे: 95, छियानबे: 96, सत्तानबे: 97, अट्ठानबे: 98, निन्यानबे: 99,

  // Special fractions
  dhai: 2.5, adhai: 2.5, ढाई: 2.5,
  derh: 1.5, डेढ़: 1.5, डेढ: 1.5,
  sawa: 1.25, सवा: 1.25,
  paune: 0.75, // 3/4

  // 'half' multiplier
  aadha: 0.5, आधा: 0.5,
};

const MULTIPLIERS = new Set(['sau', 'सौ', 'hazaar', 'hazar', 'हजार', 'hundred', 'thousand']);

/** Try to parse a numeric value from a whitespace-separated token sequence.
 *  Returns the parsed value and how many tokens were consumed, or null.
 */
export function parseNumber(tokens: string[]): number | null {
  // Try numeric literal first (whole list joined could be a plain number)
  const joined = tokens.join('');
  if (/^\d+(\.\d+)?$/.test(joined)) return parseFloat(joined);

  // Build token→value list
  const tvs: TokenVal[] = [];
  for (const w of tokens) {
    // skip connectors
    if (['ka', 'ke', 'ki', 'का', 'के', 'की', 'and', 'aur', 'और'].includes(w)) continue;
    if (/^\d+(\.\d+)?$/.test(w)) {
      tvs.push({ word: w, val: parseFloat(w), isMultiplier: false });
    } else if (w in NUM_WORDS) {
      const v = NUM_WORDS[w];
      tvs.push({ word: w, val: v, isMultiplier: MULTIPLIERS.has(w) });
    } else {
      return null; // unknown token
    }
  }
  if (!tvs.length) return null;
  return evaluateTokens(tvs);
}

function evaluateTokens(tvs: TokenVal[]): number {
  // Handle Indian-English "X Y" shorthand: "two fifty" = 250, "three twenty" = 320
  // Pattern: two non-multiplier tokens where first is 1-9 and second is a tens (10-99)
  if (
    tvs.length === 2 &&
    !tvs[0].isMultiplier && !tvs[1].isMultiplier &&
    tvs[0].val >= 1 && tvs[0].val <= 9 &&
    tvs[1].val >= 10 && tvs[1].val < 100
  ) {
    return tvs[0].val * 100 + tvs[1].val;
  }

  let result = 0;
  let current = 0;

  for (let i = 0; i < tvs.length; i++) {
    const { val, isMultiplier } = tvs[i];
    if (isMultiplier) {
      if (current === 0) current = 1;
      if (val === 100) {
        current = current * 100;
      } else if (val === 1000) {
        current = current * 1000;
        result += current;
        current = 0;
      }
    } else {
      current += val;
    }
  }
  result += current;
  return result;
}

/** Extract ALL (number, startIndex, endIndex) occurrences from a token array */
function extractNumbers(tokens: string[]): Array<{ val: number; start: number; end: number }> {
  const results: Array<{ val: number; start: number; end: number }> = [];
  const SKIP = new Set(['ka', 'ke', 'ki', 'का', 'के', 'की', 'and', 'aur', 'और']);

  let i = 0;
  while (i < tokens.length) {
    // Try extending window from i
    let best: { val: number; end: number } | null = null;
    for (let j = i + 1; j <= tokens.length; j++) {
      const slice = tokens.slice(i, j).filter(t => !SKIP.has(t));
      if (!slice.length) continue;
      // check all tokens are numeric-ish
      const allNumeric = slice.every(t => /^\d+(\.\d+)?$/.test(t) || (t in NUM_WORDS));
      if (!allNumeric) break;
      const v = parseNumber(tokens.slice(i, j));
      if (v !== null && isFinite(v)) best = { val: v, end: j };
    }
    if (best) {
      results.push({ val: best.val, start: i, end: best.end });
      i = best.end;
    } else {
      i++;
    }
  }
  return results;
}

// ═══════════════════════════════════════════════════════════════════════════
// HONORIFIC STRIPPING
// ═══════════════════════════════════════════════════════════════════════════

const HONORIFICS = /\b(ji|bhai|bhaiya|aunty|uncle|sahab|जी|भाई|भैया|आंटी|अंकल|साहब)\b/g;

function stripHonorifics(s: string): string {
  return s.replace(HONORIFICS, '').replace(/\s+/g, ' ').trim();
}

// ═══════════════════════════════════════════════════════════════════════════
// CONFIRM / CANCEL
// ═══════════════════════════════════════════════════════════════════════════

const CONFIRM_RE = /^(haan|ha|han|sahi|theek hai|theek|yes|ok|okay|bilkul|हाँ|हां|सही|ठीक है|ठीक|बिल्कुल)$/;
const CANCEL_RE  = /^(nahi|nah|na|ruko|galat hai|galat|cancel|no|नहीं|नही|रुको|गलत है|गलत)$/;

function isConfirm(norm: string): boolean { return CONFIRM_RE.test(norm.trim()); }
function isCancel(norm: string): boolean  { return CANCEL_RE.test(norm.trim()); }

// ═══════════════════════════════════════════════════════════════════════════
// CORRECTION
// ═══════════════════════════════════════════════════════════════════════════

function tryCorrection(norm: string, _raw: string): CorrectionResult | null {
  // "nahi X tha" or "X nahi X tha" patterns
  // Detect correction trigger words
  const hasCorrTrigger = /\b(nahi|nah|galat|correction|नहीं|गलत)\b/.test(norm);
  if (!hasCorrTrigger) return null;

  const tokens = norm.split(' ');
  const nums = extractNumbers(tokens);
  if (!nums.length) return null;

  const amount = nums[0].val;

  // If contains diya/jama → field = paid
  const hasPaid = /\b(diya|diye|jama|दिया|दिए|जमा)\b/.test(norm);
  if (hasPaid) return { kind: 'correction', field: 'paid', value: amount };

  // If contains naam/customer words → field = customer (future)
  return { kind: 'correction', field: 'total', value: amount };
}

// ═══════════════════════════════════════════════════════════════════════════
// QUERY
// ═══════════════════════════════════════════════════════════════════════════

function tryQuery(norm: string, known: string[]): QueryResult | null {
  // today's summary
  const hasTodayTrigger = /\b(aaj|today)\b/.test(norm) || norm.includes('आज');
  const hasHisaab = /\b(hisaab|report|summary|kitna)\b/.test(norm) || norm.includes('हिसाब') || norm.includes('रिपोर्ट');
  if (hasTodayTrigger && hasHisaab) {
    return { kind: 'query', query: 'today' };
  }

  // oldest due
  if (
    /\b(sabse purana|purana udhaar|oldest|sabse|purana)\b/.test(norm) ||
    norm.includes('सबसे पुराना') || norm.includes('पुराना उधार')
  ) {
    return { kind: 'query', query: 'oldest' };
  }

  // remind
  if (/\b(yaad dilao|remind)\b/.test(norm) || norm.includes('याद दिलाओ')) {
    const customer = extractQueryCustomer(norm, known);
    return { kind: 'query', query: 'remind', ...(customer ? { customer } : {}) };
  }

  // balance query: "X ka kitna baaki" or "X ka balance"
  if (
    /\b(kitna baaki|baaki kitna|balance|kitna hai)\b/.test(norm) ||
    norm.includes('कितना बाकी') || norm.includes('बाकी कितना')
  ) {
    const customer = extractQueryCustomer(norm, known);
    return { kind: 'query', query: 'balance', ...(customer ? { customer } : {}) };
  }

  return null;
}

function extractQueryCustomer(norm: string, known: string[]): string | undefined {
  if (!known.length) return undefined;
  // Strip query keywords to isolate name
  let cleaned = norm
    .replace(/\b(kitna baaki|baaki kitna|balance|kitna hai|yaad dilao|remind|ka|ke|ki|ko|का|के|की|को|कितना बाकी|बाकी कितना|याद दिलाओ)\b/g, ' ')
    .replace(/\s+/g, ' ').trim();
  cleaned = stripHonorifics(cleaned);
  if (!cleaned) return undefined;
  const mr = matchCustomer(cleaned, known);
  return mr.match ?? undefined;
}

// ═══════════════════════════════════════════════════════════════════════════
// PAYMENT
// ═══════════════════════════════════════════════════════════════════════════

/** Payment markers — jama/chukaya are strong; diya alone is weak */
const PAY_MARKERS_STRONG = /(?:^|\s)(jama|chukaya|payment|paid)(?:\s|$)/;
const PAY_MARKERS_WEAK   = /\b(diya|diye|ne diya)\b/;
/** Devanagari strong payment tokens */
const PAY_STRONG_DEV = ['जमा', 'चुकाया'];
const PAY_WEAK_DEV   = ['दिया', 'दिए'];
/** Sale marker tokens */
const SALE_TOKENS_ROM = /\b(saman|liya|udhaar|liye|le liya|cheeni|daal|atta|chai)\b/;
const SALE_TOKENS_DEV = ['सामान', 'लिया', 'उधार', 'लिए'];

function hasPayStrong(norm: string): boolean {
  return PAY_MARKERS_STRONG.test(norm) || PAY_STRONG_DEV.some(w => norm.includes(w));
}
function hasPayWeak(norm: string): boolean {
  return PAY_MARKERS_WEAK.test(norm) || PAY_WEAK_DEV.some(w => norm.includes(w));
}
function hasSaleToken(norm: string): boolean {
  return SALE_TOKENS_ROM.test(norm) || SALE_TOKENS_DEV.some(w => norm.includes(w));
}

function tryPayment(norm: string, known: string[]): PaymentResult | null {
  const strong = hasPayStrong(norm);
  const weak   = hasPayWeak(norm);
  if (!strong && !weak) return null;

  // If sale markers present, prefer sale unless strong payment marker
  if (hasSaleToken(norm) && !strong) return null;
  // "baaki udhaar" combo → sale
  if (/\b(udhaar|baaki)\b/.test(norm) && !strong) return null;
  if ((norm.includes('उधार') || norm.includes('बाकी')) && !strong) return null;

  const tokens = norm.split(' ');
  const nums = extractNumbers(tokens);
  if (!nums.length) return null;

  const amount = nums[0].val;
  const customer = extractSaleCustomer(norm, known, nums[0]);

  let confidence = 0.9;
  if (!customer) confidence -= 0.1;

  return { kind: 'payment', customer, amount, confidence };
}

// ═══════════════════════════════════════════════════════════════════════════
// SALE
// ═══════════════════════════════════════════════════════════════════════════

function trySale(norm: string, known: string[]): SaleResult | null {
  const tokens = norm.split(' ');
  const nums = extractNumbers(tokens);

  // Heuristic: sale if has 'ka' near a number, or 'udhaar', or saman/item words
  const hasSaleSignal =
    /\b(ka|का)\b/.test(norm) || norm.includes('का') ||
    /\b(udhaar)\b/.test(norm) || norm.includes('उधार') ||
    /\b(saman|liya|liye|cheeni|daal|atta|chai|sabzi|tel)\b/.test(norm) ||
    ['सामान', 'लिया', 'लिए', 'चाय', 'दाल', 'आटा', 'चीनी', 'सब्जी', 'तेल'].some(w => norm.includes(w));

  if (!hasSaleSignal && !nums.length) return null;
  if (!nums.length) return null;

  // Determine total, paid, credit
  let total = 0;
  let paid = 0;
  let credit = 0;

  // Look for "X abhi diya" or "X jama" pattern
  // Also "baaki udhaar" implies credit = total - paid
  const hasCredit =
    /\b(udhaar|baaki)\b/.test(norm) ||
    norm.includes('उधार') || norm.includes('बाकी');
  const hasPaidMarker =
    /\b(abhi diya|diya|diye|abhi|jama)\b/.test(norm) ||
    norm.includes('दिया') || norm.includes('दिए') || norm.includes('जमा') || norm.includes('अभी');

  if (nums.length === 1) {
    total = nums[0].val;
    // "X ka udhaar" → full credit
    if (hasCredit && !hasPaidMarker) {
      paid = 0;
      credit = total;
    } else {
      // "X ka saman, cash sale"
      paid = total;
      credit = 0;
    }
  } else if (nums.length >= 2) {
    // Try to figure which number is total and which is paid
    // "total X, paid Y, baaki udhaar"
    total = nums[0].val;
    paid = nums[1].val;
    credit = Math.max(0, total - paid);
  }

  const customer = extractSaleCustomer(norm, known, nums[0]);

  let confidence = 0.85;
  if (!customer && hasCredit) confidence -= 0.15;
  if (paid > total && total !== 0) confidence -= 0.2;
  if (!nums.length) confidence = 0.3;

  return {
    kind: 'sale',
    customer,
    total,
    paid,
    credit,
    note: extractNote(norm),
    confidence: Math.max(0, Math.min(1, confidence)),
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// HELPERS
// ═══════════════════════════════════════════════════════════════════════════

/** Extract customer name from norm text, excluding number spans and grammar words */
function extractSaleCustomer(
  norm: string,
  known: string[],
  _firstNum: { start: number; end: number } | null,
): string | null {
  if (!known.length) return null;

  // Remove grammar / sale keywords
  const STRIP_WORDS = [
    'ne', 'ने', 'ka', 'के', 'ke', 'ki', 'की', 'का', 'ko', 'को',
    'se', 'से', 'aaj', 'आज',
    'saman', 'liya', 'liye', 'le', 'udhaar', 'baaki', 'abhi', 'diya', 'diye',
    'jama', 'kiye', 'hai', 'tha', 'the', 'hain',
    'सामान', 'लिया', 'लिए', 'उधaar', 'उधार', 'बाकी', 'अभी', 'दिया', 'दिए',
    'जमा', 'किए', 'है', 'था', 'थे', 'हैं',
    'and', 'aur', 'और',
  ];

  // Remove all numbers from text
  let cleaned = norm;
  // Remove digit sequences and number words used in number context
  cleaned = cleaned.replace(/\b\d+(\.\d+)?\b/g, ' ');
  // Remove known number words (simple pass)
  for (const w of Object.keys(NUM_WORDS)) {
    cleaned = cleaned.replace(new RegExp(`\\b${escapeRe(w)}\\b`, 'g'), ' ');
  }

  // Remove strip words
  for (const w of STRIP_WORDS) {
    cleaned = cleaned.replace(new RegExp(`\\b${escapeRe(w)}\\b`, 'g'), ' ');
  }

  cleaned = stripHonorifics(cleaned);
  cleaned = cleaned.replace(/\s+/g, ' ').trim();

  if (!cleaned) return null;

  // Try to match against known
  const mr = matchCustomer(cleaned, known);
  if (mr.match) return mr.match;

  // If no match but text looks name-like (not just noise), return as-is
  // Keep it if length ≥ 2 and not all noise
  if (cleaned.length >= 2) return cleaned;
  return null;
}

function extractNote(norm: string): string | null {
  // Items that are often noted
  const noteRe = /\b(cheeni|daal|atta|chai|sabzi|tel|rice|chaawal|तेल|चाय|दाल|आटा|चीनी|सब्जी|चावल)\b/;
  const m = norm.match(noteRe);
  return m ? m[0] : null;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ─── Levenshtein ───────────────────────────────────────────────────────────

function lev(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const dp: number[][] = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] =
        a[i - 1] === b[j - 1]
          ? dp[i - 1][j - 1]
          : 1 + Math.min(dp[i - 1][j], dp[i][j - 1], dp[i - 1][j - 1]);
    }
  }
  return dp[a.length][b.length];
}
