<p align="center"><img src="docs/agenx.png" alt="agenX" width="160"></p>

<h1 align="center">agenX</h1>

Orquestrador de modelos para o Claude Code. `/agenx <tarefa>` transforma a sessão no **agenX**. Ele classifica a tarefa, monta um fluxo de etapas com modelo (haiku/sonnet/opus) e effort próprios, pede aprovação e executa por ondas de subagentes. A jornada aparece num painel lateral do terminal e num dashboard local, com o mascote do agenX, um holograma roxo de vidro com olhinhos, andando de etapa em etapa.

![Equipe: o canal da run com os agentes](docs/equipe.png)

## Instalação

```
/plugin marketplace add VitorCapeleti/agenx
/plugin install agenx@agenx
```

Depois, reinicie o Claude Code. O contexto da sua empresa (owner padrão, pasta dos clones, padrão de comentário de revisão) fica só na sua máquina, em `~/.claude/agenx/`.

## Uso

| comando | o que faz |
|---|---|
| `/agenx <tarefa>` | monta o fluxo e pede aprovação (no chat ou no dashboard) |
| `/agenx rápido qualidade <tarefa>` | o mesmo, com modo e perfil escolhidos (em qualquer ordem; vale também `/agenx revisar rápido 123`) |
| `/agenx revisar [PR]` | revisa uma PR como QA sênior (sem argumento, lista as PRs com revisão pedida a você); só comenta após seu ok. Aceita `owner/repo#N`, o link da PR ou linguagem natural: `/agenx revise o pr 123 do repositorio meu-app` (sem owner, vale o `defaultOwner` do `config.json`) |
| `/agenx agents` | lista os agentes revisores (um por repo já revisado) |
| `/agenx dashboard` | abre `http://127.0.0.1:4477/?session=<id>` |
| `/agenx status` | resumo da run desta sessão |
| `/agenx stop` | cancela a run |

## Modo e perfil

Dois eixos que valem para todos os agentes do fluxo:

- **Modo** (`rápido` · `padrão` · `pensativo`) escolhe o effort e o tamanho do fluxo. Rápido desce um nível de effort (no máximo `medium`) e monta um fluxo enxuto: até 3 etapas, sem planejador, uma checagem só, e no code review a auditoria e os testes juntos, sem a onda de validações. Pensativo sobe um nível (até `xhigh`), mapeia e planeja antes de construir e verifica à parte. Padrão é o fluxo de sempre.
- **Perfil** (`economia` · `equilibrado` · `qualidade`) escolhe o tamanho do modelo. Economia desce um tier (o planejador fica no mínimo em sonnet) e qualidade sobe um. Em economia, nenhuma etapa do plano passa de sonnet, nem fixada à mão, exceto o planejador e o revisor crítico; acima disso, só editando no dashboard ou pedindo.

Os dois se combinam: `rápido qualidade` põe modelos maiores com effort baixo (builder em opus/low), e `pensativo equilibrado` mantém os modelos da base com effort alto (builder em sonnet/high). `node bin/agenx.mjs roles --profile <p>` mostra a tabela.

O que você não disser vem do `config.json`: `profile` (padrão `equilibrado`) e `mode`. Com `mode: "auto"`, o padrão, o agenX sugere o modo pela tarefa (correção simples → rápido; risco alto ou nota ≥ 7 → pensativo) e diz no plano que foi sugestão. `node bin/agenx.mjs init --mode <m>` fixa um modo. No dashboard, o formulário de nova tarefa tem os dois seletores, e a tela do fluxo troca modo e perfil de um plano já montado. Trocar cria uma nova revisão, que precisa ser aprovada de novo.

No dashboard dá para trocar modelo, effort, papel, onda e dependências de cada etapa, além de adicionar, remover e reordenar etapas e trocar o modo e o perfil. Também é por lá que se aprova, se pedem mudanças, se pausa e se cancela. Qualquer edição cria uma nova revisão do plano, e o agenX só lança etapas de uma revisão aprovada.

## Economia: busca e delegação

O agenX roda no modelo da sua sessão, o mais caro do fluxo. Por isso ele decide e coordena, e quase todo o trabalho vai para subagentes em modelos menores:

