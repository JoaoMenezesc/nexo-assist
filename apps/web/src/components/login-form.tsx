'use client';

import { ArrowRight, Eye, EyeOff } from 'lucide-react';
import { useState } from 'react';
import type { FormEvent } from 'react';
import { api } from '@/lib/format.ts';

const input = 'mt-1.5 w-full rounded-lg border border-line bg-white px-3.5 py-2.5 text-sm placeholder:text-muted/60 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100';

export function LoginForm() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [visible, setVisible] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const { redirect } = await api<{ redirect: string }>('/api/login', { method: 'POST', body: JSON.stringify({ email, password, remember }) });
      window.location.href = redirect;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Não foi possível entrar.');
      setLoading(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-8 space-y-5" noValidate>
      <div>
        <label htmlFor="email" className="text-sm font-medium">E-mail corporativo</label>
        <input id="email" type="email" autoComplete="username" required placeholder="ana.souza@nexo.com.br" value={email} onChange={(e) => setEmail(e.target.value)} className={input} />
      </div>
      <div>
        <div className="flex items-center justify-between">
          <label htmlFor="password" className="text-sm font-medium">Senha</label>
          <span className="text-xs text-brand-600">Esqueci minha senha</span>
        </div>
        <div className="relative">
          <input id="password" type={visible ? 'text' : 'password'} autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} className={`${input} pr-11`} />
          <button type="button" onClick={() => setVisible((v) => !v)} aria-label={visible ? 'Ocultar senha' : 'Mostrar senha'} className="absolute right-2 top-1/2 mt-[3px] -translate-y-1/2 rounded-md p-1.5 text-muted hover:text-ink">
            {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </div>
      </div>
      <label className="flex items-center gap-2.5 text-sm text-muted">
        <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="h-4 w-4 rounded border-line accent-brand-500" />
        Manter conectado neste computador
      </label>
      {error && <p role="alert" className="rounded-lg bg-red-50 px-3.5 py-2.5 text-sm text-red-700">{error}</p>}
      <button type="submit" disabled={loading} className="flex w-full items-center justify-center gap-2 rounded-lg bg-brand-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-600 disabled:opacity-60">
        {loading ? 'Entrando…' : 'Entrar'}
        {!loading && <ArrowRight className="h-4 w-4" />}
      </button>
    </form>
  );
}
