# Nexo Assist

Atendente de service desk de TI em um chat. O funcionário tira dúvidas, acompanha os chamados dele e abre um novo conversando. O agent consulta a central de ajuda e o sistema de chamados, mostra um rascunho antes de gravar e chama um analista quando o caso pede. O analista tem um console para assumir a conversa.

TypeScript em modo estrito, agent em Mastra, interface em Next.js e um serviço de chamados simulado, separado, com SQLite.

## Como rodar

Precisa de Node 22.13 ou mais novo (o projeto usa o `node:sqlite`, que já vem no Node).

```bash
npm install
cp .env.example .env    # preencha ANTHROPIC_API_KEY
npm run dev
```

Abra http://localhost:3000. O login aceita qualquer senha para estes e-mails:

| E-mail | Papel | O que tem |
|---|---|---|
| ana.souza@nexo.com.br | Funcionária, Financeiro | chamado vencido, em andamento, aprovado e resolvido há 4 dias |
| carla.mendes@nexo.com.br | Funcionária, Comercial | um pedido de acesso aberto |
| bruno.tavares@nexo.com.br | Funcionário, Logística | um chamado crítico em andamento |
| diego.ramos@nexo.com.br | Funcionário, Marketing | um pedido de licença |
| rafael.lima@nexo.com.br | Analista, Suporte N2 | console |
| livia.castro@nexo.com.br | Analista, Suporte N1 | console |

Para ver a transferência, entre como Ana em uma janela e como Rafael em outra anônima.

Outros comandos:

```bash
npm test             # 56 testes, sem rede e sem chave
npm run typecheck
npm run eval         # 21 conversas contra o modelo de verdade, gasta tokens
npm run build && npm start    # produção, exige SESSION_SECRET no .env
```

Os bancos ficam em `data/`. Apagar a pasta recria os dados de exemplo. Se a porta 3000 estiver ocupada, mude `WEB_PORT`.

## Arquitetura

```
apps/web            Next.js: telas, rotas, sessão, conversas (data/app.db)
packages/agent      agent em Mastra: ferramentas, guardas, registro das decisões
packages/domain     regras do Anexo A: prioridade, prazo, duplicidade
services/tickets    serviço de chamados simulado, HTTP próprio (data/tickets.db)
```

O agent não conhece o banco de chamados. Ele fala com o serviço por HTTP, com um token e com o id de quem está logado, e é o serviço que decide o que aquela pessoa pode ver. O pacote do agent também não conhece o Next: recebe uma sessão e devolve um resultado, e por isso os testes e a avaliação rodam sem subir a interface.

O serviço fica fora do ar de propósito em 8% das chamadas, por 1,5 a 4 segundos (`TICKETS_FAILURE_RATE`), porque o PRD descreve um legado que cai. O cliente espera o tempo que o serviço informa e tenta até quatro vezes. Criação e atualização só são repetidas quando a resposta foi 503, caso em que nada foi gravado. Se a conexão cair no meio, o cliente não repete, para não abrir dois chamados iguais.

## Como o agent decide

A cada mensagem o modelo registra primeiro o que entendeu, qual caminho vai seguir, a confiança de 0 a 1 e o motivo. Depois usa as ferramentas e só então escreve.

O modelo faz o que depende de ler a conversa: entender o pedido, perceber o que falta perguntar, escolher a categoria, escrever o título e a descrição. O que tem resposta exata ficou em código:

- Prioridade: o modelo informa quem é afetado, se o trabalho parou e se há compromisso hoje. A função `classifyPriority` devolve a prioridade. O que o funcionário não contou vai como `nao_informado`, e `missingFact` põe a pergunta na tela só quando a resposta mudaria a prioridade.
- Prazo: horas e dias úteis, das 8h às 18h, com o plantão de 24 horas para os críticos.
- Ao montar o rascunho, a ferramenta procura chamado repetido: compara com os chamados abertos e com os resolvidos há até 7 dias. Se achar um parecido, recusa e manda atualizar ou reabrir.
- Nenhuma ferramenta cria chamado a partir de um rascunho que o funcionário ainda não viu. O botão Confirmar grava direto pelo servidor, sem passar pelo modelo.
- O id do funcionário nunca é argumento de ferramenta. Elas já nascem presas a quem fez login, então pedir o chamado de outra pessoa dá "não encontrado", igual a um número que não existe.