- **Busca antes do plano.** No começo de uma tarefa nova, quem mapeia o repositório é o **Scout**, um subagente Explore num modelo barato (haiku por padrão; escolha na engrenagem, em "Modelo da busca"). O agenX monta o plano a partir do mapa dele. A aba Fluxo mostra a fase de busca com visual próprio (Busca → Plano → Sua aprovação): o que o Scout está lendo, contadores, o feed das ações e, no fim, o mapa do repositório. Dá para trocar o modelo na hora: a busca atual para na próxima ação e o agenX refaz com o modelo novo. Quando o plano sai, a tela troca sozinha para o fluxo normal. A busca é pulada em `revisar` (a etapa de contexto faz isso), ao continuar uma run e quando o cérebro já responde ou a tarefa é trivial.
- **Inline só com motivo.** Uma etapa que o próprio agenX faz precisa de um `inlineReason`: `ok` (ação que precisa do seu ok, como push ou publicar), `humano` (passo seu), `sintese` (síntese final) ou `direct` (tarefa pequena inteira). A CLI recusa o resto, que vai para agentes.
- **Agentes de execução.** O plugin traz três agentes globais (`skills/agenx/references/agents/execucao.json`), todos até sonnet: **Integrador** (commits, corpo da PR, comentário de revisão e CI; nunca publica), **Testador** (roda as baterias de verificação) e **Dev** (muda o código). Quando um plano usa um deles e o cérebro ainda não o tem, a CLI o propõe sozinha e ele vai para o cérebro com a aprovação. No git, o Integrador prepara e o agenX só publica, depois do seu ok.
- **O papel decide o custo.** O modelo e o effort de uma etapa são os do papel dela (pelo perfil e pelo modo), limitados pela faixa do agente: cada um fica no menor dos dois. Um agente forte não encarece uma etapa leve: na revisão de PR, só a auditoria roda em opus.

![Busca antes do plano: o Scout mapeando o repositório](docs/busca.png)

## Dashboard de sessões

O mod inicia em toda sessão interativa do Claude Code (não em `claude -p`): registra a sessão, abre o painel lateral com o agenX parado em "sem fluxo" e mantém o dashboard de pé. O fluxo só é montado quando você digita `/agenx <tarefa>` ou inicia uma tarefa pelo dashboard; a aprovação do plano continua obrigatória.

**Navegação.** Uma barra de ícones na esquerda leva às abas (Sessões, Finalizadas e Cérebro), com a contagem em selo; passar o mouse num ícone mostra o nome da aba e as sessões dela, cada uma um link. A engrenagem no rodapé (com um ponto verde quando o dashboard está ao vivo) abre as configurações: tema, conexão, perfil padrão, modo padrão e o modelo da busca (gravados no `config.json`, valem a partir da próxima tarefa). O conteúdo ocupa a tela toda, e a coluna **Em execução** fica na direita em todas as telas, recolhível.

![Sessões: a barra de ícones, o cartão de uma aba e os fluxos em execução](docs/sessoes.png)

- **Sessões**: todas as sessões abertas, agrupadas por repositório e lado a lado (nome da sessão, pasta, branch, onde o fluxo está ou "defina uma tarefa"). O card leva à tela de fluxo, onde dá para iniciar uma tarefa: ela roda como `/agenx <tarefa>` no terminal daquela sessão.
- **Finalizadas**: sessões encerradas em que o agenX trabalhou. "Continuar com nova tarefa" abre um terminal na pasta da sessão com `claude --resume <id>`; a tarefa começa quando a sessão volta e abre uma nova jornada. Uma sessão retomada pelo terminal (`claude --resume`, ou `/resume` e `/clear` dentro de um Claude já aberto) volta a aparecer como aberta. Se ela tinha um fluxo sem terminar, o agenX o retoma.
- **Em execução** (coluna da direita, recolhível): sessões abertas com fluxo não terminado (buscando, montando o plano, aguardando aprovação, aprovado, executando ou pausado).

O nome da sessão vem do transcript (`/rename`, ou o título automático). Uma sessão com fluxo em andamento não recebe tarefa nova.

**Uma gema por repositório.** Cada repositório com sessão aberta ganha o nome e a cor de uma gema (Ametista, Ônix, Opala, Safira, Topázio, Jade, Rubi, Citrino, Turmalina, Quartzo), mostrados num holograma animado nessa cor. Todas as sessões do repo usam o mesmo nome (`Ametista · 2` quando há mais de uma). Quando a última sessão do repo fecha, o nome volta para o sorteio, e da próxima vez o repo ganha outro. Sessões fora de um repo git ficam com a cor neutra e sem nome; as finalizadas perdem o nome. O servidor guarda a atribuição em `~/.claude/agenx/names.json`, e o painel do terminal mostra o nome da sessão em que está.

**O agenX.** O mascote é um holograma de vidro roxo com um anel em órbita e olhinhos que seguem o ponteiro e piscam; um clique o amassa e solta faíscas. No dashboard ele é o logo, anda pela jornada, coordena a conversa da aba Equipe e aparece nas telas vazias; no painel do terminal é a mesma figura em meios-blocos (18×16). Ele muda de estado com o fluxo: varre com os olhos enquanto os subagentes trabalham, espera com olhos abertos e a conta do anel em âmbar, sorri no fim e fica rosado com olhos em V quando algo falha. Cada agente da Equipe ganha um mascote próprio, gerado a partir do nome. As falas sobre o processo ficam em `core/quotes.ts`, compartilhadas pelo painel e pelo dashboard, e trocam a cada 8s ou quando o fluxo anda.

