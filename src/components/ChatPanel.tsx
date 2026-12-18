import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Download, Eye, FileText, Paperclip, Send, Sparkles, X } from 'lucide-react';
import * as paper from '../lib/paper';
import { formatPrice } from '../lib/format';
import {
  MAX_FILE_TEXT, MAX_TEXT, cardFromPosition, cardFromTrade, sendMessage, subscribeMessages,
  type ChatCard, type ChatFile, type ChatMessage,
} from '../lib/chat';
import type { User } from '../lib/auth';
import Dialog from './Dialog';

interface Props {
  user: User | null;
  account: paper.Account;
  marks: Record<string, number>;
  accountLabel: string;
  onOpenAuth: () => void;
  onClose: () => void;
}

const signed = (v: number, d = 2) => `${v >= 0 ? '+' : '−'}${formatPrice(Math.abs(v), d)}`;
const timeAt = (ms: number) => new Date(ms).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' });
const dateAt = (ms: number) => new Date(ms).toLocaleDateString('da-DK', { day: '2-digit', month: 'short' });

function safeFileName(name: string): string {
  const base = name.split(/[\\/]/).pop()?.trim() || 'vedhaeftning.txt';
  const clean = base.replace(/[^\w.\- ]+/g, '_').slice(0, 80);
  return /\.(pine|txt|text|md)$/i.test(clean) ? clean : `${clean}.txt`;
}

function ChatCardView({ card }: { card: ChatCard }) {
  const won = card.pnl >= 0;
  const price = (v: number) => formatPrice(v, v >= 1000 ? 2 : v >= 1 ? 4 : 6);
  return (
    <div className={`chat-card is-${card.side} ${won ? 'is-win' : 'is-loss'}`}>
      <div className="chat-card-head">
        <span className={`chat-card-side ${card.side === 'long' ? 'is-long' : 'is-short'}`}>
          {card.side === 'long' ? 'LONG' : 'SHORT'} {card.leverage}x
        </span>
        <strong>{card.base}/{card.quote}</strong>
        <span className="chat-card-kind">{card.kind === 'open' ? 'Åben' : 'Lukket'}</span>
      </div>
      <div className="chat-card-prices">
        <span>Indgang <b>{price(card.entry)}</b></span>
        <span>
          {card.kind === 'open' ? 'Mark' : 'Udgang'} <b>{price(card.kind === 'open' ? card.mark ?? card.entry : card.exit ?? card.entry)}</b>
        </span>
      </div>
      <div className="chat-card-result">
        <b className={won ? 'text-positive' : 'text-negative'}>{signed(card.pnl)} USD</b>
        <span className={won ? 'text-positive' : 'text-negative'}>{signed(card.roi, 1)}%</span>
        <span className="chat-card-meta">
          Margin {formatPrice(card.margin, 0)}
          {card.kind === 'closed' && card.reason ? ` · ${card.reason}` : ''}
        </span>
      </div>
      <div className="chat-card-foot">{card.accountLabel} · {card.kind === 'closed' && card.closedAt ? dateAt(card.closedAt) : dateAt(card.openedAt)}</div>
    </div>
  );
}

