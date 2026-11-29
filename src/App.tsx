import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { AI_KEY_STORAGE_KEY, getStoredAiKey } from './lib/ai';
import {
  exportCsv,
  listCustomers,
  loadDemoData,
  todaySummary,
  type Customer,
  type TodaySummary,
} from './lib/db';
import {
  buildRemindMessage,
  buildWhatsAppLink,
  useLedgerFlow,
} from './lib/flow';
import { createNoiseMeter, type NoiseSample } from './lib/noise';
import { useSpeech } from './lib/voice';

const NOISE_SEGMENTS = 12;

function formatRupees(amount: number): string {
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}

function calcDaysOverdue(customer: Customer): string {
  if (customer.balance <= 0 || customer.oldestDueAt === null) return '-';
  const days = Math.max(0, Math.floor((Date.now() - customer.oldestDueAt) / 86_400_000));
  return `${days}d`;
}

export default function App() {
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [summary, setSummary] = useState<TodaySummary>({
    sales: 0,
    cashReceived: 0,
    newCredit: 0,
    count: 0,
  });

  const [typedInput, setTypedInput] = useState('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [aiKeyInput, setAiKeyInput] = useState(() => getStoredAiKey() ?? '');
  const [savedAiKey, setSavedAiKey] = useState<string | null>(() => getStoredAiKey());

  const [editingSlip, setEditingSlip] = useState(false);
  const [editCustomer, setEditCustomer] = useState('');
  const [editTotal, setEditTotal] = useState('');
  const [editPaid, setEditPaid] = useState('');

  const [noise, setNoise] = useState<NoiseSample>({ level: 0, noisy: false });
  const noiseMeterRef = useRef(createNoiseMeter());

  const refreshLedger = useCallback(async () => {
    const [custs, sum] = await Promise.all([listCustomers(), todaySummary()]);
    setCustomers(custs);
    setSummary(sum);
  }, []);

  useEffect(() => {
    void refreshLedger();
  }, [refreshLedger]);

  // Keep a ref to latest submitUtterance so speech callback never captures stale closure
  const submitRef = useRef<(text: string) => Promise<void>>(async () => {});

  const speech = useSpeech({
    initialLang: 'hi-IN',
    onFinalResult: (text) => {
      void submitRef.current(text);
    },
  });

  const flow = useLedgerFlow(speech.lang);
  useEffect(() => {
    submitRef.current = flow.submitUtterance;
  }, [flow.submitUtterance]);

  // Refresh ledger after a transaction is saved
  useEffect(() => {
    if (flow.state.phase === 'SAVED') {
      void refreshLedger();
    }
  }, [flow.state.phase, refreshLedger]);

  // Manage noise meter lifecycle alongside speech listening
  useEffect(() => {
    const meter = noiseMeterRef.current;
    if (speech.listening) {
      flow.startListening();
      void meter
        .start((sample) => {
          setNoise(sample);
        })
        .catch(() => {
          // Ignore mic noise-meter errors; SpeechRecognition / typed input still work
        });
    } else {
      meter.stop();
      if (flow.state.phase === 'LISTENING') {
        flow.stopListening();
      }
    }
    return () => {
      meter.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [speech.listening]);

  const totalUdhaar = useMemo(
    () => customers.reduce((acc, c) => acc + c.balance, 0),
    [customers],
  );

  const liveTranscript =
    speech.interimTranscript || speech.transcript || flow.state.transcript;

  const activeNoise = speech.listening ? noise : { level: 0, noisy: false };
  const activeSegments = Math.round(activeNoise.level * NOISE_SEGMENTS);

  const handleMicToggle = () => {
    if (!speech.supported) return;
    if (speech.listening) {
      speech.stop();
    } else {
      speech.reset();
      speech.start();
    }
  };

  const handleTypedSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const text = typedInput.trim();
    if (!text) return;
    setTypedInput('');
    await flow.submitUtterance(text);
  };

  const handleSaveAiKey = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = aiKeyInput.trim();
    try {
      if (trimmed) {
        localStorage.setItem(AI_KEY_STORAGE_KEY, trimmed);
        setSavedAiKey(trimmed);
      } else {
        localStorage.removeItem(AI_KEY_STORAGE_KEY);
        setSavedAiKey(null);
      }
    } catch {
      // ignore storage failure
    }
  };

  const handleClearAiKey = () => {
    setAiKeyInput('');
    try {
      localStorage.removeItem(AI_KEY_STORAGE_KEY);
    } catch {
      // ignore
    }
    setSavedAiKey(null);
  };

  const handleOpenEdit = () => {
    const p = flow.state.pending;
    if (!editingSlip && p) {
      setEditCustomer(p.customer ?? '');
      if (p.kind === 'sale') {
        setEditTotal(String(p.total));
        setEditPaid(String(p.paid));
      } else {
        setEditTotal(String(p.amount));
        setEditPaid(String(p.amount));
      }
    }
    setEditingSlip((prev) => !prev);
  };

  const handleApplyEdit = (e: FormEvent) => {
    e.preventDefault();
    const pending = flow.state.pending;
    if (!pending) return;

    const trimmedName = editCustomer.trim();
    if (trimmedName && trimmedName !== (pending.customer ?? '')) {
      flow.dispatch({
        type: 'UTTERANCE_PARSED',
        text: trimmedName,
        parsed: { kind: 'correction', field: 'customer', value: trimmedName },
        knownCustomers: customers.map((c) => c.name),
      });
    }

    const parsedTotal = Number(editTotal);
    const parsedPaid = Number(editPaid);

    if (pending.kind === 'sale') {
      if (Number.isFinite(parsedTotal) && parsedTotal >= 0) {
        flow.dispatch({
          type: 'UTTERANCE_PARSED',
          text: String(parsedTotal),
          parsed: { kind: 'correction', field: 'total', value: parsedTotal },
          knownCustomers: customers.map((c) => c.name),
        });
      }
      if (Number.isFinite(parsedPaid) && parsedPaid >= 0) {
        flow.dispatch({
          type: 'UTTERANCE_PARSED',
          text: String(parsedPaid),
          parsed: { kind: 'correction', field: 'paid', value: parsedPaid },
          knownCustomers: customers.map((c) => c.name),
        });
      }
    } else if (Number.isFinite(parsedPaid) && parsedPaid >= 0) {
      flow.dispatch({
        type: 'UTTERANCE_PARSED',
        text: String(parsedPaid),
        parsed: { kind: 'correction', field: 'paid', value: parsedPaid },
        knownCustomers: customers.map((c) => c.name),
      });
    }

    setEditingSlip(false);
  };

  const handleDemoData = async () => {
    await loadDemoData();
    await refreshLedger();
  };

  const handleExportCsv = async () => {
    const csv = await exportCsv();
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'khata-bol-ledger.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleRowRemind = (customer: Customer) => {
    const msg = buildRemindMessage(customer.name, customer.balance);
    const url = buildWhatsAppLink(msg);
    flow.dispatch({
      type: 'SET_QUERY_REPLY',
      reply: {
        query: 'remind',
        text: `${customer.name} ji ko ₹${customer.balance} ka reminder taiyar hai.`,
        customer: customer.name,
        remindMessage: msg,
        whatsappUrl: url,
      },
    });
  };

  const pending = flow.state.pending;
  const isListening = speech.listening;

  return (
    <div className="app-shell">
      {/* Top Bar */}
      <header className="top-bar">
        <h1 className="wordmark">KHATA BOL.</h1>
        <div className="top-controls">
          <div className="lang-group" role="group" aria-label="Voice language">
            <button
              type="button"
              className={`lang-btn ${speech.lang === 'hi-IN' ? 'is-active' : ''}`}
              onClick={() => speech.setLang('hi-IN')}
              aria-pressed={speech.lang === 'hi-IN'}
            >
              HI
            </button>
            <button
              type="button"
              className={`lang-btn ${speech.lang === 'en-IN' ? 'is-active' : ''}`}
              onClick={() => speech.setLang('en-IN')}
              aria-pressed={speech.lang === 'en-IN'}
            >
              EN
            </button>
          </div>
          <button
            type="button"
            className={`btn ${settingsOpen ? 'btn-yellow' : ''}`}
            onClick={() => setSettingsOpen((o) => !o)}
            aria-expanded={settingsOpen}
            aria-label="Settings"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
            SET
          </button>
        </div>
      </header>

      {/* Settings Drawer */}
      {settingsOpen && (
        <section className="settings-drawer" aria-label="AI settings">
          <div className="settings-head">
            <h2 className="settings-title">AI Fallback Settings</h2>
            <button type="button" className="btn btn-sm" onClick={() => setSettingsOpen(false)}>
              CLOSE
            </button>
          </div>
          <p className="settings-status">
            {savedAiKey ? 'AI key saved (used only if confidence < 0.5)' : 'Key not set: rule-based mode'}
          </p>
          <form className="settings-row" onSubmit={handleSaveAiKey}>
            <input
              type="password"
              className="text-input"
              placeholder="Optional Gemini API key"
              value={aiKeyInput}
              onChange={(e) => setAiKeyInput(e.target.value)}
              aria-label="Optional Gemini API key"
            />
            <button type="submit" className="btn btn-dark">
              SAVE KEY
            </button>
            {savedAiKey && (
              <button type="button" className="btn" onClick={handleClearAiKey}>
                CLEAR
              </button>
            )}
          </form>
        </section>
      )}

      {/* Main Voice + Typed Input Stage */}
      <main className="stage">
        <button
          type="button"
          className={`mic-block ${isListening ? 'is-listening' : ''}`}
          onClick={handleMicToggle}
          disabled={!speech.supported}
          aria-pressed={isListening}
          aria-label={isListening ? 'Stop listening' : 'Start voice entry'}
        >
          <svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
            <rect x="9" y="2" width="6" height="12" rx="3" />
            <path d="M5 10v2a7 7 0 0 0 14 0v-2" />
            <line x1="12" y1="19" x2="12" y2="22" />
            <line x1="8" y1="22" x2="16" y2="22" />
          </svg>
          <div className="mic-label-row">
            {isListening && <span className="listen-square" aria-hidden="true" />}
            <span>{isListening ? 'SUN RAHA HOON...' : 'BOLIYE'}</span>
          </div>
          <p className="mic-hint">
            {speech.supported
              ? 'Tap & speak sale, payment, or query'
              : 'Speech API unavailable — type below'}
          </p>
        </button>

        {/* Segmented Noise Meter */}
        <div className="noise-panel" aria-live="polite">
          <div className="noise-meta">
            <span>NOISE METER</span>
            {activeNoise.noisy && <span className="noise-warning">SHOR ZYADA HAI</span>}
          </div>
          <div className="noise-bar" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(activeNoise.level * 100)} aria-label="Ambient noise level">
            {Array.from({ length: NOISE_SEGMENTS }, (_, idx) => {
              const isOn = idx < activeSegments;
              const tierClass =
                idx >= 9 ? 'is-hot' : idx >= 6 ? 'is-warn' : '';
              return (
                <div
                  key={idx}
                  className={`noise-seg ${isOn ? 'is-on' : ''} ${tierClass}`}
                />
              );
            })}
          </div>
        </div>

        {/* Live Transcript */}
        <div className="transcript-box" aria-live="polite">
          {liveTranscript ? (
            <span>&gt; {liveTranscript}</span>
          ) : (
            <span className="transcript-muted">
              &gt; &quot;Ramesh ji ne 340 ka saman liya, 100 diya, baaki udhaar&quot;
            </span>
          )}
        </div>

        {/* Unsupported / Mic Denied / Error Banner */}
        {(!speech.supported || speech.micDenied || speech.error || flow.state.errorMessage) && (
          <div className="voice-alert is-error" role="alert">
            {!speech.supported
              ? 'Web Speech API not supported in this browser. Use typed input below.'
              : speech.error ?? flow.state.errorMessage}
          </div>
        )}

        {/* Always-Visible Typed Input using exact same pipeline */}
        <form className="typed-form" onSubmit={handleTypedSubmit}>
          <input
            type="text"
            className="text-input"
            placeholder="Type entry in Hindi / Hinglish (e.g. Sunita ne 200 jama kiye)"
            value={typedInput}
            onChange={(e) => setTypedInput(e.target.value)}
            aria-label="Typed ledger entry"
          />
          <button type="submit" className="btn btn-dark">
            BOL
          </button>
        </form>

        {/* CONFIRM Receipt Slip (1deg tilt + dashed rules) */}
        {flow.state.phase === 'CONFIRM' && pending && (
          <section className="receipt-slip" aria-label="Confirm transaction slip">
            <div className="receipt-head">
              <h2 className="receipt-title">
                {pending.kind === 'sale' ? 'BIKRI SLIP' : 'JAMA RECEIPT'}
              </h2>
              <button
                type="button"
                className="btn btn-sm"
                onClick={flow.cancel}
              >
                RADD
              </button>
            </div>

            {flow.state.customerPrompt && (
              <div className="candidate-box">
                <p className="candidate-title">
                  &quot;{flow.state.customerPrompt.rawName}&quot; kaun hain?
                </p>
                <div className="candidate-actions">
                  {flow.state.customerPrompt.candidates.map((cand) => (
                    <button
                      key={cand}
                      type="button"
                      className="btn btn-sm"
                      onClick={() => flow.selectCustomer(cand)}
                    >
                      {cand}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="btn btn-sm btn-dark"
                    onClick={() =>
                      flow.selectCustomer(flow.state.customerPrompt!.rawName)
                    }
                  >
                    Naya: {flow.state.customerPrompt.rawName}
                  </button>
                </div>
              </div>
            )}

            <div className="receipt-rows">
              <div className="receipt-row">
                <span className="receipt-row-label">Customer</span>
                <span className="receipt-row-val">{pending.customer ?? 'Cash'}</span>
              </div>
              {pending.kind === 'sale' ? (
                <>
                  <div className="receipt-row">
                    <span className="receipt-row-label">Total</span>
                    <span className="receipt-row-val">{formatRupees(pending.total)}</span>
                  </div>
                  <div className="receipt-row">
                    <span className="receipt-row-label">Paid</span>
                    <span className="receipt-row-val">{formatRupees(pending.paid)}</span>
                  </div>
                  <div className="receipt-row">
                    <span className="receipt-row-label">Credit (Udhaar)</span>
                    <span className="receipt-row-val is-credit">
                      {formatRupees(pending.credit)}
                    </span>
                  </div>
                  {pending.note && (
                    <div className="receipt-row">
                      <span className="receipt-row-label">Item</span>
                      <span className="receipt-row-val">{pending.note}</span>
                    </div>
                  )}
                </>
              ) : (
                <div className="receipt-row">
                  <span className="receipt-row-label">Amount Jama</span>
                  <span className="receipt-row-val">{formatRupees(pending.amount)}</span>
                </div>
              )}
            </div>

            {editingSlip && (
              <form className="edit-grid" onSubmit={handleApplyEdit}>
                <label className="edit-field">
                  <span>Customer</span>
                  <input
                    type="text"
                    className="text-input"
                    value={editCustomer}
                    onChange={(e) => setEditCustomer(e.target.value)}
                  />
                </label>
                {pending.kind === 'sale' && (
                  <label className="edit-field">
                    <span>Total</span>
                    <input
                      type="number"
                      min="0"
                      className="text-input"
                      value={editTotal}
                      onChange={(e) => setEditTotal(e.target.value)}
                    />
                  </label>
                )}
                <label className="edit-field">
                  <span>{pending.kind === 'sale' ? 'Paid' : 'Amount'}</span>
                  <input
                    type="number"
                    min="0"
                    className="text-input"
                    value={editPaid}
                    onChange={(e) => setEditPaid(e.target.value)}
                  />
                </label>
                <button type="submit" className="btn btn-dark">
                  UPDATE SLIP
                </button>
              </form>
            )}

            <p className="spoken-line">{flow.state.spokenReply}</p>

            <div className="receipt-actions">
              <button
                type="button"
                className="btn btn-lg btn-primary"
                onClick={() => void flow.confirmPending()}
              >
                SAHI HAI
              </button>
              <button
                type="button"
                className="btn btn-lg btn-danger"
                onClick={handleOpenEdit}
              >
                BADLO
              </button>
            </div>
          </section>
        )}

        {/* SAVED Confirmation with Huge Monospace New Balance */}
        {flow.state.phase === 'SAVED' && flow.state.lastSaved && (
          <section className="saved-panel" aria-live="polite">
            <span className="saved-tag">SAVED IN KHATA</span>
            <p className="saved-balance">
              {formatRupees(flow.state.lastSaved.newBalance)}
            </p>
            <p className="spoken-line">{flow.state.spokenReply}</p>
            <div>
              <button type="button" className="btn btn-sm" onClick={flow.reset}>
                DONE
              </button>
            </div>
          </section>
        )}

        {/* Query / Remind Reply */}
        {flow.state.queryReply && (
          <section className="query-panel" aria-live="polite">
            <p className="query-text">{flow.state.queryReply.text}</p>
            {flow.state.queryReply.remindMessage && (
              <p className="spoken-line">{flow.state.queryReply.remindMessage}</p>
            )}
            <div className="ledger-tools">
              {flow.state.queryReply.whatsappUrl && (
                <a
                  href={flow.state.queryReply.whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-primary"
                >
                  OPEN WHATSAPP
                </a>
              )}
              <button type="button" className="btn btn-sm" onClick={flow.reset}>
                CLOSE
              </button>
            </div>
          </section>
        )}
      </main>

      {/* Three Raw Stat Blocks */}
      <section className="stats-grid" aria-label="Daily summary">
        <div className="stat-block">
          <span className="stat-label">TODAY SALES</span>
          <span className="stat-value">{formatRupees(summary.sales)}</span>
        </div>
        <div className="stat-block">
          <span className="stat-label">CASH IN</span>
          <span className="stat-value">{formatRupees(summary.cashReceived)}</span>
        </div>
        <div className="stat-block">
          <span className="stat-label">TOTAL UDHAAR</span>
          <span className="stat-value is-udhaar">{formatRupees(totalUdhaar)}</span>
        </div>
      </section>

      {/* Customer Ledger Table */}
      <section className="ledger-section" aria-label="Customer ledger">
        <div className="ledger-head">
          <h2 className="ledger-title">Udhaar Khata ({customers.length})</h2>
          <div className="ledger-tools">
            <button type="button" className="btn btn-yellow" onClick={() => void handleDemoData()}>
              DEMO DATA
            </button>
            <button type="button" className="btn" onClick={() => void handleExportCsv()}>
              CSV EXPORT
            </button>
          </div>
        </div>

        <div className="table-wrap">
          <table className="ledger-table">
            <thead>
              <tr>
                <th>Customer</th>
                <th>Due</th>
                <th className="col-num">Balance</th>
                <th className="col-action">Action</th>
              </tr>
            </thead>
            <tbody>
              {customers.length === 0 ? (
                <tr>
                  <td colSpan={4} className="empty-cell">
                    No entries yet. Speak above or click DEMO DATA.
                  </td>
                </tr>
              ) : (
                customers.map((c) => (
                  <tr key={c.id ?? c.name}>
                    <td>{c.name}</td>
                    <td className="col-days">{calcDaysOverdue(c)}</td>
                    <td className="col-num">{formatRupees(c.balance)}</td>
                    <td className="col-action">
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={c.balance <= 0}
                        onClick={() => handleRowRemind(c)}
                      >
                        YAAD DILAO
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