**Tema.** O dashboard tem tema claro e escuro (roxo, cinza, preto e branco bege). Por padrão segue o sistema; o seletor nas configurações (engrenagem) fixa um dos dois e a escolha fica salva no navegador. As fontes (Fredoka, Figtree e JetBrains Mono) vêm junto com o plugin, em `dashboard/fonts/`.

![Fluxo: etapas, agentes, modelo e effort](docs/fluxo.png)

![Finalizadas](docs/finalizadas.png)

## Cérebro

A memória de longo prazo do agenX: um cofre de notas markdown em `~/.claude/agenx/cerebro/`, compatível com o Obsidian (dá para abrir a pasta como cofre).

- **Estrutura:** uma pasta por repositório (`<repo>/Projetos`, `Bug`, `Conceitos`, `Decisões` e o `Agente revisor.md`). Na raiz ficam o que vale para todos: `Conceitos/`, `Insights/`, `Templates/`, `Regras do cérebro.md` e o índice `Cérebro.md`.
- **Quem usa:** só o agenX lê e escreve. Os subagentes recebem dele só os trechos que servem à etapa. A exceção é a etapa de contexto da revisão de PR, que atualiza o `Agente revisor.md`.
- **Leitura pontual:** no Setup, o hub do repositório e uma busca (`brain search <termos>`), lendo só o que muda o plano, de preferência por seção (`brain read <nota> --section <seção>`). Nunca vaga pelo cofre.
- **Escrita por gatilho:** bug investigado, decisão com alternativas, conceito, insight entre repositórios e algo não óbvio do ambiente viram nota quando o fato se confirma. No fechamento de todo fluxo há uma passada obrigatória: o que faltou mais uma linha no Registro do hub. O relatório final lista as notas criadas ou atualizadas.
- **No dashboard:** a aba **Cérebro** tem a árvore de pastas, a nota renderizada e o botão Editar. Ao salvar, o dashboard avisa se a nota mudou desde que você abriu, em vez de gravar por cima. Também tem busca, backlinks, links, tags e o grafo (`#/cerebro?grafo`). Dá para criar notas pelos templates, criar pastas, renomear (os `[[links]]` acompanham) e mandar para a lixeira do cofre (`.trash/`, sem apagar). Sem nota aberta, aparece o holograma roxo. Na tela de um fluxo, "Cérebro do repo" abre o hub do repositório, e o diário de bordo linka as notas que o agenX leu e escreveu.

![Cérebro: grafo do cofre](docs/cerebro.png)

## Agentes e equipe

**Agentes** são notas do cérebro: `cerebro/<repo>/Agentes/<Nome>.md` (só daquele repositório) e `cerebro/Agentes/<Nome>.md` (todos). Cada uma tem o papel padrão do agente e as faixas de modelo/effort por complexidade (`simples` 0–3, `media` 4–6, `complexa` 7–10); o perfil e o modo deslocam a faixa um nível, e a faixa é o teto da etapa (o papel da etapa decide abaixo dele). O agenX propõe agentes novos no plano (`newAgents`) e eles só vão para o cérebro depois da aprovação. De cada nota sai um agente nativo em `~/.claude/agents/agenx-<repo>-<nome>.md`, que vale a partir da sessão seguinte (o Claude Code só carrega agentes ao iniciar a sessão); até lá a etapa roda como `general-purpose` lendo a nota. O revisor de PRs de cada repo é o `Revisor QA`. `node bin/agenx.mjs agents` lista o time.

**Equipe** é a aba padrão de cada sessão no dashboard (o Fluxo fica ao lado, em `#/sessao/<id>/fluxo`), no estilo de um app de mensagens:

- **Canal da run:** você, o agenX e os agentes conversam pelo nome (`@Dev`); sem menção, a mensagem vai ao agenX, que coordena as ondas. Linhas que abrem e fecham mostram o plano com o progresso, cada onda concluída e as conversas entre agentes.
- **DM com o agenX, espelho do terminal:** desde o `/agenx` até a sessão fechar, as ações do agenX aparecem como "pensando…" (abertas e animadas enquanto ele trabalha, "pensou · N ações" depois), o que ele escreve no terminal vira mensagem dele (com a formatação) e o que você digita no terminal vira mensagem sua. Escrever na DM é falar com a sessão: ele responde normalmente e a resposta aparece ali, então dá para usar a DM no lugar do terminal.
- **DM com cada agente:** o mesmo padrão. As ações do agente viram os pensamentos dele e o que ele escreve entre as ações vira mensagem; o relatório final vai só para o agenX. Ao terminar, ele conta na DM, em tom de conversa, o que fez (se não contar, o agenX resume pela nota da etapa). Uma mensagem sua chega a um agente trabalhando logo depois da ação em que ele está; um agente parado tem a DM respondida pelo agenX, que pode relançá-lo (e volta ao gate se o plano mudar).
- **Tom de conversa:** no canal e nas DMs, o agenX e os agentes falam como numa conversa de WhatsApp entre colegas: frases curtas, primeira pessoa, sem títulos, listas ou tabelas.
- **Passagem:** ao terminar, o agente avisa no canal e chama quem vem depois pelo nome; o último chama o @agenX. Se ele não avisar, o agenX posta a passagem.
- **Perguntas com opções:** um agente pergunta (`chat ask`) só quando a decisão é sua, espera até o prazo (5 min por padrão) e, sem resposta, segue com a opção padrão.
- **Ao vivo:** o que cada agente está fazendo ("lendo routes/index.ts"), vindo das chamadas de ferramenta dele, e quem a onda ainda espera.
- Não lidas por conversa, divisória "NOVAS" e um mascote por agente, gerado a partir do nome.

![DM com o agenX: o terminal espelhado, com pensamentos e mensagens](docs/dm-agenx.png)

## Como funciona

- **Skill** (`skills/agenx/`): o roteiro do orquestrador, com os playbooks e os sinais de complexidade em `references/routing.md`. Ela é user-invoked e não ocupa contexto nas outras sessões.
- **Mod** (`hooks/register.tsx`): em toda sessão interativa registra a presença, abre o painel e pega as tarefas que o dashboard deixa para ela. O fluxo fica inerte até `/agenx` ser chamado (no terminal ou pelo dashboard). Depois disso aplica os comandos vindos do dashboard e avisa a sessão. Num `Agent` com `description: "agenx:<etapa> …"`, ele aplica o modelo, o effort e o agente do plano, e nega a chamada se o plano não estiver aprovado, se a run estiver pausada ou se faltar alguma dependência. A busca (`agenx:busca …`) passa sem aprovação, no modelo escolhido para ela, e as ações do Scout vão para a tela da busca e para a DM dele.
- **CLI** (`bin/agenx.mjs`, Node 24, sem dependências): é o que a skill chama. `node bin/agenx.mjs help` lista os comandos.
- **Dashboard** (`dashboard/server.mjs` + `bin/lib/sessions.mjs`): escuta só em `127.0.0.1`/`::1`, confere Host e Origin, e só se desliga depois de 30 min sem uso e sem nenhuma sessão aberta. Para abrir uma sessão encerrada, a pasta e o id chegam ao terminal pelo ambiente, nunca por uma linha de comando montada.

## Estado

`~/.claude/agenx/` guarda `config.json` (perfil padrão, modo padrão `mode` = `auto` ou um modo fixo, `searchModel` = modelo da busca, porta, `defaultOwner` = owner padrão do GitHub e `reposDir` = pasta dos clones, usados na revisão), `review-comment.md` (opcional: o seu padrão de comentário de revisão; substitui o genérico do plugin), `cerebro/` (o cérebro: notas por repositório e gerais, incluindo os agentes de cada repo em `cerebro/<repo>/Agentes/` e os de todos em `cerebro/Agentes/`; os antigos `agents/*.md` foram movidos para lá e ficaram como `.migrado`), `clones/` e `worktrees/` (clones e worktrees temporários das PRs em revisão; o worktree é removido no fim), `sessions/<id>.json` (presença de cada sessão: pasta, branch, batimento; `endedAt` quando fecha) e `sessions/<id>.task.json` (a tarefa que o dashboard deixou para a sessão) e `runs/<sessão>/`, que contém:

- `run.json`: só o mod escreve aqui (inclui a busca antes do plano, em `search`);
- `inbox.jsonl`: comandos da CLI e do dashboard;
- `chat.jsonl`: o canal, as DMs (`thread`), as perguntas (`ask`) e as respostas (`answer`), uma mensagem por linha;
- `chat-read/<nome>.json`: até onde cada participante leu;
- `mirror.jsonl`: o terminal espelhado nas DMs (o que o agenX e os agentes escrevem, o que você digita, as ações do agenX); só o mod escreve, e nada daqui chega à caixa de um agente;
- `mod.json`: heartbeat do mod.

## Testes

```
claude plugin test .
node --test tests/node/*.spec.mjs
```
