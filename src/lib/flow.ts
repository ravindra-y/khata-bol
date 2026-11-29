// flow.ts — Core Khata Bol state machine (IDLE -> LISTENING -> CONFIRM -> SAVED)
import { useCallback, useReducer } from 'react';
import { fallbackParseWithGemini } from './ai';
import {
  addPayment,
  addSale,
  getBalance,
  listCustomers,
  oldestDue,
  todaySummary,
} from './db';
import {
  matchCustomer,
  parseUtterance,
  type ParseResult,
  type PaymentResult,
  type SaleResult,
} from './parser';
import { speak, type SpeechLang } from './voice';

export type FlowPhase = 'IDLE' | 'LISTENING' | 'CONFIRM' | 'SAVED';

export type PendingEntry = SaleResult | PaymentResult;

export interface SavedSummary {
  kind: 'sale' | 'payment';
  customer: string | null;
  total?: number;
  paid?: number;
  credit?: number;
  amount?: number;
  newBalance: number;
}

export interface CustomerPrompt {
  rawName: string;
  candidates: string[];
}

export interface QueryReply {
  query: 'today' | 'oldest' | 'balance' | 'remind';
  text: string;
  customer?: string;
  remindMessage?: string;
  whatsappUrl?: string;
}

export interface FlowState {
  phase: FlowPhase;
  transcript: string;
  pending: PendingEntry | null;
  lastSaved: SavedSummary | null;
  queryReply: QueryReply | null;
  customerPrompt: CustomerPrompt | null;
  spokenReply: string;
  errorMessage: string | null;
}

export type FlowAction =
  | { type: 'START_LISTENING' }
  | { type: 'STOP_LISTENING' }
  | { type: 'UTTERANCE_PARSED'; text: string; parsed: ParseResult; knownCustomers: string[] }
  | { type: 'SELECT_CUSTOMER'; customer: string }
  | { type: 'MARK_SAVED'; summary: SavedSummary }
  | { type: 'SET_QUERY_REPLY'; reply: QueryReply }
  | { type: 'CANCEL' }
  | { type: 'RESET' };

export const INITIAL_FLOW_STATE: FlowState = {
  phase: 'IDLE',
  transcript: '',
  pending: null,
  lastSaved: null,
  queryReply: null,
  customerPrompt: null,
  spokenReply: '',
  errorMessage: null,
};

export const LOW_CONFIDENCE_REPLY = 'Theek se nahi suna, dobara bolein';

export function buildRemindMessage(customer: string, balance: number): string {
  return `नमस्ते ${customer} जी, आपके खाते में ₹${balance} उधार बाकी हैं। कृपया सुविधा अनुसार जमा करा दें। धन्यवाद!`;
}

export function buildWhatsAppLink(message: string): string {
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}

function formatPendingReply(entry: PendingEntry): string {
  if (entry.kind === 'sale') {
    const who = entry.customer ? `${entry.customer} ke naam` : 'Cash bikri';
    return `${who} ₹${entry.total} ka saman, ₹${entry.paid} jama, ₹${entry.credit} udhaar. Sahi hai?`;
  }
  const who = entry.customer ?? 'Customer';
  return `${who} ke ₹${entry.amount} jama. Sahi hai?`;
}

function formatSavedReply(summary: SavedSummary): string {
  if (summary.kind === 'sale') {
    if (summary.customer) {
      return `Likha gaya. ${summary.customer} ka naya baaki ₹${summary.newBalance} hai.`;
    }
    return `Cash bikri ₹${summary.total ?? 0} save ho gayi.`;
  }
  if (summary.customer) {
    return `Jama ho gaya. ${summary.customer} ka naya baaki ₹${summary.newBalance} hai.`;
  }
  return `₹${summary.amount ?? 0} jama save ho gaya.`;
}

function findClosestPrompt(
  customer: string | null,
  knownCustomers: string[],
): CustomerPrompt | null {
  if (!customer || knownCustomers.length === 0) return null;
  const normalizedTarget = customer.trim().toLowerCase();
  const isKnownExact = knownCustomers.some(
    (k) => k.trim().toLowerCase() === normalizedTarget,
  );
  if (isKnownExact) return null;

  const mr = matchCustomer(customer, knownCustomers);
  const pool = [mr.match, ...mr.candidates].filter(
    (c): c is string => Boolean(c),
  );
  const unique = Array.from(new Set(pool)).slice(0, 2);
  if (unique.length === 0) return null;

  return {
    rawName: customer,
    candidates: unique,
  };
}

