'use client';

import { ChevronDown, Headset, Send } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent, ReactNode } from 'react';
import { api, firstName, time } from '@/lib/format.ts';
import type { Attachment, Conversation, ConversationPayload, Decision, Message, SessionUser, Step, TurnEvent } from '@/lib/types.ts';
import { DraftCard, QuickOptions, TicketCard, TicketPicker } from './cards.tsx';
import { DecisionPanel, StepChips } from './decision.tsx';
import { EmployeeShell } from './employee-shell.tsx';
import { RichText } from './rich-text.tsx';

/** Resposta em construção: o que já chegou pelo stream antes de a mensagem ser gravada. */
interface Pending {
  activity: string | null;
  steps: Step[];
  decision: Decision | null;
  text: string;
}

type StreamEvent =
  | TurnEvent
  | { type: 'user'; message: Message }
  | { type: 'done'; agentMessage: Message | null; conversation: Conversation }
  | { type: 'error'; code: string; message: string };

const SUGGESTIONS = ['Como estão meus chamados?', 'Minha VPN não conecta', 'Preciso de acesso a uma pasta', 'Qual o horário do service desk?'];

function AgentHeader({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className="text-xs font-semibold text-ink">Nexo Assist</span>
      {children}
    </div>
  );
}

function AgentMessage({ message, interactive, sending, busyDraft, onSend, onDraft }: {
  message: Message; interactive: boolean; sending: boolean; busyDraft: string | null; onSend: (text: string) => void; onDraft: (id: string, action: 'confirm' | 'cancel') => void;
}) {
  const [open, setOpen] = useState(false);
  const trace = message.trace;
  return (
    <div className="max-w-[640px]">
      <AgentHeader>
        {trace && <StepChips steps={trace.steps} />}
        {trace && (
          <button onClick={() => setOpen((v) => !v)} aria-expanded={open} className="inline-flex items-center gap-0.5 text-xs font-medium text-brand-600 hover:underline">
            {open ? 'Ocultar decisão' : 'Ver decisão'}
            <ChevronDown className={`h-3.5 w-3.5 transition ${open ? 'rotate-180' : ''}`} />
          </button>
        )}
      </AgentHeader>
      {open && trace && <DecisionPanel trace={trace} />}
      <div className="mt-2 space-y-3">
        {message.text && <p className="text-[15px] leading-relaxed"><RichText text={message.text} /></p>}
        {message.attachments.map((attachment: Attachment, index) => {
          if (attachment.kind === 'ticket') return <TicketCard key={index} ticket={attachment.ticket} />;
          if (attachment.kind === 'ticket_list') {
            return <TicketPicker key={index} tickets={attachment.tickets} disabled={!interactive} onPick={(ticket) => onSend(`Quero saber do ${ticket.id}`)} />;
          }
          if (attachment.kind === 'draft') {
            return (
              <DraftCard key={index} draft={attachment.draft} busy={busyDraft === attachment.draft.id} canAct={busyDraft === null && !sending}
                onConfirm={() => onDraft(attachment.draft.id, 'confirm')}
                onCancel={() => onDraft(attachment.draft.id, 'cancel')}
                onEdit={() => onSend('Quero corrigir o rascunho antes de criar.')} />
            );
          }
          return <QuickOptions key={index} question={attachment.question} options={attachment.options} disabled={!interactive} onPick={onSend} />;
        })}
      </div>
    </div>
  );
}

function SystemLine({ text, at }: { text: string; at: string }) {
  return (
    <p className="flex items-center gap-3 text-xs text-muted">
      <span className="h-px flex-1 bg-line" />
      <span>{text} · {time(at)}</span>
      <span className="h-px flex-1 bg-line" />
    </p>
  );
}

