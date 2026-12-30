import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { NextConfig } from 'next';

// Um único .env na raiz do repositório serve a aplicação e o serviço de chamados.
const rootEnv = resolve(import.meta.dirname, '../../.env');
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const config: NextConfig = {
  transpilePackages: ['@nexo/agent', '@nexo/domain'],
  serverExternalPackages: ['@mastra/core'],
  devIndicators: false,
  agentRules: false,
};

export default config;
