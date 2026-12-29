import { redirect } from 'next/navigation';
import { Console } from '@/components/console.tsx';
import { currentUser } from '@/server/auth.ts';

export default async function ConsolePage() {
  const user = await currentUser();
  if (!user) redirect('/login');
  if (user.role !== 'analyst') redirect('/atendimento');
  return <Console analyst={user} />;
}
