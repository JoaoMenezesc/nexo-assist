import { cookies } from 'next/headers';
import { SESSION_COOKIE, encodeSession } from '@/server/auth.ts';
import { getContext } from '@/server/context.ts';
import { HttpError, assertSameOrigin, errorResponse, json, readBody } from '@/server/http.ts';

export async function POST(request: Request): Promise<Response> {
  try {
    assertSameOrigin(request);
    const body = await readBody(request);
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!email || !password) throw new HttpError(400, 'Informe o e-mail corporativo e a senha.');

    // O PRD pede login que aceite qualquer senha para os funcionários dos dados de exemplo.
    const employee = await getContext().gateway.findEmployeeByEmail(email);
    if (!employee) throw new HttpError(401, 'E-mail não encontrado. Use um dos e-mails de exemplo do README.');

    const session = encodeSession(employee, body.remember === true);
    (await cookies()).set(SESSION_COOKIE, session.value, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      maxAge: session.maxAge,
    });
    return json({ redirect: employee.role === 'analyst' ? '/console' : '/atendimento' });
  } catch (error) {
    return errorResponse(error);
  }
}