export function Chat({ user }: { user: SessionUser }) {
  const [data, setData] = useState<ConversationPayload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [sending, setSending] = useState(false);
  const [busyDraft, setBusyDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const bottom = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  /** Muda a cada envio ou confirmação, para descartar uma consulta que já estava a caminho. */
  const revision = useRef(0);

  const load = useCallback(async () => {
    try {
      setData(await api<ConversationPayload>('/api/conversation'));
      setLoadError(null);
    } catch (caught) {
      setLoadError(caught instanceof Error ? caught.message : 'Não foi possível carregar a conversa.');
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const conversation = data?.conversation ?? null;
  const withHuman = conversation?.status === 'waiting' || conversation?.status === 'analyst';
  const ended = conversation?.status === 'closed';
  const conversationId = conversation?.id;

  // Com analista não há stream: a tela busca as mensagens novas. Com o agent, consulta mais
  // devagar, só para perceber quando um analista assume por conta própria.
  useEffect(() => {
    if (!conversationId || ended || sending) return;
    const timer = setInterval(async () => {
      const before = revision.current;
      try {
        const fresh = await api<ConversationPayload>(`/api/conversation?id=${conversationId}`);
        if (revision.current === before) setData(fresh);
      } catch {
        // tenta de novo no próximo ciclo
      }
    }, withHuman ? 3000 : 10000);
    return () => clearInterval(timer);
  }, [conversationId, withHuman, ended, sending]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [data?.messages.length, pending?.text, pending?.steps.length, pending?.activity]);

  const appendMessage = (message: Message, updated?: Conversation | null) =>
    setData((current) => current && { ...current, conversation: updated ?? current.conversation, messages: [...current.messages.filter((m) => m.id !== message.id), message] });

  async function send(raw: string) {
    const text = raw.trim();
    if (!text || sending || !conversation) return;
    revision.current += 1;
    setSending(true);
    setError(null);
    setInput('');
    setPending(conversation.status === 'agent' ? { activity: 'lendo sua mensagem', steps: [], decision: null, text: '' } : null);
    const id = conversation.id;
    try {
      const response = await fetch('/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ conversationId: id, text }) });
      if (response.status === 401) { window.location.href = '/login'; return; }
      if (!response.ok || !response.body) {
        const body = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? 'Não consegui enviar. Tente de novo.');
      }
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        const frames = buffer.split('\n\n');
        buffer = frames.pop() ?? '';
        for (const frame of frames) {
          if (!frame.startsWith('data: ')) continue;
          const event = JSON.parse(frame.slice(6)) as StreamEvent;
          if (event.type === 'user') {
            appendMessage(event.message);
            setData((current) => current && { ...current, conversation: { ...current.conversation, userMessages: current.conversation.userMessages + 1 } });
          } else if (event.type === 'activity') setPending((p) => p && { ...p, activity: event.label });
          else if (event.type === 'step') setPending((p) => p && { ...p, steps: [...p.steps, event.step], activity: null });
          else if (event.type === 'decision') setPending((p) => p && { ...p, decision: event.decision });
          else if (event.type === 'text-reset') setPending((p) => p && { ...p, text: '' });
          else if (event.type === 'delta') setPending((p) => p && { ...p, text: p.text + event.text, activity: null });
          else if (event.type === 'done') {
            if (event.agentMessage) appendMessage(event.agentMessage, event.conversation);
            else setData((current) => current && { ...current, conversation: event.conversation });
          } else if (event.type === 'error') {
            setError(event.message);
            if (event.code === 'limite' || event.code === 'encerrada') setInput(text);
          }
        }
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Não consegui enviar. Tente de novo.');
      setInput(text);
    } finally {
      // Um rascunho novo cancela o anterior, e a confirmação por escrito muda o card: busca o estado atual.
      await api<ConversationPayload>(`/api/conversation?id=${id}`).then(setData).catch(() => undefined);
      setPending(null);
      setSending(false);
      field.current?.focus();
    }
  }

  async function draftAction(id: string, action: 'confirm' | 'cancel') {
    revision.current += 1;
    setBusyDraft(id);
    setError(null);
    try {
      await api<{ message: Message }>(`/api/drafts/${id}/${action}`, { method: 'POST' });
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Não foi possível concluir.');
    } finally {
      setBusyDraft(null);
    }
  }

  async function newConversation() {
    setError(null);
    try {
      revision.current += 1;
      setData(await api<ConversationPayload>('/api/conversation', { method: 'POST' }));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Não foi possível começar outra conversa.');
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void send(input);
    }
  }

  const used = conversation?.userMessages ?? 0;
  const limit = data?.limit ?? 30;
  const limitReached = used >= limit;
  const lastAgentId = data?.messages.filter((m) => m.role === 'agent').at(-1)?.id;
  const lastIsAgent = data?.messages.at(-1)?.role === 'agent';

  const badge = ended ? (
    <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">Conversa encerrada</span>
  ) : withHuman ? (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800">
      <Headset className="h-3.5 w-3.5" />
      {conversation?.status === 'analyst' ? `Com ${firstName(conversation.analystName ?? 'analista')}` : 'Aguardando atendente'}
    </span>
  ) : (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700">
      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> Assistente online
    </span>
  );

  return (
    <EmployeeShell user={user} active="/atendimento" title="Atendimento" badge={badge}>
      <main className="flex min-h-0 flex-1 flex-col">
        <div className="flex-1 overflow-y-auto">
          <div className="mx-auto flex max-w-3xl flex-col gap-6 px-5 py-6" aria-live="polite">
            {!data && !loadError && <p className="text-sm text-muted">Carregando sua conversa…</p>}
            {loadError && (
              <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
                {loadError} <button onClick={() => void load()} className="ml-2 font-semibold underline">Tentar de novo</button>
              </div>
            )}
            {data?.modelKeyMissing && (
              <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
                A chave do modelo não está configurada no servidor, então o assistente não consegue responder. Veja o passo do <code>.env</code> no README.
              </p>
            )}
            {data && data.messages.length === 0 && (
              <section className="py-10">
                <h1 className="font-serif text-3xl tracking-tight">Oi, {firstName(user.name)}. Como posso ajudar?</h1>
                <p className="mt-2 text-sm text-muted">Conte o que está acontecendo, com suas palavras. Eu consulto seus chamados e a central de ajuda antes de responder.</p>
                <div className="mt-5 flex flex-wrap gap-2">
                  {SUGGESTIONS.map((suggestion) => (
                    <button key={suggestion} onClick={() => void send(suggestion)} disabled={sending} className="rounded-full border border-line bg-white px-3.5 py-1.5 text-sm hover:border-brand-200 hover:bg-brand-50">
                      {suggestion}
                    </button>
                  ))}
                </div>
              </section>
            )}

            {data?.messages.map((message) => {
              if (message.role === 'user') {
                return <p key={message.id} className="ml-auto max-w-[80%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-navy-900 px-4 py-2.5 text-[15px] text-white">{message.text}</p>;
              }
              if (message.role === 'system') return <SystemLine key={message.id} text={message.text} at={message.createdAt} />;
              if (message.role === 'analyst') {
                return (
                  <div key={message.id} className="max-w-[640px]">
                    <p className="text-xs font-semibold text-emerald-700">{message.author}</p>
                    <p className="mt-1.5 w-fit whitespace-pre-wrap rounded-2xl rounded-bl-md bg-emerald-50 px-4 py-2.5 text-[15px]">{message.text}</p>
                  </div>
                );
              }
              return (
                <AgentMessage key={message.id} message={message} sending={sending} busyDraft={busyDraft} onSend={(text) => void send(text)} onDraft={(id, action) => void draftAction(id, action)}
                  interactive={message.id === lastAgentId && lastIsAgent === true && !sending && conversation?.status === 'agent' && !limitReached} />
              );
            })}

            {pending && (
              <div className="max-w-[640px]">
                <AgentHeader><StepChips steps={pending.steps} activity={pending.activity} /></AgentHeader>
                {pending.text ? (
                  <p className="mt-2 text-[15px] leading-relaxed"><RichText text={pending.text} /></p>
                ) : (
                  <p className="typing mt-2 flex gap-1" aria-label="O assistente está respondendo">
                    <span className="h-2 w-2 rounded-full bg-muted" /><span className="h-2 w-2 rounded-full bg-muted" /><span className="h-2 w-2 rounded-full bg-muted" />
                  </p>
                )}
              </div>
            )}

            {conversation?.status === 'waiting' && (
              <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
                Um analista do {conversation.handoff?.team ?? 'suporte'} vai assumir esta conversa e já recebeu o resumo. Enquanto isso o assistente fica em silêncio; o que você escrever aqui chega para o analista.
              </p>
            )}
            {ended && (
              <div className="rounded-xl border border-line bg-white p-4 text-sm">
                O atendimento foi encerrado pelo analista.
                <button onClick={() => void newConversation()} className="ml-2 font-semibold text-brand-600 hover:underline">Começar outra conversa</button>
              </div>
            )}
            <div ref={bottom} />
          </div>
        </div>

        <footer className="border-t border-line bg-white">
          <div className="mx-auto max-w-3xl px-5 py-3">
            {error && <p role="alert" className="mb-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            {limitReached && !ended ? (
              <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3 text-sm">
                <span>Esta sessão chegou ao limite de {limit} mensagens. Seus chamados continuam salvos.</span>
                {conversation?.status === 'agent' && <button onClick={() => void newConversation()} className="shrink-0 rounded-lg bg-brand-500 px-3.5 py-2 font-semibold text-white hover:bg-brand-600">Nova conversa</button>}
              </div>
            ) : (
              <form onSubmit={(event: FormEvent) => { event.preventDefault(); void send(input); }} className="flex items-end gap-2">
                <label htmlFor="message" className="sr-only">Mensagem</label>
                <textarea id="message" ref={field} rows={1} value={input} maxLength={1000} disabled={!data || ended}
                  onChange={(event) => setInput(event.target.value)} onKeyDown={onKeyDown}
                  placeholder={withHuman ? 'Escreva para o analista…' : 'Escreva para o Nexo…'}
                  className="max-h-40 min-h-[44px] flex-1 resize-none rounded-xl border border-line px-4 py-2.5 text-[15px] placeholder:text-muted/70 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100 disabled:bg-surface" />
                <button type="submit" disabled={sending || !input.trim() || !data || ended} className="flex h-11 items-center gap-2 rounded-xl bg-brand-500 px-4 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50">
                  Enviar <Send className="h-4 w-4" />
                </button>
              </form>
            )}
            <p className={`mt-2 text-right text-xs tabular-nums ${used >= limit - 5 ? 'text-amber-700' : 'text-muted'}`}>{used}/{limit} mensagens nesta sessão</p>
          </div>
        </footer>
      </main>
    </EmployeeShell>
  );
}