export default function ChatPanel({ user, account, marks, accountLabel, onOpenAuth, onClose }: Props) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [pendingFile, setPendingFile] = useState<ChatFile | null>(null);
  const [pendingCard, setPendingCard] = useState<ChatCard | null>(null);
  const [cardPicker, setCardPicker] = useState(false);
  const [expandedFile, setExpandedFile] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!user) return;
    const unsub = subscribeMessages((msgs, err) => {
      setMessages(msgs);
      setError(err);
    });
    return () => unsub?.();
  }, [user]);

  // Rul til bunden ved nye beskeder.
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, user]);

  const cardOptions = useMemo(() => {
    const open = account.positions.slice(0, 8).map(p => ({
      key: `open:${p.id}`,
      label: `${p.base}/${p.quote} · ${p.side === 'long' ? 'Long' : 'Short'} ${p.leverage}x`,
      sub: 'Åben position',
      card: cardFromPosition(p, marks[p.marketId] ?? p.entry, accountLabel),
    }));
    const closed = [...account.trades].sort((a, b) => b.closedAt - a.closedAt).slice(0, 8).map(t => ({
      key: `closed:${t.id}`,
      label: `${t.base}/${t.quote} · ${t.side === 'long' ? 'Long' : 'Short'} ${t.leverage}x`,
      sub: `${signed(t.netPnl)} USD`,
      card: cardFromTrade(t, accountLabel),
    }));
    return [...open, ...closed];
  }, [account, marks, accountLabel]);

  const attachPine = () => {
    let source = '';
    try {
      source = localStorage.getItem('tradepulse-pine-source-v1') ?? '';
    } catch {
      source = '';
    }
    if (!source.trim()) {
      setNotice('Der er ingen gemt Pine-script i denne browser.');
      window.setTimeout(() => setNotice(''), 4000);
      return;
    }
    setPendingFile({ name: 'mit-script.pine', text: source.slice(0, MAX_FILE_TEXT) });
    setPendingCard(null);
  };

  const onPickFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 200_000) {
      setNotice('Filen er for stor (max 200 KB).');
      window.setTimeout(() => setNotice(''), 4000);
      return;
    }
    try {
      const text = (await file.text()).slice(0, MAX_FILE_TEXT);
      setPendingFile({ name: file.name, text });
      setPendingCard(null);
    } catch {
      setNotice('Kunne ikke læse filen.');
      window.setTimeout(() => setNotice(''), 4000);
    }
  };

  const send = async () => {
    if (!user || sending) return;
    const text = draft.trim().slice(0, MAX_TEXT);
    if (!text && !pendingFile && !pendingCard) return;
    setSending(true);
    const error = await sendMessage({
      userId: user.id,
      username: user.username,
      color: user.color,
      text,
      at: Date.now(),
      ...(pendingFile ? { file: pendingFile } : {}),
      ...(pendingCard ? { card: pendingCard } : {}),
    });
    setSending(false);
    if (error) {
      setError(error);
      return;
    }
    setDraft('');
    setPendingFile(null);
    setPendingCard(null);
    setCardPicker(false);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void send();
    }
  };

  const download = (file: ChatFile) => {
    const url = URL.createObjectURL(new Blob([file.text], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = safeFileName(file.name);
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  if (!user) {
    return (
      <Dialog title="Chat" onClose={onClose}>
        <div className="chat-login">
          <p>Chatten er en fælles chat for logget-ind brugere. Log ind (eller opret en lokal profil) for at skrive med de andre.</p>
          <button type="button" className="gold-action" onClick={onOpenAuth}>Log ind for at chatte</button>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog title="Fælles chat" onClose={onClose} wide>
      <div className="chat-panel">
        {error && <div className="chat-error">{error}</div>}
        <div className="chat-list" ref={listRef}>
          {messages.length === 0 && !error && (
            <p className="chat-empty">Ingen beskeder endnu. Sig hej, eller smid et PnL-kort eller et Pine-script ind.</p>
          )}
          <ul>
            {messages.map(m => (
              <li key={m.id} className={`chat-msg ${m.userId === user.id ? 'is-mine' : ''}`}>
                <span className="chat-avatar" style={{ background: m.color }} aria-hidden>{m.username.slice(0, 1).toUpperCase()}</span>
                <div className="chat-body">
                  <div className="chat-meta">
                    <strong style={{ color: m.userId === user.id ? undefined : m.color }}>{m.username}</strong>
                    <time title={new Date(m.at).toLocaleString('da-DK')}>{timeAt(m.at)}</time>
                  </div>
                  {m.text && <p className="chat-text">{m.text}</p>}
                  {m.card && <ChatCardView card={m.card} />}
                  {m.file && (
                    <div className="chat-file">
                      <span className="chat-file-chip">
                        <FileText size={13} />
                        <span>{m.file.name}</span>
                        <small>{(m.file.text.length / 1024).toFixed(1)} KB</small>
                      </span>
                      <button type="button" className="chat-file-act" aria-label="Vis filens indhold"
                        onClick={() => setExpandedFile(expandedFile === m.id ? null : m.id)}>
                        <Eye size={14} />
                      </button>
                      <button type="button" className="chat-file-act" aria-label="Download fil" onClick={() => download(m.file!)}>
                        <Download size={14} />
                      </button>
                      {expandedFile === m.id && <pre className="chat-file-preview">{m.file.text}</pre>}
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>

        {(pendingFile || pendingCard) && (
          <div className="chat-attachments">
            {pendingFile && (
              <span className="chat-attach-chip">
                <FileText size={13} /> {pendingFile.name}
                <button type="button" aria-label="Fjern vedhæftning" onClick={() => setPendingFile(null)}><X size={12} /></button>
              </span>
            )}
            {pendingCard && (
              <span className="chat-attach-chip">
                <Sparkles size={13} /> PnL-kort: {pendingCard.base}/{pendingCard.quote}
                <button type="button" aria-label="Fjern PnL-kort" onClick={() => setPendingCard(null)}><X size={12} /></button>
              </span>
            )}
          </div>
        )}

        <div className="chat-composer">
          <div className="chat-composer-tools">
            <button type="button" onClick={() => fileInputRef.current?.click()} title="Vedhæft tekstfil (f.eks. Pine-script)">
              <Paperclip size={15} /><span>Fil</span>
            </button>
            <button type="button" onClick={attachPine} title="Vedhæft din gemte Pine-script fra Pine-fanen">
              <FileText size={15} /><span>Mit script</span>
            </button>
            <button type="button" onClick={() => setCardPicker(v => !v)} aria-expanded={cardPicker}
              title="Vedhæft et PnL-kort fra din konto">
              <Sparkles size={15} /><span>PnL-kort</span>
            </button>
            <input ref={fileInputRef} type="file" accept=".pine,.txt,.text,.md,text/plain" className="hidden"
              onChange={e => { void onPickFile(e.target.files?.[0]); e.target.value = ''; }} />
            {cardPicker && (
              <div className="chat-card-picker pop-menu">
                {cardOptions.length === 0 && <p className="chat-empty">Ingen positioner eller handler at dele.</p>}
                {cardOptions.map(opt => (
                  <button key={opt.key} type="button" onClick={() => { setPendingCard(opt.card); setPendingFile(null); setCardPicker(false); }}>
                    <span>{opt.label}</span><small>{opt.sub}</small>
                  </button>
                ))}
              </div>
            )}
          </div>
          <textarea
            rows={2}
            value={draft}
            maxLength={MAX_TEXT}
            placeholder={notice || 'Skriv en besked… (Enter sender, Shift+Enter nyt linje)'}
            onChange={e => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            aria-label="Chatbesked"
          />
          <button type="button" className="chat-send" onClick={() => void send()} disabled={sending || (!draft.trim() && !pendingFile && !pendingCard)}
            title="Send besked" aria-label="Send besked">
            <Send size={16} />
          </button>
        </div>
      </div>
    </Dialog>
  );
}