function applyCorrection(
  pending: PendingEntry,
  field: 'total' | 'paid' | 'customer',
  value: string | number,
): PendingEntry {
  if (pending.kind === 'sale') {
    if (field === 'total' && typeof value === 'number') {
      const nextTotal = Math.max(0, value);
      const nextCredit = Math.max(0, nextTotal - pending.paid);
      return { ...pending, total: nextTotal, credit: nextCredit };
    }
    if (field === 'paid' && typeof value === 'number') {
      const nextPaid = Math.max(0, value);
      const nextCredit = Math.max(0, pending.total - nextPaid);
      return { ...pending, paid: nextPaid, credit: nextCredit };
    }
    if (field === 'customer' && typeof value === 'string') {
      return { ...pending, customer: value.trim() || null };
    }
    return pending;
  }

  // payment correction
  if ((field === 'paid' || field === 'total') && typeof value === 'number') {
    return { ...pending, amount: Math.max(0, value) };
  }
  if (field === 'customer' && typeof value === 'string') {
    return { ...pending, customer: value.trim() || null };
  }
  return pending;
}

export function flowReducer(state: FlowState, action: FlowAction): FlowState {
  switch (action.type) {
    case 'START_LISTENING':
      return {
        ...state,
        phase: 'LISTENING',
        errorMessage: null,
        queryReply: null,
      };

    case 'STOP_LISTENING':
      return {
        ...state,
        phase: state.pending ? 'CONFIRM' : 'IDLE',
      };

    case 'UTTERANCE_PARSED': {
      const { text, parsed, knownCustomers } = action;

      if (parsed.kind === 'cancel') {
        return {
          ...INITIAL_FLOW_STATE,
          phase: 'IDLE',
          transcript: text,
          spokenReply: 'Theek hai, radd kar diya.',
        };
      }

      if (parsed.kind === 'confirm') {
        // Confirmation is executed by the caller (saving to DB), then MARK_SAVED is dispatched.
        return {
          ...state,
          transcript: text,
        };
      }

      if (parsed.kind === 'correction') {
        if (!state.pending) {
          return {
            ...state,
            phase: 'IDLE',
            transcript: text,
            spokenReply: LOW_CONFIDENCE_REPLY,
            errorMessage: LOW_CONFIDENCE_REPLY,
          };
        }
        const updated = applyCorrection(state.pending, parsed.field, parsed.value);
        return {
          ...state,
          phase: 'CONFIRM',
          transcript: text,
          pending: updated,
          spokenReply: formatPendingReply(updated),
          errorMessage: null,
        };
      }

      if (parsed.kind === 'query') {
        return {
          ...state,
          phase: 'IDLE',
          transcript: text,
          pending: null,
          customerPrompt: null,
          errorMessage: null,
        };
      }

      if (parsed.kind === 'unknown' || parsed.confidence < 0.5) {
        return {
          ...state,
          phase: 'IDLE',
          transcript: text,
          pending: null,
          customerPrompt: null,
          spokenReply: LOW_CONFIDENCE_REPLY,
          errorMessage: LOW_CONFIDENCE_REPLY,
        };
      }

      // Sale or Payment with acceptable confidence
      const customerPrompt = findClosestPrompt(parsed.customer, knownCustomers);
      const reply = customerPrompt
        ? `${customerPrompt.rawName} naye grahak hain ya ${customerPrompt.candidates.join(' / ')}?`
        : formatPendingReply(parsed);

      return {
        ...state,
        phase: 'CONFIRM',
        transcript: text,
        pending: parsed,
        lastSaved: null,
        queryReply: null,
        customerPrompt,
        spokenReply: reply,
        errorMessage: null,
      };
    }

    case 'SELECT_CUSTOMER': {
      if (!state.pending) return state;
      const updated: PendingEntry = {
        ...state.pending,
        customer: action.customer.trim() || null,
      };
      return {
        ...state,
        pending: updated,
        customerPrompt: null,
        spokenReply: formatPendingReply(updated),
      };
    }

    case 'MARK_SAVED': {
      return {
        ...state,
        phase: 'SAVED',
        pending: null,
        customerPrompt: null,
        lastSaved: action.summary,
        spokenReply: formatSavedReply(action.summary),
        errorMessage: null,
      };
    }

    case 'SET_QUERY_REPLY': {
      return {
        ...state,
        phase: 'IDLE',
        pending: null,
        customerPrompt: null,
        queryReply: action.reply,
        spokenReply: action.reply.text,
        errorMessage: null,
      };
    }

    case 'CANCEL':
      return {
        ...INITIAL_FLOW_STATE,
        phase: 'IDLE',
        spokenReply: 'Theek hai, radd kar diya.',
      };

    case 'RESET':
      return INITIAL_FLOW_STATE;

    default:
      return state;
  }
}

export function parseAndDispatchInput(
  text: string,
  knownCustomers: string[],
): ParseResult {
  return parseUtterance(text, knownCustomers);
}

