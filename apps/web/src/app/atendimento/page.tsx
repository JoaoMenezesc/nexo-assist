import { redirect } from 'next/navigation';
import { Chat } from '@/components/chat.tsx';
import { currentUser } from '@/server/auth.ts';

export default async function AtendimentoPage() {
  const user = await currentUser();
  if (!user) redirect('/login');
  if (user.role !== 'employee') redirect('/console');
  return <Chat user={user} />;
}
