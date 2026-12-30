'use client';

import { LogOut, MessageSquare, UserRound } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { api, initials } from '@/lib/format.ts';
import type { SessionUser } from '@/lib/types.ts';
import { Logo } from './logo.tsx';

const NAV = [
  { href: '/atendimento', label: 'Atendimento', icon: MessageSquare },
  { href: '/perfil', label: 'Meu perfil', icon: UserRound },
] as const;

export async function logout() {
  await api('/api/logout', { method: 'POST' }).catch(() => undefined);
  window.location.href = '/login';
}

export function EmployeeShell({ user, active, title, badge, children }: { user: SessionUser; active: string; title: string; badge?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex h-screen">
      <aside className="hidden w-60 shrink-0 flex-col border-r border-line bg-white md:flex">
        <div className="px-5 py-5"><Logo /></div>
        <nav className="flex-1 space-y-1 px-3" aria-label="Principal">
          {NAV.map(({ href, label, icon: Icon }) => (
            <Link key={href} href={href} aria-current={active === href ? 'page' : undefined}
              className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium ${active === href ? 'bg-brand-50 text-brand-700' : 'text-muted hover:bg-surface hover:text-ink'}`}>
              <Icon className="h-4 w-4" />
              {label}
            </Link>
          ))}
        </nav>
        <div className="border-t border-line p-4">
          <div className="flex items-center gap-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-brand-100 text-xs font-semibold text-brand-700">{initials(user.name)}</span>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{user.name}</p>
              <p className="truncate text-xs text-muted">{user.email}</p>
            </div>
          </div>
          <button onClick={logout} className="mt-3 flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-muted hover:bg-surface hover:text-ink">
            <LogOut className="h-4 w-4" /> Sair
          </button>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center justify-between border-b border-line bg-white px-5">
          <p className="text-sm text-muted">
            Service desk de TI <span className="mx-1.5 text-line">›</span> <span className="font-medium text-ink">{title}</span>
          </p>
          <div className="flex items-center gap-3">
            {badge}
            <Link href={active === '/perfil' ? '/atendimento' : '/perfil'} className="text-sm text-muted md:hidden">{active === '/perfil' ? 'Atendimento' : 'Perfil'}</Link>
            <button onClick={logout} className="text-sm text-muted md:hidden">Sair</button>
          </div>
        </header>
        {children}
      </div>
    </div>
  );
}