Cada resposta mostra as ações acima do texto. "Ver decisão" abre o entendimento, o caminho, a confiança, o motivo, a entrada e a saída de cada ferramenta, as novas tentativas, os tokens e o tempo. O analista vê o mesmo registro no console.

## Qualidade das decisões

Depois que o modelo responde, `guards.ts` compara o que ele escreveu com o que as ferramentas fizeram:

- Se o texto diz que um chamado foi aberto e nada foi gravado, o texto é trocado.
- Se diz que chamou um analista e não chamou, a transferência é feita.
- Se a confiança ficou abaixo de 50% (`NEXO_MIN_CONFIDENCE`), a conversa vai para um analista com o resumo e a porcentagem.

Toda correção aparece no painel da decisão, em "Conferência automática".

Os testes cobrem as regras, o serviço, o cliente HTTP e o fluxo inteiro com um modelo roteirizado: duas confirmações do mesmo rascunho, analista que assume enquanto o agent responde, queda do sistema na hora de gravar, chamado de outra pessoa. O julgamento do modelo é medido à parte, com `npm run eval`: 21 conversas com o que o Anexo A espera de cada uma, incluindo instrução escondida na mensagem e sistema fora do ar. `npm run eval -- --repeat 3` mostra o que oscila.

Em 29/12/2026, com o Claude Haiku 5.5 e três repetições, passaram 63 de 63 conversas, com resposta mediana de 4,5 segundos (a pior levou 8,3) e custo de até US$ 0,0024 por conversa. A primeira rodada tinha passado em 15 de 18. As falhas levaram a três mudanças: atualizar chamado virou uma ferramenta separada, a conferência do texto passou a entender negação ("ainda não abri") e o prompt ficou mais direto nos casos críticos. Numa conversa pelo navegador, o modelo supôs que não havia compromisso no dia, e daí veio o `nao_informado`. Em outra, mais longa, ele se desculpou por uma resposta certa, porque o histórico não mostrava de onde o dado tinha vindo; agora mostra. Como as mesmas conversas serviram para ajustar o agent, o resultado vale para esses casos e não estima o acerto em conversas novas.

## Modelo e custo

O padrão é o Claude Haiku 5.5 (US$ 0,10 por milhão de tokens de entrada e US$ 0,50 de saída). Com prioridade, prazo e duplicidade em código, sobra para o modelo ler a mensagem e escolher a ferramenta, trabalho para um modelo pequeno e rápido. Trocar é mudar `NEXO_MODEL` e rodar a avaliação de novo.

Para o custo por conversa não crescer sem limite, o modelo recebe as últimas 16 mensagens, em texto, com notas curtas no lugar dos cards e do que as ferramentas devolveram. O prompt fixo é marcado para cache, cada resposta tem teto de 4 mil tokens por passo e a sessão para em 30 mensagens.

## Trade-offs

- SQLite e um processo só. Atende ao desafio sem instalar nada, mas a trava que impede dois turnos simultâneos na mesma conversa fica em memória. Com mais de uma instância, ela iria para o banco.
- As telas do analista e do funcionário consultam o servidor a cada 3 segundos durante o atendimento humano. WebSocket seria mais rápido e traria conexão para gerenciar.
- A busca na central de ajuda é por palavras-chave. Com oito artigos curtos, embeddings custariam mais do que ajudariam.
- O texto aparece enquanto é escrito, e as conferências rodam no fim. Se uma delas corrigir a resposta, o funcionário vê o texto mudar.
- A confiança é declarada pelo próprio modelo. Separa os casos duvidosos, sem o rigor de uma probabilidade calibrada.
- As conferências do texto usam expressões regulares em português. Uma frase muito diferente das previstas passa por elas.
- O calendário de prazos não conhece feriados.
- O login aceita qualquer senha, como o PRD pede. O cookie é assinado e o papel é conferido em cada rota.

## Com mais tempo

- Guardar a nota do analista sobre cada transferência (precisava ou não) e usar isso para ajustar o limite de confiança.
- Levar conversas reais que deram errado para dentro da avaliação.
- Busca semântica quando a central de ajuda crescer.
- Aviso ao funcionário quando o chamado dele muda, fora do chat.
- Tela para o analista resolver o chamado sem sair do console.
