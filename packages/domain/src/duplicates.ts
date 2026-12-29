import type { Category, Ticket } from './types.ts';
import { isOpen } from './types.ts';

const STOPWORDS = new Set([
  'a', 'o', 'as', 'os', 'de', 'da', 'do', 'das', 'dos', 'e', 'em', 'no', 'na', 'nos', 'nas', 'um', 'uma',
  'para', 'por', 'com', 'sem', 'que', 'meu', 'minha', 'nao', 'ao', 'se', 'esta', 'está', 'desde', 'apos',
]);

export function tokens(text: string): Set<string> {
  const normalized = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9 ]/g, ' ');
  return new Set(normalized.split(/\s+/).filter((word) => word.length > 1 && !STOPWORDS.has(word)));
}

/** Parte das palavras do texto menor que também aparece no outro (0 a 1). */
export function similarity(a: string, b: string): number {
  const ta = tokens(a);
  const tb = tokens(b);
  if (ta.size === 0 || tb.size === 0) return 0;
  let shared = 0;
  for (const word of ta) if (tb.has(word)) shared += 1;
  return shared / Math.min(ta.size, tb.size);
}

export const REOPEN_WINDOW_DAYS = 7;
const DUPLICATE_THRESHOLD = 0.5;

export interface DuplicateMatch {
  ticket: Ticket;
  score: number;
  /** "atualizar" para chamado aberto, "reabrir" para resolvido há até 7 dias. */
  suggestion: 'atualizar' | 'reabrir';
}

/**
 * Regra "sem duplicidade": chamado aberto sobre o mesmo problema é atualizado, e chamado
 * resolvido há até 7 dias pode ser reaberto. Só compara dentro da mesma categoria.
 */
export function findDuplicate(
  candidate: { title: string; description: string; category: Category },
  existing: Ticket[],
  now: Date = new Date(),
): DuplicateMatch | null {
  let best: DuplicateMatch | null = null;
  for (const ticket of existing) {
    if (ticket.category !== candidate.category) continue;
    const open = isOpen(ticket.status);
    const recentlyResolved =
      ticket.status === 'resolvido' &&
      ticket.resolvedAt !== null &&
      now.getTime() - new Date(ticket.resolvedAt).getTime() <= REOPEN_WINDOW_DAYS * 24 * 60 * 60 * 1000;
    if (!open && !recentlyResolved) continue;
    const score = Math.max(
      similarity(candidate.title, ticket.title),
      similarity(`${candidate.title} ${candidate.description}`, `${ticket.title} ${ticket.description}`),
    );
    if (score >= DUPLICATE_THRESHOLD && (best === null || score > best.score)) {
      best = { ticket, score, suggestion: open ? 'atualizar' : 'reabrir' };
    }
  }
  return best;
}
