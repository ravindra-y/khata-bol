// parser.test.ts — Vitest suite for parseUtterance & matchCustomer
import { describe, expect, it } from 'vitest';
import {
  matchCustomer,
  parseNumber,
  parseUtterance,
} from './parser';

// ─── parseNumber unit tests ─────────────────────────────────────────────────

describe('parseNumber', () => {
  it('parses plain digit', () => {
    expect(parseNumber(['340'])).toBe(340);
  });

  it('do sau pachas = 250', () => {
    expect(parseNumber(['do', 'sau', 'pachas'])).toBe(250);
  });

  it('दो सौ पचास = 250', () => {
    expect(parseNumber(['दो', 'सौ', 'पचास'])).toBe(250);
  });

  it('adhai sau = 250', () => {
    expect(parseNumber(['adhai', 'sau'])).toBe(250);
  });

  it('two fifty = 250 (two + fifty via English words)', () => {
    // "two fifty" as sequence of two separate numbers: 2 then 50 is ambiguous;
    // the common meaning in Indian English is 250.
    // We handle this by treating it like a hundreds pattern.
    expect(parseNumber(['two', 'fifty'])).toBe(250);
  });

  it('ek hazaar paanch sau = 1500', () => {
    expect(parseNumber(['ek', 'hazaar', 'paanch', 'sau'])).toBe(1500);
  });

  it('derh = 1.5', () => {
    expect(parseNumber(['derh'])).toBe(1.5);
  });

  it('dhai = 2.5', () => {
    expect(parseNumber(['dhai'])).toBe(2.5);
  });

  it('sawa = 1.25', () => {
    expect(parseNumber(['sawa'])).toBe(1.25);
  });

  it('paanch/panch both = 5', () => {
    expect(parseNumber(['paanch'])).toBe(5);
    expect(parseNumber(['panch'])).toBe(5);
  });

  it('chhe/chah/छह/छः = 6', () => {
    expect(parseNumber(['chhe'])).toBe(6);
    expect(parseNumber(['chah'])).toBe(6);
    expect(parseNumber(['छह'])).toBe(6);
    expect(parseNumber(['छः'])).toBe(6);
  });

  it('sau = 100', () => {
    expect(parseNumber(['sau'])).toBe(100);
  });
});

// ─── matchCustomer ──────────────────────────────────────────────────────────

describe('matchCustomer', () => {
  const known = ['Ramesh', 'Sunita', 'Sharma', 'Mohan'];

  it('exact match', () => {
    const r = matchCustomer('Ramesh', known);
    expect(r.match).toBe('Ramesh');
    expect(r.score).toBe(1);
  });

  it('near-match Ramessh → Ramesh', () => {
    const r = matchCustomer('Ramessh', known);
    expect(r.match).toBe('Ramesh');
    expect(r.score).toBeGreaterThan(0.5);
  });

  it('provides 2 candidates', () => {
    const r = matchCustomer('Ramesh', known);
    expect(r.candidates).toHaveLength(2);
  });

  it('no match for unrelated name returns null', () => {
    const r = matchCustomer('Zxqpw', known);
    expect(r.match).toBeNull();
  });

  it('strips honorifics before matching', () => {
    const r = matchCustomer('Ramesh ji', known);
    expect(r.match).toBe('Ramesh');
  });
});

// ─── parseUtterance: confirm / cancel / correction ───────────────────────────

describe('confirm', () => {
  it('haan → confirm', () => {
    expect(parseUtterance('haan', [])).toEqual({ kind: 'confirm' });
  });
  it('हाँ → confirm', () => {
    expect(parseUtterance('हाँ', [])).toEqual({ kind: 'confirm' });
  });
  it('theek hai → confirm', () => {
    expect(parseUtterance('theek hai', [])).toEqual({ kind: 'confirm' });
  });
  it('yes → confirm', () => {
    expect(parseUtterance('yes', [])).toEqual({ kind: 'confirm' });
  });
  it('sahi → confirm', () => {
    expect(parseUtterance('sahi', [])).toEqual({ kind: 'confirm' });
  });
});

describe('cancel', () => {
  it('ruko → cancel', () => {
    expect(parseUtterance('ruko', [])).toEqual({ kind: 'cancel' });
  });
  it('galat hai → cancel', () => {
    expect(parseUtterance('galat hai', [])).toEqual({ kind: 'cancel' });
  });
  it('cancel → cancel', () => {
    expect(parseUtterance('cancel', [])).toEqual({ kind: 'cancel' });
  });
  it('नहीं (alone) → cancel', () => {
    expect(parseUtterance('नहीं', [])).toEqual({ kind: 'cancel' });
  });
});

describe('correction', () => {
  it('nahi 250 tha → total 250', () => {
    const r = parseUtterance('nahi 250 tha', []);
    expect(r.kind).toBe('correction');
    if (r.kind === 'correction') {
      expect(r.field).toBe('total');
      expect(r.value).toBe(250);
    }
  });

  it('nahi 100 diya → paid 100', () => {
    const r = parseUtterance('nahi 100 diya', []);
    expect(r.kind).toBe('correction');
    if (r.kind === 'correction') {
      expect(r.field).toBe('paid');
      expect(r.value).toBe(100);
    }
  });

  it('galat 500 jama → paid 500', () => {
    const r = parseUtterance('galat 500 jama', []);
    expect(r.kind).toBe('correction');
    if (r.kind === 'correction') {
      expect(r.field).toBe('paid');
      expect(r.value).toBe(500);
    }
  });
});

// ─── parseUtterance: query ───────────────────────────────────────────────────

