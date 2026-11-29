// flow.test.ts — Vitest suite for flowReducer, remind helpers, and AI fallback guard
import { describe, expect, it } from 'vitest';
import { fallbackParseWithGemini } from './ai';
import {
  INITIAL_FLOW_STATE,
  LOW_CONFIDENCE_REPLY,
  buildRemindMessage,
  buildWhatsAppLink,
  flowReducer,
} from './flow';
import { parseUtterance } from './parser';

describe('flowReducer', () => {
  const known = ['Ramesh', 'Raju', 'Sunita', 'Mohan'];

  it('transitions IDLE -> LISTENING -> CONFIRM -> SAVED', () => {
    let state = flowReducer(INITIAL_FLOW_STATE, { type: 'START_LISTENING' });
    expect(state.phase).toBe('LISTENING');

    const text = 'Ramesh ji ne 340 ka saman liya, 100 abhi diya, baaki udhaar';
    const parsed = parseUtterance(text, known);
    state = flowReducer(state, {
      type: 'UTTERANCE_PARSED',
      text,
      parsed,
      knownCustomers: known,
    });

    expect(state.phase).toBe('CONFIRM');
    expect(state.pending?.kind).toBe('sale');
    expect(state.spokenReply).toContain('Ramesh');
    expect(state.spokenReply).toContain('Sahi hai?');

    state = flowReducer(state, {
      type: 'MARK_SAVED',
      summary: {
        kind: 'sale',
        customer: 'Ramesh',
        total: 340,
        paid: 100,
        credit: 240,
        newBalance: 240,
      },
    });

    expect(state.phase).toBe('SAVED');
    expect(state.pending).toBeNull();
    expect(state.spokenReply).toContain('240');
  });

  it('handles correction in CONFIRM state and recalculates credit', () => {
    const text = 'Ramesh ne 340 ka saman liya, 100 diya';
    let state = flowReducer(INITIAL_FLOW_STATE, {
      type: 'UTTERANCE_PARSED',
      text,
      parsed: parseUtterance(text, known),
      knownCustomers: known,
    });

    const corrText = 'nahi 250 tha';
    state = flowReducer(state, {
      type: 'UTTERANCE_PARSED',
      text: corrText,
      parsed: parseUtterance(corrText, known),
      knownCustomers: known,
    });

    expect(state.phase).toBe('CONFIRM');
    expect(state.pending?.kind).toBe('sale');
    if (state.pending?.kind === 'sale') {
      expect(state.pending.total).toBe(250);
      expect(state.pending.paid).toBe(100);
      expect(state.pending.credit).toBe(150);
    }
  });

  it('handles cancel cleanly', () => {
    const text = 'Ramesh ne 200 ka udhaar';
    let state = flowReducer(INITIAL_FLOW_STATE, {
      type: 'UTTERANCE_PARSED',
      text,
      parsed: parseUtterance(text, known),
      knownCustomers: known,
    });

    state = flowReducer(state, {
      type: 'UTTERANCE_PARSED',
      text: 'galat hai',
      parsed: parseUtterance('galat hai', known),
      knownCustomers: known,
    });

    expect(state.phase).toBe('IDLE');
    expect(state.pending).toBeNull();
  });

  it('asks unknown-customer question with 2 closest candidates and allows selection', () => {
    const text = 'Zubin ne 200 ka udhaar';
    let state = flowReducer(INITIAL_FLOW_STATE, {
      type: 'UTTERANCE_PARSED',
      text,
      parsed: parseUtterance(text, known),
      knownCustomers: known,
    });

    expect(state.phase).toBe('CONFIRM');
    expect(state.customerPrompt).not.toBeNull();
    expect(state.customerPrompt?.rawName).toBe('zubin');
    expect(state.customerPrompt?.candidates).toHaveLength(2);

    const chosen = state.customerPrompt!.candidates[0];
    state = flowReducer(state, { type: 'SELECT_CUSTOMER', customer: chosen });
    expect(state.customerPrompt).toBeNull();
    expect(state.pending?.customer).toBe(chosen);
  });

  it('returns low-confidence Hinglish prompt when utterance is unknown', () => {
    const state = flowReducer(INITIAL_FLOW_STATE, {
      type: 'UTTERANCE_PARSED',
      text: 'blabber noise',
      parsed: parseUtterance('blabber noise', known),
      knownCustomers: known,
    });

    expect(state.phase).toBe('IDLE');
    expect(state.spokenReply).toBe(LOW_CONFIDENCE_REPLY);
  });
});

describe('remind & ai guard', () => {
  it('builds polite Hindi remind message and wa.me link', () => {
    const msg = buildRemindMessage('Ramesh', 240);
    expect(msg).toContain('Ramesh');
    expect(msg).toContain('₹240');

    const link = buildWhatsAppLink(msg);
    expect(link.startsWith('https://wa.me/?text=')).toBe(true);
    expect(decodeURIComponent(link.replace('https://wa.me/?text=', ''))).toBe(msg);
  });

  it('returns { error: "key not set" } when no AI key is stored', async () => {
    const res = await fallbackParseWithGemini('kuch saman', 0.2, ['Ramesh']);
    expect(res).toEqual({ error: 'key not set' });
  });
});
