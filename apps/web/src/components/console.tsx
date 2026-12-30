'use client';

import { ArrowLeftRight, ChevronDown, LogOut, MessagesSquare, Search, Send } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { HANDOFF_LABEL } from '@nexo/agent/src/trace.ts';
import { isOpen } from '@nexo/domain/src/types.ts';
import { api, firstName, initials, time } from '@/lib/format.ts';
import type { Conversation, ConversationSummary, Message, SessionUser, TicketView } from '@/lib/types.ts';
import { DraftCard, StatusBadge, TicketCard } from './cards.tsx';
import { DecisionPanel, StepChips } from './decision.tsx';
import { logout } from './employee-shell.tsx';
import { Logo } from './logo.tsx';
import { RichText } from './rich-text.tsx';

type Filter = 'todas' | 'para_voce' | 'agent' | 'minhas';

interface Detail {
  conversation: Conversation;
  messages: Message[];
  /** null quando o sistema de chamados não respondeu. */
  tickets: TicketView[] | null;
}

function stateTag(c: Conversation, analystId: string): { text: string; tone: string } {
  if (c.status === 'waiting') {
    if (c.handoff?.reason === 'inseguranca' && c.handoff.confidence !== null) {
      return { text: `Agent pediu ajuda · confiança ${Math.round(c.handoff.confidence * 100)}%`, tone: 'bg-amber-50 text-amber-800' };
    }
    return { text: `Transferida${c.handoff?.ticketId ? ` · ${c.handoff.ticketId}` : ''}`, tone: 'bg-red-50 text-red-700' };
  }
  if (c.status === 'analyst') {
    return c.analystId === analystId
      ? { text: 'Você está atendendo', tone: 'bg-emerald-50 text-emerald-700' }
      : { text: `Com ${c.analystName}`, tone: 'bg-slate-100 text-slate-600' };
  }
  if (c.status === 'closed') return { text: c.analystName ? 'Encerrada' : 'Encerrada com o agent', tone: 'bg-slate-100 text-slate-500' };
  return { text: 'Agent atendendo', tone: 'bg-brand-50 text-brand-700' };
}

function matches(filter: Filter, c: Conversation, analystId: string): boolean {
  if (filter === 'para_voce') return c.status === 'waiting';
  if (filter === 'agent') return c.status === 'agent';
  if (filter === 'minhas') return c.status === 'analyst' && c.analystId === analystId;
  return true;
}

function HistoryMessage({ message }: { message: Message }) {
  const [open, setOpen] = useState(false);
  if (message.role === 'system') {
    return (
      <p className="flex items-center justify-center gap-2 text-xs text-muted">
        <ArrowLeftRight className="h-3.5 w-3.5" /> {message.text} · {time(message.createdAt)}
      </p>
    );
  }
  if (message.role === 'user') {
    return (
      <div className="max-w-[75%]">
        <p className="w-fit whitespace-pre-wrap rounded-2xl rounded-bl-md border border-line bg-white px-4 py-2.5 text-sm">{message.text}</p>
        <p className="mt-1 text-[11px] text-muted">{message.author} · {time(message.createdAt)}</p>
      </div>
    );
  }
  const human = message.role === 'analyst';
  const trace = message.trace;
  return (
    <div className="ml-auto flex w-full max-w-[75%] flex-col items-end">
      <div className={`w-fit max-w-full space-y-3 rounded-2xl rounded-br-md px-4 py-2.5 text-sm ${human ? 'bg-emerald-50' : 'bg-brand-50'}`}>
        <p className="whitespace-pre-wrap"><RichText text={message.text} /></p>
        {message.attachments.map((attachment, index) => {
          if (attachment.kind === 'ticket') return <TicketCard key={index} ticket={attachment.ticket} compact />;
          if (attachment.kind === 'draft') {
            const noop = () => undefined;
            return <DraftCard key={index} draft={attachment.draft} busy={false} readOnly onConfirm={noop} onEdit={noop} onCancel={noop} />;
          }
          if (attachment.kind === 'options') return <p key={index} className="text-xs text-muted">{attachment.question} ({attachment.options.join(' / ')})</p>;
          return <p key={index} className="font-mono text-xs text-muted">{attachment.tickets.map((t) => t.id).join(', ')}</p>;
        })}
      </div>
      <div className="mt-1 flex flex-wrap items-center justify-end gap-x-2.5 gap-y-1 text-[11px] text-muted">
        {trace && <StepChips steps={trace.steps} />}
        {trace && (
          <button onClick={() => setOpen((v) => !v)} aria-expanded={open} className="inline-flex items-center gap-0.5 font-medium text-brand-600 hover:underline">
            {trace.decision ? `Decisão · ${Math.round(trace.decision.confidence * 100)}%` : 'Decisão'}
            <ChevronDown className={`h-3 w-3 transition ${open ? 'rotate-180' : ''}`} />
          </button>
        )}
        <span>{human ? message.author : 'Nexo Assist IA'} · {time(message.createdAt)}</span>
      </div>
      {open && trace && <div className="w-full"><DecisionPanel trace={trace} /></div>}
    </div>
  );
}

