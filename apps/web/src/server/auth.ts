import { createHmac, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import type { Role } from '@nexo/domain';
import { env } from './env.ts';

export const SESSION_COOKIE = 'nexo_session';
const MAX_AGE_SECONDS = 60 * 60 * 12;
const REMEMBER_SECONDS = 60 * 60 * 24 * 14;

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  department: string;
  role: Role;
  team: string | null;
}

interface Payload extends SessionUser {
  exp: number;
}

function sign(body: string): string {
  return createHmac('sha256', env.sessionSecret).update(body).digest('base64url');
}

/** Cookie assinado com HMAC: o servidor confia no conteúdo sem guardar sessão em banco. */
export function encodeSession(user: SessionUser, remember: boolean, now = Date.now()): { value: string; maxAge: number } {
  const maxAge = remember ? REMEMBER_SECONDS : MAX_AGE_SECONDS;
  const payload: Payload = { ...user, exp: Math.floor(now / 1000) + maxAge };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return { value: `${body}.${sign(body)}`, maxAge };
}

export function decodeSession(value: string | undefined, now = Date.now()): SessionUser | null {
  if (!value) return null;
  const [body, signature] = value.split('.');
  if (!body || !signature) return null;
  const expected = Buffer.from(sign(body));
  const received = Buffer.from(signature);
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Payload;
    if (payload.exp * 1000 < now) return null;
    const { exp: _exp, ...user } = payload;
    return user;
  } catch {
    return null;
  }
}

export async function currentUser(): Promise<SessionUser | null> {
  return decodeSession((await cookies()).get(SESSION_COOKIE)?.value);
}
