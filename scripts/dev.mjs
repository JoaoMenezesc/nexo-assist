// Sobe o serviço de chamados e a aplicação web juntos. Ctrl+C derruba os dois.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const envFile = resolve(root, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);
else console.warn('[dev] sem .env: copie o .env.example e preencha a chave do modelo para o assistente responder.');

const script = process.argv.includes('--start') ? 'start' : 'dev';
const children = ['@nexo/tickets', '@nexo/web'].map((name) =>
  spawn('npm', ['run', script, '-w', name], { cwd: root, stdio: 'inherit', env: process.env }),
);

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