describe('query', () => {
  it('aaj ka hisaab → today', () => {
    const r = parseUtterance('aaj ka hisaab', []);
    expect(r.kind).toBe('query');
    if (r.kind === 'query') expect(r.query).toBe('today');
  });

  it('आज का हिसाब → today', () => {
    const r = parseUtterance('आज का हिसाब', []);
    expect(r.kind).toBe('query');
    if (r.kind === 'query') expect(r.query).toBe('today');
  });

  it('sabse purana udhaar → oldest', () => {
    const r = parseUtterance('sabse purana udhaar', []);
    expect(r.kind).toBe('query');
    if (r.kind === 'query') expect(r.query).toBe('oldest');
  });

  it('Ramesh ka kitna baaki → balance with customer', () => {
    const r = parseUtterance('Ramesh ka kitna baaki', ['Ramesh', 'Sunita']);
    expect(r.kind).toBe('query');
    if (r.kind === 'query') {
      expect(r.query).toBe('balance');
      expect(r.customer).toBe('Ramesh');
    }
  });

  it('Sunita ko yaad dilao → remind with customer', () => {
    const r = parseUtterance('Sunita ko yaad dilao', ['Ramesh', 'Sunita']);
    expect(r.kind).toBe('query');
    if (r.kind === 'query') {
      expect(r.query).toBe('remind');
      expect(r.customer).toBe('Sunita');
    }
  });
});

// ─── parseUtterance: payment ─────────────────────────────────────────────────

describe('payment', () => {
  it('Sunita ne 200 jama kiye (Roman)', () => {
    const r = parseUtterance('Sunita ne 200 jama kiye', ['Sunita', 'Ramesh']);
    expect(r.kind).toBe('payment');
    if (r.kind === 'payment') {
      expect(r.amount).toBe(200);
      expect(r.customer).toBe('Sunita');
    }
  });

  it('सुनीता ने 200 जमा किए (Devanagari)', () => {
    const r = parseUtterance('सुनीता ने 200 जमा किए', ['सुनीता', 'Ramesh']);
    expect(r.kind).toBe('payment');
    if (r.kind === 'payment') {
      expect(r.amount).toBe(200);
    }
  });

  it('payment with Devanagari digits', () => {
    const r = parseUtterance('Ramesh ne २०० diya', ['Ramesh']);
    expect(r.kind).toBe('payment');
    if (r.kind === 'payment') {
      expect(r.amount).toBe(200);
    }
  });
});

// ─── parseUtterance: sale ────────────────────────────────────────────────────

describe('sale', () => {
  it('Roman: Ramesh ji ne 340 ka saman liya, 100 abhi diya, baaki udhaar', () => {
    const r = parseUtterance(
      'Ramesh ji ne 340 ka saman liya, 100 abhi diya, baaki udhaar',
      ['Ramesh'],
    );
    expect(r.kind).toBe('sale');
    if (r.kind === 'sale') {
      expect(r.total).toBe(340);
      expect(r.paid).toBe(100);
      expect(r.credit).toBe(240);
      expect(r.customer).toBe('Ramesh');
    }
  });

  it('Devanagari: रमेश जी ने 340 का सामान लिया 100 दिए बाकी उधार', () => {
    const r = parseUtterance(
      'रमेश जी ने 340 का सामान लिया 100 दिए बाकी उधार',
      ['Ramesh', 'रमेश'],
    );
    expect(r.kind).toBe('sale');
    if (r.kind === 'sale') {
      expect(r.total).toBe(340);
      expect(r.paid).toBe(100);
      expect(r.credit).toBe(240);
    }
  });

  it('credit-only: Sharma ji 500 ka udhaar', () => {
    const r = parseUtterance('Sharma ji 500 ka udhaar', ['Sharma']);
    expect(r.kind).toBe('sale');
    if (r.kind === 'sale') {
      expect(r.total).toBe(500);
      expect(r.paid).toBe(0);
      expect(r.credit).toBe(500);
      expect(r.customer).toBe('Sharma');
    }
  });

  it('cash sale no customer: 50 ka cheeni', () => {
    const r = parseUtterance('50 ka cheeni', []);
    expect(r.kind).toBe('sale');
    if (r.kind === 'sale') {
      expect(r.total).toBe(50);
      expect(r.credit).toBe(0);
      expect(r.paid).toBe(50);
    }
  });

  it('credit lowers confidence when no customer', () => {
    const r = parseUtterance('500 ka udhaar', []);
    expect(r.kind).toBe('sale');
    if (r.kind === 'sale') {
      expect(r.confidence).toBeLessThan(0.85);
    }
  });

  it('paid > total lowers confidence', () => {
    const r = parseUtterance('Mohan ne 100 ka saman liya 200 diya', ['Mohan']);
    expect(r.kind).toBe('sale');
    if (r.kind === 'sale') {
      expect(r.confidence).toBeLessThan(0.85);
    }
  });

  it('number words: do sau pachas ka saman', () => {
    const r = parseUtterance('Ramesh ne do sau pachas ka saman liya', ['Ramesh']);
    expect(r.kind).toBe('sale');
    if (r.kind === 'sale') {
      expect(r.total).toBe(250);
    }
  });

  it('Devanagari number words: दो सौ पचास का सामान', () => {
    const r = parseUtterance('रमेश ने दो सौ पचास का सामान लिया', ['रमेश']);
    expect(r.kind).toBe('sale');
    if (r.kind === 'sale') {
      expect(r.total).toBe(250);
    }
  });
});

// ─── unknown ─────────────────────────────────────────────────────────────────

describe('unknown', () => {
  it('random noise → unknown', () => {
    const r = parseUtterance('kuch bhi kuch bhi xyz', []);
    expect(r.kind).toBe('unknown');
  });
});
