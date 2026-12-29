import type { Priority, Ticket } from './types.ts';
import { isOpen } from './types.ts';

/**
 * Prazos do Anexo A. O prazo vale para a primeira resposta e para cada atualização,
 * então é sempre contado a partir de `updatedAt`.
 *
 * Horário do service desk: segunda a sexta, das 8h às 18h (horário de Brasília, UTC-3 fixo).
 * Chamado crítico tem plantão 24 horas, por isso o prazo dele corre em horas corridas.
 */
const TZ_OFFSET_MS = -3 * 60 * 60 * 1000;
const OPEN_HOUR = 8;
const CLOSE_HOUR = 18;
const HOUR_MS = 60 * 60 * 1000;

export const SLA_TEXT: Record<Priority, string> = {
  Crítica: '1 hora',
  Alta: '4 horas úteis',
  Média: '3 dias úteis',
  Baixa: '5 dias úteis',
};

/** Trabalha com um Date "local" cujos campos UTC são a hora de Brasília. */
function toLocal(date: Date): Date {
  return new Date(date.getTime() + TZ_OFFSET_MS);
}
function fromLocal(local: Date): Date {
  return new Date(local.getTime() - TZ_OFFSET_MS);
}
function isWeekend(local: Date): boolean {
  const day = local.getUTCDay();
  return day === 0 || day === 6;
}
function atHour(local: Date, hour: number): Date {
  const copy = new Date(local.getTime());
  copy.setUTCHours(hour, 0, 0, 0);
  return copy;
}
function nextDay(local: Date): Date {
  const copy = atHour(local, OPEN_HOUR);
  copy.setUTCDate(copy.getUTCDate() + 1);
  return copy;
}

/** Leva um instante fora do expediente para a próxima abertura. */
function normalize(local: Date): Date {
  let cursor = new Date(local.getTime());
  if (!isWeekend(cursor) && cursor.getUTCHours() < OPEN_HOUR) cursor = atHour(cursor, OPEN_HOUR);
  if (!isWeekend(cursor) && cursor.getTime() >= atHour(cursor, CLOSE_HOUR).getTime()) cursor = nextDay(cursor);
  while (isWeekend(cursor)) cursor = nextDay(cursor);
  return cursor;
}

export function addBusinessHours(start: Date, hours: number): Date {
  let cursor = normalize(toLocal(start));
  let remaining = hours * HOUR_MS;
  while (remaining > 0) {
    const endOfDay = atHour(cursor, CLOSE_HOUR);
    const available = endOfDay.getTime() - cursor.getTime();
    if (remaining <= available) {
      cursor = new Date(cursor.getTime() + remaining);
      remaining = 0;
    } else {
      remaining -= available;
      cursor = normalize(nextDay(cursor));
    }
  }
  return fromLocal(cursor);
}

export function addBusinessDays(start: Date, days: number): Date {
  let cursor = normalize(toLocal(start));
  let remaining = days;
  while (remaining > 0) {
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    if (!isWeekend(cursor)) remaining -= 1;
  }
  return fromLocal(cursor);
}

export function dueDate(priority: Priority, from: Date): Date {
  switch (priority) {
    case 'Crítica':
      return new Date(from.getTime() + HOUR_MS);
    case 'Alta':
      return addBusinessHours(from, 4);
    case 'Média':
      return addBusinessDays(from, 3);
    case 'Baixa':
      return addBusinessDays(from, 5);
  }
}

export interface SlaStatus {
  dueAt: string;
  overdue: boolean;
  slaText: string;
}

export function slaStatus(ticket: Pick<Ticket, 'priority' | 'updatedAt' | 'status'>, now: Date = new Date()): SlaStatus {
  const due = dueDate(ticket.priority, new Date(ticket.updatedAt));
  return {
    dueAt: due.toISOString(),
    overdue: isOpen(ticket.status) && now.getTime() > due.getTime(),
    slaText: SLA_TEXT[ticket.priority],
  };
}

/** "13:43" ou "seg, 13:43", sempre no horário de Brasília. */
export function formatDue(due: Date, now: Date = new Date()): string {
  const local = toLocal(due);
  const hh = String(local.getUTCHours()).padStart(2, '0');
  const mm = String(local.getUTCMinutes()).padStart(2, '0');
  const sameDay = toLocal(now).toISOString().slice(0, 10) === local.toISOString().slice(0, 10);
  if (sameDay) return `${hh}:${mm}`;
  const dd = String(local.getUTCDate()).padStart(2, '0');
  const mo = String(local.getUTCMonth() + 1).padStart(2, '0');
  return `${dd}/${mo} às ${hh}:${mm}`;
}

export function daysSince(iso: string, now: Date = new Date()): number {
  return Math.floor((now.getTime() - new Date(iso).getTime()) / (24 * HOUR_MS));
}
