import { tokens } from '@nexo/domain';

export interface Article {
  id: string;
  title: string;
  body: string;
  keywords: string[];
}

/** Central de ajuda. Os dois primeiros artigos são os exemplos do Anexo B do PRD. */
export const ARTICLES: Article[] = [
  {
    id: 'KB-001',
    title: 'VPN com erro 809',
    body: 'Reinstale o cliente de VPN pelo portal de softwares e reinicie o computador. Vale apenas para Windows 10; no Windows 11, abra um chamado.',
    keywords: ['vpn', '809', 'conectar', 'conexao', 'remoto'],
  },
  {
    id: 'KB-002',
    title: 'Horário do service desk',
    body: 'De segunda a sexta, das 8h às 18h. Chamados críticos têm plantão 24 horas.',
    keywords: ['horario', 'atendimento', 'plantao', 'funciona', 'aberto', 'expediente'],
  },
  {
    id: 'KB-003',
    title: 'Redefinir a senha da rede',
    body: 'Acesse senha.nexo.com.br, informe o e-mail corporativo e confirme pelo código enviado ao celular cadastrado. A senha nova precisa ter 12 caracteres e vale por 90 dias. Depois de 5 tentativas erradas a conta fica bloqueada por 30 minutos; se o celular cadastrado mudou, abra um chamado.',
    keywords: ['senha', 'redefinir', 'trocar', 'esqueci', 'bloqueada', 'rede', 'login', 'expirou'],
  },
  {
    id: 'KB-004',
    title: 'Wi-Fi para visitantes',
    body: 'A rede Nexo-Visitantes aceita cadastro pelo portal que abre ao conectar. O acesso vale por 8 horas e não chega aos sistemas internos. A recepção também gera vouchers.',
    keywords: ['wifi', 'wi-fi', 'visitante', 'visitantes', 'rede', 'convidado'],
  },
  {
    id: 'KB-005',
    title: 'Instalar programas pelo portal de softwares',
    body: 'O portal de softwares (portal.nexo.com.br/softwares) instala sem chamado os programas homologados: Office, Teams, cliente de VPN, 7-Zip, Adobe Reader e navegadores. Programa fora da lista ou com licença paga precisa de requisição com a aprovação do gestor.',
    keywords: ['instalar', 'programa', 'software', 'portal', 'aplicativo', 'licenca', 'office', 'teams'],
  },
  {
    id: 'KB-006',
    title: 'Outlook não sincroniza',
    body: 'No computador, feche o Outlook, abra o Painel de Controle, entre em Email e repare o perfil. No celular, remova a conta e adicione de novo pelo Portal da Empresa. Se a caixa passou de 50 GB, arquive mensagens antigas antes de tentar de novo.',
    keywords: ['outlook', 'email', 'e-mail', 'sincroniza', 'sincronizar', 'caixa', 'celular'],
  },
  {
    id: 'KB-007',
    title: 'Impressora não aparece na lista',
    body: 'As impressoras do andar aparecem só com o computador na rede interna ou na VPN. Abra Impressoras e Scanners, clique em Adicionar e procure por NEXO-PRT seguido do andar. Se a fila travar, reinicie o serviço Spooler de Impressão.',
    keywords: ['impressora', 'imprimir', 'imprime', 'fila', 'spooler', 'scanner'],
  },
  {
    id: 'KB-008',
    title: 'Pedido de equipamento',
    body: 'Monitor, teclado, mouse, headset e dock são pedidos por requisição e dependem da aprovação do gestor. Depois de aprovado, a entrega leva até 5 dias úteis. Notebook novo só na renovação do parque ou com laudo de defeito.',
    keywords: ['equipamento', 'monitor', 'teclado', 'mouse', 'headset', 'notebook', 'pedido', 'dock'],
  },
];

export interface ArticleHit {
  id: string;
  title: string;
  body: string;
  score: number;
}

/**
 * Busca por palavras em comum. Com oito artigos curtos, embeddings seriam custo e
 * latência sem ganho; palavras-chave por artigo cobrem os sinônimos mais comuns.
 */
export function searchArticles(query: string, articles: Article[] = ARTICLES, limit = 3): ArticleHit[] {
  const queryTokens = tokens(query);
  if (queryTokens.size === 0) return [];
  const hits: ArticleHit[] = [];
  for (const article of articles) {
    const titleTokens = tokens(article.title);
    const bodyTokens = tokens(article.body);
    const keywordTokens = new Set(article.keywords.flatMap((keyword) => [...tokens(keyword)]));
    let score = 0;
    for (const word of queryTokens) {
      if (keywordTokens.has(word)) score += 3;
      else if (titleTokens.has(word)) score += 2;
      else if (bodyTokens.has(word)) score += 1;
    }
    if (score >= 2) hits.push({ id: article.id, title: article.title, body: article.body, score });
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}
