// Sobe o serviço de chamados e a aplicação web juntos. Ctrl+C derruba os dois.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const envFile = resolve(root, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);
else console.warn('[dev] sem .env: copie o .env.example e preencha a chave do modelo para o assistente responder.');

if (process.argv.includes('--start') && (process.env.SESSION_SECRET ?? '').length < 16) {
  console.error('[start] defina SESSION_SECRET no .env, com 16 caracteres ou mais. Exemplo: openssl rand -hex 32');
  process.exit(1);
}

// Chama o Node direto, sem npm no meio: o npm não repassa o sinal de parada aos filhos.
const production = process.argv.includes('--start');
const tsx = createRequire(import.meta.url).resolve('tsx/cli');
const run = (cwd, args) => spawn(process.execPath, args, { cwd: resolve(root, cwd), stdio: 'inherit', env: process.env });
const children = [
  run('services/tickets', [tsx, ...(production ? [] : ['watch']), 'src/main.ts']),
  run('apps/web', ['scripts/next.mjs', production ? 'start' : 'dev']),
];

let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill('SIGTERM');
  process.exitCode = code;
}
for (const child of children) child.on('exit', (code) => stop(code ?? 0));
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
