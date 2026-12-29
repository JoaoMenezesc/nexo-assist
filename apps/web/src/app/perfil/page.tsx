import { redirect } from 'next/navigation';
import { EmployeeShell } from '@/components/employee-shell.tsx';
import { currentUser } from '@/server/auth.ts';

export default async function PerfilPage() {
  const user = await currentUser();
  if (!user) redirect('/login');
  if (user.role !== 'employee') redirect('/console');

  return (
    <EmployeeShell user={user} active="/perfil" title="Meu perfil">
      <main className="flex-1 overflow-y-auto p-6">
        <div className="mx-auto max-w-2xl space-y-5">
          <section className="rounded-xl border border-line bg-white p-6">
            <h1 className="font-serif text-2xl tracking-tight">Meu perfil</h1>
            <dl className="mt-5 divide-y divide-line">
              {[['Nome', user.name], ['E-mail corporativo', user.email], ['Área', user.department]].map(([label, value]) => (
                <div key={label} className="flex items-center justify-between py-3.5">
                  <dt className="text-sm text-muted">{label}</dt>
                  <dd className="text-right text-sm">
                    <span className="font-medium">{value}</span>
                    <span className="ml-3 rounded-full bg-surface px-2 py-0.5 text-xs text-muted">Gerenciado pela TI</span>
                  </dd>
                </div>
              ))}
            </dl>
          </section>
          <section className="flex items-center justify-between rounded-xl border border-line bg-white p-6">
            <div>
              <h2 className="text-sm font-semibold">Senha</h2>
              <p className="mt-1 text-sm text-muted">Alterada há 42 dias. A redefinição envia um link para o seu e-mail corporativo.</p>
            </div>
            <button disabled title="Nesta demonstração o login aceita qualquer senha" className="rounded-lg border border-line px-3.5 py-2 text-sm font-medium text-muted">
              Redefinir senha
            </button>
          </section>
        </div>
      </main>
    </EmployeeShell>
  );
}
