'use client';

import { useState } from 'react';
import type { ReactNode } from 'react';
import { AFFECTED_LABEL } from '@nexo/domain/src/types.ts';
import { ago, dateTime, shortDate } from '@/lib/format.ts';
import type { Draft, TicketView } from '@/lib/types.ts';

const STATUS_TONE: Record<TicketView['status'], string> = {
  aberto: 'bg-brand-50 text-brand-700',
  em_andamento: 'bg-sky-50 text-sky-700',
  aguardando_analista: 'bg-amber-50 text-amber-800',
  aprovado: 'bg-emerald-50 text-emerald-700',
  resolvido: 'bg-slate-100 text-slate-600',
  cancelado: 'bg-slate-100 text-slate-500',
};

export function StatusBadge({ ticket }: { ticket: Pick<TicketView, 'status' | 'statusLabel'> }) {
  return <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ${STATUS_TONE[ticket.status]}`}>{ticket.statusLabel}</span>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-[11px] font-medium uppercase tracking-wide text-muted">{label}</dt>
      <dd className="mt-0.5 text-sm">{children}</dd>
    </div>
  );
}

export function TicketCard({ ticket, compact = false }: { ticket: TicketView; compact?: boolean }) {
  return (
    <article className="rounded-xl border border-line bg-white p-4">
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-mono text-xs text-muted">{ticket.id}</p>
          <h4 className="mt-0.5 text-sm font-semibold">{ticket.title}</h4>
        </div>
        <StatusBadge ticket={ticket} />
      </header>
      {!compact && <p className="mt-2 text-sm text-muted">{ticket.description}</p>}
      <dl className="mt-3 grid grid-cols-2 gap-3 border-t border-line pt-3">
        <Field label="Categoria">{ticket.category}</Field>
        <Field label="Prioridade">{ticket.priority}</Field>
        <Field label="Aberto em">{dateTime(ticket.createdAt)}</Field>
        <Field label="Última atualização">
          <span className={ticket.overdue ? 'font-medium text-amber-700' : ''}>
            {ago(ticket.updatedAt)}
            {ticket.overdue && ' · prazo vencido'}
          </span>
        </Field>
      </dl>
    </article>
  );
}

export function TicketPicker({ tickets, disabled, onPick }: { tickets: TicketView[]; disabled: boolean; onPick: (ticket: TicketView) => void }) {
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <fieldset disabled={disabled} className="overflow-hidden rounded-xl border border-line bg-white">
      <legend className="sr-only">Escolha um chamado</legend>
      {tickets.map((ticket) => (
        <label key={ticket.id} className={`flex cursor-pointer items-center gap-3 border-b border-line px-4 py-3 last:border-b-0 ${disabled ? 'cursor-default opacity-70' : 'hover:bg-surface'} ${selected === ticket.id ? 'bg-brand-50' : ''}`}>
          <input type="radio" name={`pick-${tickets[0]?.id}`} className="h-4 w-4 accent-brand-500" checked={selected === ticket.id}
            onChange={() => { setSelected(ticket.id); onPick(ticket); }} />
          <span className="min-w-0 flex-1">
            <span className="block font-mono text-xs text-muted">{ticket.id}</span>
            <span className="block truncate text-sm font-medium">{ticket.title}</span>
          </span>
          <StatusBadge ticket={ticket} />
          <span className="hidden w-14 text-right text-xs text-muted sm:block">{shortDate(ticket.createdAt)}</span>
        </label>
      ))}
    </fieldset>
  );
}

const DRAFT_TITLE: Record<Draft['action'], string> = { criar: 'Novo chamado', atualizar: 'Atualização de chamado', reabrir: 'Reabertura de chamado' };

export function DraftCard({ draft, busy, canAct = false, readOnly = false, onConfirm, onEdit, onCancel }: {
  draft: Draft; busy: boolean; canAct?: boolean; readOnly?: boolean; onConfirm: () => void; onEdit: () => void; onCancel: () => void;
}) {
  const badge =
    draft.status === 'pendente' ? ['Aguardando confirmação', 'bg-amber-50 text-amber-800']
    : draft.status === 'confirmado' ? [draft.resultTicketId ? `Gravado · ${draft.resultTicketId}` : 'Confirmado', 'bg-emerald-50 text-emerald-700']
    : ['Cancelado', 'bg-slate-100 text-slate-500'];
  return (
    <article className="rounded-xl border border-line bg-white p-4">
      <header className="flex items-center justify-between gap-3">
        <p className="text-xs font-medium text-muted">
          {DRAFT_TITLE[draft.action]} · Rascunho {draft.id}
          {draft.ticketId && ` · ${draft.ticketId}`}
        </p>
        <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ${badge[1]}`}>{badge[0]}</span>
      </header>
      <h4 className="mt-2 text-sm font-semibold">{draft.title}</h4>
      <p className="mt-1 text-sm text-muted">{draft.action === 'criar' ? draft.description : draft.updateText}</p>
      <dl className="mt-3 grid grid-cols-3 gap-3 border-t border-line pt-3">
        <Field label="Categoria">{draft.category}</Field>
        <Field label="Prioridade">{draft.priority}{draft.action !== 'atualizar' && ` · resposta até ${draft.dueText}`}</Field>
        <Field label="Afetados">{AFFECTED_LABEL[draft.affected]}</Field>
      </dl>
      {draft.status === 'pendente' && !readOnly && (
        <div className="mt-4 flex flex-wrap gap-2">
          <button onClick={onConfirm} disabled={busy || !canAct} className="rounded-lg bg-brand-500 px-3.5 py-2 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50">
            {busy ? 'Gravando…' : 'Confirmar'}
          </button>
          <button onClick={onEdit} disabled={busy || !canAct} className="rounded-lg border border-line px-3.5 py-2 text-sm font-medium hover:bg-surface disabled:opacity-50">Editar</button>
          <button onClick={onCancel} disabled={busy || !canAct} className="rounded-lg px-3.5 py-2 text-sm font-medium text-muted hover:bg-surface disabled:opacity-50">Cancelar</button>
        </div>
      )}
    </article>
  );
}

export function QuickOptions({ question, options, disabled, onPick }: { question: string; options: string[]; disabled: boolean; onPick: (option: string) => void }) {
  return (
    <div>
      <p className="text-sm font-semibold">{question}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {options.map((option) => (
          <button key={option} disabled={disabled} onClick={() => onPick(option)}
            className="rounded-full border border-brand-200 bg-white px-3.5 py-1.5 text-sm font-medium text-brand-700 hover:bg-brand-50 disabled:border-line disabled:text-muted disabled:hover:bg-white">
            {option}
          </button>
        ))}
      </div>
    </div>
  );
}