export function useLedgerFlow(lang: SpeechLang = 'hi-IN') {
  const [state, dispatch] = useReducer(flowReducer, INITIAL_FLOW_STATE);

  const confirmPending = useCallback(
    async (pendingEntry: PendingEntry | null = state.pending) => {
      if (!pendingEntry) return;
      if (pendingEntry.kind === 'sale') {
        const res = await addSale({
          customer: pendingEntry.customer,
          total: pendingEntry.total,
          paid: pendingEntry.paid,
          credit: pendingEntry.credit,
          note: pendingEntry.note,
        });
        const summary: SavedSummary = {
          kind: 'sale',
          customer: pendingEntry.customer,
          total: pendingEntry.total,
          paid: pendingEntry.paid,
          credit: pendingEntry.credit,
          newBalance: res.newBalance,
        };
        dispatch({ type: 'MARK_SAVED', summary });
        speak(formatSavedReply(summary), lang);
        return summary;
      }

      const res = await addPayment({
        customer: pendingEntry.customer,
        amount: pendingEntry.amount,
      });
      const summary: SavedSummary = {
        kind: 'payment',
        customer: pendingEntry.customer,
        amount: pendingEntry.amount,
        newBalance: res.newBalance,
      };
      dispatch({ type: 'MARK_SAVED', summary });
      speak(formatSavedReply(summary), lang);
      return summary;
    },
    [lang, state.pending],
  );

  const submitUtterance = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;

      const customers = await listCustomers();
      const knownNames = customers.map((c) => c.name);
      let parsed = parseUtterance(trimmed, knownNames);

      const conf = 'confidence' in parsed ? parsed.confidence : 1;
      if (parsed.kind === 'unknown' || conf < 0.5) {
        const aiRes = await fallbackParseWithGemini(trimmed, parsed.kind === 'unknown' ? 0 : conf, knownNames);
        if (aiRes.result) {
          parsed = aiRes.result;
        }
      }

      if (parsed.kind === 'confirm' && state.phase === 'CONFIRM' && state.pending) {
        await confirmPending(state.pending);
        return;
      }

      if (parsed.kind === 'query') {
        if (parsed.query === 'today') {
          const sum = await todaySummary();
          const replyText = `Aaj ki bikri ₹${sum.sales}, cash mila ₹${sum.cashReceived}, naya udhaar ₹${sum.newCredit}.`;
          dispatch({ type: 'SET_QUERY_REPLY', reply: { query: 'today', text: replyText } });
          speak(replyText, lang);
          return;
        }
        if (parsed.query === 'oldest') {
          const old = await oldestDue();
          const replyText = old
            ? `Sabse purana udhaar ${old.name} ji ka ₹${old.balance} hai.`
            : 'Koi purana udhaar baaki nahi hai.';
          dispatch({
            type: 'SET_QUERY_REPLY',
            reply: { query: 'oldest', text: replyText, customer: old?.name },
          });
          speak(replyText, lang);
          return;
        }
        if (parsed.query === 'balance') {
          const target = parsed.customer;
          if (!target) {
            const replyText = 'Kis grahak ka baaki dekhna hai?';
            dispatch({ type: 'SET_QUERY_REPLY', reply: { query: 'balance', text: replyText } });
            speak(replyText, lang);
            return;
          }
          const bal = await getBalance(target);
          const replyText = `${target} ji ka ₹${bal} baaki hai.`;
          dispatch({
            type: 'SET_QUERY_REPLY',
            reply: { query: 'balance', text: replyText, customer: target },
          });
          speak(replyText, lang);
          return;
        }
        if (parsed.query === 'remind') {
          const target = parsed.customer ?? (await oldestDue())?.name;
          if (!target) {
            const replyText = 'Abhi kisi par udhaar baaki nahi hai.';
            dispatch({ type: 'SET_QUERY_REPLY', reply: { query: 'remind', text: replyText } });
            speak(replyText, lang);
            return;
          }
          const bal = await getBalance(target);
          const remindMessage = buildRemindMessage(target, bal);
          const whatsappUrl = buildWhatsAppLink(remindMessage);
          const replyText = `${target} ji ko ₹${bal} ka WhatsApp reminder taiyar hai.`;
          dispatch({
            type: 'SET_QUERY_REPLY',
            reply: {
              query: 'remind',
              text: replyText,
              customer: target,
              remindMessage,
              whatsappUrl,
            },
          });
          speak(replyText, lang);
          return;
        }
      }

      dispatch({
        type: 'UTTERANCE_PARSED',
        text: trimmed,
        parsed,
        knownCustomers: knownNames,
      });

      const nextState = flowReducer(state, {
        type: 'UTTERANCE_PARSED',
        text: trimmed,
        parsed,
        knownCustomers: knownNames,
      });
      if (nextState.spokenReply) {
        speak(nextState.spokenReply, lang);
      }
    },
    [confirmPending, lang, state],
  );

  return {
    state,
    dispatch,
    submitUtterance,
    confirmPending,
    startListening: () => dispatch({ type: 'START_LISTENING' }),
    stopListening: () => dispatch({ type: 'STOP_LISTENING' }),
    selectCustomer: (customer: string) => dispatch({ type: 'SELECT_CUSTOMER', customer }),
    cancel: () => {
      dispatch({ type: 'CANCEL' });
      speak('Theek hai, radd kar diya.', lang);
    },
    reset: () => dispatch({ type: 'RESET' }),
  };
}