function TicketsPanel({ detail }: { detail: Detail }) {
  const { conversation, tickets, messages } = detail;
  const [showAll, setShowAll] = useState(false);
  const name = firstName(conversation.employeeName);

  // "Desta conversa": o chamado da transferência ou o último que apareceu no chat.
  const fromChat = messages.flatMap((m) => m.attachments).filter((a) => a.kind === 'ticket').at(-1);
  const currentId = conversation.handoff?.ticketId ?? (fromChat?.kind === 'ticket' ? fromChat.ticket.id : null);
  const current = tickets?.find((t) => t.id === currentId) ?? null;
  const others = (tickets ?? []).filter((t) => t.id !== current?.id);
  const visible = showAll ? others : others.filter((t) => isOpen(t.status)).slice(0, 4);
  const open = (tickets ?? []).filter((t) => isOpen(t.status)).length;

  return (
    <aside className="hidden w-80 shrink-0 overflow-y-auto border-l border-line bg-white p-5 xl:block" aria-label={`Chamados de ${name}`}>
      <h2 className="text-sm font-semibold">Chamados de {name}</h2>
      {tickets === null ? (
        <p role="alert" className="mt-3 rounded-lg bg-amber-50 p-3 text-xs text-amber-800">O sistema de chamados não respondeu. A lista volta sozinha quando ele estiver no ar.</p>
      ) : (
        <>
          <p className="mt-0.5 text-xs text-muted">{open} {open === 1 ? 'aberto' : 'abertos'} · {tickets.length - open} {tickets.length - open === 1 ? 'encerrado' : 'encerrados'}</p>
          {conversation.handoff && (
            <section className="mt-5">
              <h3 className="text-[11px] font-medium uppercase tracking-wide text-muted">Resumo do agent</h3>
              <div className="mt-2 rounded-xl bg-amber-50 p-3 text-xs leading-relaxed text-amber-900">
                <p className="font-semibold">{HANDOFF_LABEL[conversation.handoff.reason]}</p>
                <p className="mt-1">{conversation.handoff.summary}</p>
              </div>
            </section>
          )}
          {current && (
            <section className="mt-5">
              <h3 className="text-[11px] font-medium uppercase tracking-wide text-muted">Desta conversa</h3>
              <div className="mt-2"><TicketCard ticket={current} /></div>
              {conversation.status === 'analyst' && <p className="mt-2 text-xs text-emerald-700">Em atendimento · assumido por {conversation.analystName}</p>}
            </section>
          )}
          <section className="mt-5">
            <h3 className="text-[11px] font-medium uppercase tracking-wide text-muted">{current ? 'Outros chamados' : 'Chamados'}</h3>
            <ul className="mt-2 divide-y divide-line rounded-xl border border-line">
              {visible.map((ticket) => (
                <li key={ticket.id} className="p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] text-muted">{ticket.id}</span>
                    <StatusBadge ticket={ticket} />
                  </div>
                  <p className="mt-1 text-xs font-medium">{ticket.title}</p>
                  {ticket.overdue && <p className="mt-0.5 text-[11px] font-medium text-amber-700">Prazo vencido</p>}
                </li>
              ))}
              {visible.length === 0 && <li className="p-3 text-xs text-muted">Nenhum outro chamado{showAll ? '' : ' aberto'}.</li>}
            </ul>
            {others.length > visible.length || showAll ? (
              <button onClick={() => setShowAll((v) => !v)} className="mt-3 w-full rounded-lg border border-line px-3 py-2 text-xs font-medium hover:bg-surface">
                {showAll ? 'Ver só os abertos' : `Ver todos os chamados de ${name}`}
              </button>
            ) : null}
          </section>
        </>
      )}
    </aside>
  );
}

