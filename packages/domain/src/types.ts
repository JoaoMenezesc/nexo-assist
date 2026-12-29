/** Tipos compartilhados entre o serviço de chamados, o agent e a interface. */

export const TICKET_TYPES = ['INC', 'REQ'] as const;
export type TicketType = (typeof TICKET_TYPES)[number];

export const CATEGORIES = ['Acesso', 'Rede e VPN', 'Hardware', 'Software', 'E-mail', 'Outros'] as const;
export type Category = (typeof CATEGORIES)[number];

export const PRIORITIES = ['Crítica', 'Alta', 'Média', 'Baixa'] as const;
export type Priority = (typeof PRIORITIES)[number];

export const TICKET_STATUSES = [
  'aberto',
  'em_andamento',
  'aguardando_analista',
  'aprovado',
  'resolvido',
  'cancelado',
] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

/** Quem o problema afeta: é o "impacto" da regra de prioridade. */
export const AFFECTED = ['eu', 'equipe', 'empresa'] as const;
export type Affected = (typeof AFFECTED)[number];

export type Role = 'employee' | 'analyst';

export interface Employee {
  id: string;
  name: string;
  email: string;
  department: string;
  role: Role;
  /** Só para analistas: "Suporte N1" ou "Suporte N2". */
  team: string | null;
}

export interface Ticket {
  id: string;
  type: TicketType;
  title: string;
  description: string;
  category: Category;
  priority: Priority;
  status: TicketStatus;
  affected: Affected;
  requesterId: string;
  assigneeTeam: string | null;
  createdAt: string;
  /** Última atualização: é dela que o prazo é contado. */
  updatedAt: string;
  resolvedAt: string | null;
}

export interface TicketEvent {
  id: number;
  ticketId: string;
  kind: 'criado' | 'atualizado' | 'reaberto' | 'transferido' | 'resolvido' | 'nota';
  text: string;
  author: string;
  createdAt: string;
}

export interface NewTicketInput {
  type: TicketType;
  title: string;
  description: string;
  category: Category;
  priority: Priority;
  affected: Affected;
}

export const STATUS_LABEL: Record<TicketStatus, string> = {
  aberto: 'Aberto',
  em_andamento: 'Em andamento',
  aguardando_analista: 'Aguardando analista',
  aprovado: 'Aprovado',
  resolvido: 'Resolvido',
  cancelado: 'Cancelado',
};

export const AFFECTED_LABEL: Record<Affected, string> = {
  eu: 'Somente você',
  equipe: 'Sua equipe',
  empresa: 'Toda a empresa',
};

export const OPEN_STATUSES: readonly TicketStatus[] = ['aberto', 'em_andamento', 'aguardando_analista', 'aprovado'];

export function isOpen(status: TicketStatus): boolean {
  return OPEN_STATUSES.includes(status);
}
