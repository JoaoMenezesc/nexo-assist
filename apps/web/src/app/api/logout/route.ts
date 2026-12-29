import { cookies } from 'next/headers';
import { SESSION_COOKIE } from '@/server/auth.ts';
import { assertSameOrigin, errorResponse, json } from '@/server/http.ts';

export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    (await cookies()).delete(SESSION_COOKIE);
    return json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