export function Console({ analyst }: { analyst: SessionUser }) {
  const [list, setList] = useState<ConversationSummary[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [filter, setFilter] = useState<Filter>('todas');
  const [query, setQuery] = useState('');
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  const selectedRef = useRef<string | null>(null);
  selectedRef.current = selected;

  const loadList = useCallback(async () => {
    try {
      const { conversations } = await api<{ conversations: ConversationSummary[] }>('/api/console/conversations');
      setList(conversations);
      setOffline(false);
    } catch {
      setOffline(true);
    }
  }, []);

  const loadDetail = useCallback(async (id: string) => {
    try {
      const fresh = await api<Detail>(`/api/console/conversations/${id}`);
      // A pessoa pode ter trocado de conversa enquanto esta resposta vinha.
      if (selectedRef.current === id) setDetail(fresh);
    } catch (caught) {
      if (selectedRef.current === id) setError(caught instanceof Error ? caught.message : 'Não foi possível abrir a conversa.');
    }
  }, []);

  useEffect(() => {
    void loadList();
    const timer = setInterval(() => {
      void loadList();
      if (selectedRef.current) void loadDetail(selectedRef.current);
    }, 3000);
    return () => clearInterval(timer);
  }, [loadList, loadDetail]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' });
  }, [detail?.conversation.id, detail?.messages.length]);

  function open(id: string) {
    setSelected(id);
    setDetail(null);
    setError(null);
    setInput('');
    selectedRef.current = id;
    void loadDetail(id);
  }

  async function act(action: 'take' | 'return' | 'close') {
    if (!selected) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/api/console/conversations/${selected}/${action}`, { method: 'POST' });
      await Promise.all([loadDetail(selected), loadList()]);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Não foi possível concluir.');
    } finally {
      setBusy(false);
    }
  }

  async function reply(event: FormEvent) {
    event.preventDefault();
    const text = input.trim();
    if (!selected || !text || busy) return;
    setBusy(true);
    setError(null);
    try {
      await api(`/api/console/conversations/${selected}/message`, { method: 'POST', body: JSON.stringify({ text }) });
      setInput('');
      await loadDetail(selected);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Não foi possível enviar.');
    } finally {
      setBusy(false);
    }
  }

  const count = (f: Filter) => (list ?? []).filter((c) => matches(f, c, analyst.id)).length;
  const filters: Array<[Filter, string]> = [
    ['todas', 'Todas'],
    ['para_voce', `Para você ${count('para_voce')}`],
    ['agent', `Com o agent ${count('agent')}`],
    ['minhas', `Minhas ${count('minhas')}`],
  ];

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (list ?? [])
      .filter((c) => matches(filter, c, analyst.id))
      .filter((c) => !needle || [c.employeeName, c.preview, c.handoff?.ticketId ?? ''].some((text) => text.toLowerCase().includes(needle)));
  }, [list, filter, query, analyst.id]);

  const conversation = detail?.conversation ?? null;
  const mine = conversation?.status === 'analyst' && conversation.analystId === analyst.id;
  const name = conversation ? firstName(conversation.employeeName) : '';

  return (
    <div className="flex h-screen">
      <nav className="flex w-16 shrink-0 flex-col items-center justify-between bg-navy-900 py-4" aria-label="Principal">
        <div className="flex flex-col items-center gap-6">
          <Logo compact />
          <span className="relative grid h-10 w-10 place-items-center rounded-lg bg-white/10 text-white" title="Conversas">
            <MessagesSquare className="h-5 w-5" />
            {count('para_voce') > 0 && <span className="absolute -right-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-red-500 px-1 text-[10px] font-semibold">{count('para_voce')}</span>}
          </span>
        </div>
        <div className="flex flex-col items-center gap-3">
          <span className="grid h-9 w-9 place-items-center rounded-full bg-emerald-100 text-xs font-semibold text-emerald-800" title={`${analyst.name} · ${analyst.team}`}>{initials(analyst.name)}</span>
          <button onClick={logout} aria-label="Sair" className="rounded-lg p-2 text-white/60 hover:bg-white/10 hover:text-white"><LogOut className="h-4 w-4" /></button>
        </div>
      </nav>

      <section className="flex w-80 shrink-0 flex-col border-r border-line bg-white" aria-label="Conversas">
        <div className="px-4 pb-3 pt-4">
          <div className="flex items-center justify-between">
            <h1 className="text-lg font-semibold tracking-tight">Conversas</h1>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> Disponível</span>
          </div>
          <label className="relative mt-3 block">
            <span className="sr-only">Pesquisar</span>
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Pesquisar conversa ou chamado" className="w-full rounded-lg border border-line bg-surface py-2 pl-9 pr-3 text-sm focus:border-brand-500 focus:outline-none" />
          </label>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {filters.map(([value, label]) => (
              <button key={value} onClick={() => setFilter(value)} aria-pressed={filter === value}
                className={`rounded-full px-2.5 py-1 text-xs font-medium ${filter === value ? 'bg-navy-900 text-white' : 'bg-surface text-muted hover:text-ink'}`}>
                {label}
              </button>
            ))}
          </div>
        </div>
        {offline && <p role="alert" className="mx-4 mb-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">Sem conexão com o servidor. Tentando de novo…</p>}
        <ul className="flex-1 overflow-y-auto border-t border-line">
          {list === null && !offline && <li className="p-4 text-sm text-muted">Carregando…</li>}
          {list !== null && shown.length === 0 && <li className="p-4 text-sm text-muted">Nenhuma conversa aqui.</li>}
          {shown.map((c) => {
            const tag = stateTag(c, analyst.id);
            return (
              <li key={c.id}>
                <button onClick={() => open(c.id)} aria-current={selected === c.id} className={`flex w-full gap-3 border-b border-line px-4 py-3 text-left ${selected === c.id ? 'bg-brand-50' : 'hover:bg-surface'}`}>
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand-100 text-xs font-semibold text-brand-700">{initials(c.employeeName)}</span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="truncate text-sm font-medium">{c.employeeName}</span>
                      <span className="shrink-0 text-[11px] tabular-nums text-muted">{time(c.lastAt)}</span>
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-muted">{c.preview}</span>
                    <span className={`mt-1.5 inline-block rounded-full px-2 py-0.5 text-[11px] font-medium ${tag.tone}`}>{tag.text}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <main className="flex min-w-0 flex-1 flex-col">
        {!selected && (
          <div className="grid flex-1 place-items-center p-8 text-center text-sm text-muted">
            <p>Escolha uma conversa na lista.<br />As que esperam atendente estão em "Para você".</p>
          </div>
        )}
        {selected && !detail && <div className="grid flex-1 place-items-center text-sm text-muted">{error ?? 'Abrindo a conversa…'}</div>}
        {detail && conversation && (
          <>
            <header className="flex min-h-16 shrink-0 items-center justify-between gap-4 border-b border-line bg-white px-5 py-2.5">
              <div className="min-w-0">
                <h2 className="truncate text-sm font-semibold">{conversation.employeeName}</h2>
                <p className="truncate text-xs text-muted">{conversation.employeeDepartment}{conversation.handoff?.ticketId && ` · ${conversation.handoff.ticketId}`}</p>
              </div>
              {mine ? (
                <div className="flex shrink-0 gap-2">
                  <button onClick={() => void act('return')} disabled={busy} className="rounded-lg border border-line px-3 py-1.5 text-sm font-medium hover:bg-surface disabled:opacity-50">Devolver ao agent</button>
                  <button onClick={() => void act('close')} disabled={busy} className="rounded-lg bg-red-50 px-3 py-1.5 text-sm font-medium text-red-700 hover:bg-red-100 disabled:opacity-50">Encerrar atendimento</button>
                </div>
              ) : (
                <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${conversation.status === 'waiting' ? 'bg-amber-50 text-amber-800' : stateTag(conversation, analyst.id).tone}`}>
                  {conversation.status === 'waiting' ? 'Aguardando atendente' : stateTag(conversation, analyst.id).text}
                </span>
              )}
            </header>
            <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
              {detail.messages.map((message) => <HistoryMessage key={message.id} message={message} />)}
              <div ref={bottom} />
            </div>
            <footer className="border-t border-line bg-white px-5 py-3">
              {error && <p role="alert" className="mb-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
              {(conversation.status === 'waiting' || conversation.status === 'agent') && (
                <div className={`mb-3 flex items-center justify-between gap-4 rounded-xl px-4 py-3 ${conversation.status === 'waiting' ? 'bg-amber-50' : 'bg-surface'}`}>
                  <div className="text-sm">
                    <p className="font-semibold">{conversation.status === 'waiting' ? `${name} espera um atendente` : `O agent está atendendo ${name}`}</p>
                    <p className="text-xs text-muted">{conversation.status === 'waiting' ? 'Agent pausado até você assumir ou devolver' : 'Assumir pausa o agent nesta conversa'}</p>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    {conversation.status === 'waiting' && <button onClick={() => void act('return')} disabled={busy} className="rounded-lg border border-line bg-white px-3 py-2 text-sm font-medium hover:bg-surface disabled:opacity-50">Devolver ao agent</button>}
                    <button onClick={() => void act('take')} disabled={busy} className="rounded-lg bg-brand-500 px-3.5 py-2 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50">Assumir atendimento</button>
                  </div>
                </div>
              )}
              <form onSubmit={reply} className="flex gap-2">
                <label htmlFor="reply" className="sr-only">Resposta</label>
                <input id="reply" value={input} onChange={(e) => setInput(e.target.value)} disabled={!mine} maxLength={2000} autoComplete="off"
                  placeholder={mine ? `Responder para ${name}…` : conversation.status === 'closed' ? 'Atendimento encerrado' : 'Assuma o atendimento para responder'}
                  className="h-11 flex-1 rounded-xl border border-line px-4 text-sm focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100 disabled:bg-surface" />
                <button type="submit" disabled={!mine || busy || !input.trim()} aria-label="Enviar" className="grid h-11 w-11 place-items-center rounded-xl bg-brand-500 text-white hover:bg-brand-600 disabled:opacity-40"><Send className="h-4 w-4" /></button>
              </form>
            </footer>
          </>
        )}
      </main>
      {detail && <TicketsPanel key={detail.conversation.id} detail={detail} />}
    </div>
  );
}
