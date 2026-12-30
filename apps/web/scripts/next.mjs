// Roda o Next na porta de WEB_PORT. O package.json não lê variável de ambiente
// do mesmo jeito no Windows e no Linux, por isso este arquivo.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const next = createRequire(import.meta.url).resolve('next/dist/bin/next');
const child = spawn(process.execPath, [next, process.argv[2] ?? 'dev', '-p', process.env.WEB_PORT ?? '3000'], { stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
child.on('exit', (code) => process.exit(code ?? 0));
