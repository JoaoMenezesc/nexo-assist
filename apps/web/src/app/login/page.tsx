import { Check } from 'lucide-react';
import { redirect } from 'next/navigation';
import { LoginForm } from '@/components/login-form.tsx';
import { Logo } from '@/components/logo.tsx';
import { currentUser } from '@/server/auth.ts';

const STATS = [
  ['8 s', 'primeira resposta'],
  ['72%', 'resolvidos sem fila'],
  ['6', 'analistas online'],
] as const;

export default async function LoginPage() {
  const user = await currentUser();
  if (user) redirect(user.role === 'analyst' ? '/console' : '/atendimento');

  return (
    <main className="grid min-h-screen lg:grid-cols-2">
      <section className="relative hidden flex-col justify-between overflow-hidden bg-navy-900 p-12 text-white lg:flex">
        <div className="flex items-center gap-3">
          <Logo dark />
          <span className="text-sm text-white/50">Service desk de TI da Nexo</span>
        </div>

        <div className="max-w-lg">
          <h1 className="font-serif text-[44px] leading-[1.1] tracking-tight">Seu problema de TI, resolvido em uma conversa.</h1>
          <p className="mt-5 text-[15px] leading-relaxed text-white/65">
            Tire dúvidas, acompanhe seus chamados e abra um novo sem preencher formulário. Quando o caso pede, um analista assume do ponto em que a conversa parou.
          </p>

          <div className="mt-10 space-y-3 rounded-2xl border border-white/10 bg-white/5 p-5" aria-hidden="true">
            <p className="ml-auto w-fit max-w-[80%] rounded-2xl rounded-br-md bg-white/15 px-4 py-2.5 text-sm">Meu notebook não conecta na VPN. Erro 809.</p>
            <p className="w-fit max-w-[85%] rounded-2xl rounded-bl-md bg-white px-4 py-2.5 text-sm text-ink">
              Pronto: abri o chamado com prioridade alta. A resposta chega antes das 14h.
            </p>
            <p className="inline-flex items-center gap-2 rounded-full bg-brand-500/20 px-3 py-1.5 text-xs text-brand-100">
              <Check className="h-3.5 w-3.5" />
              <span className="font-medium">INC-20517</span>
              <span className="text-white/60">Rede e VPN · Alta · em até 4 h</span>
            </p>
          </div>
        </div>

        <dl className="grid grid-cols-3 gap-6 border-t border-white/10 pt-6">
          {STATS.map(([value, label]) => (
            <div key={label}>
              <dt className="sr-only">{label}</dt>
              <dd className="font-serif text-3xl">{value}</dd>
              <dd className="mt-1 text-xs text-white/55">{label}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="flex flex-col bg-white px-6 py-8 sm:px-12">
        <div className="flex items-center justify-between">
          <span className="lg:invisible"><Logo /></span>
          <p className="text-sm text-muted">
            Problema para entrar? <span className="font-medium text-ink">Ligue no ramal 4000</span>
          </p>
        </div>
        <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-10">
          <h2 className="font-serif text-4xl tracking-tight">Entrar</h2>
          <p className="mt-2 text-sm text-muted">Use seu e-mail corporativo e a senha da rede Nexo.</p>
          <LoginForm />
        </div>
        <footer className="flex items-center justify-between text-xs text-muted">
          <span>© 2026 Nexo · Service desk de TI</span>
          <span>Privacidade e uso de dados</span>
        </footer>
      </section>
    </main>
  );
}
