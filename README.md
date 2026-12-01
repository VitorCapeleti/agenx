# Ultron Orchestrator

**Orquestração de modelos por etapa para o Claude Code.** Com `/ultron <tarefa>`, a sessão vira o **Ultron**: ele classifica a tarefa, monta um fluxo de etapas em que cada uma tem o **modelo** (Haiku, Sonnet ou Opus) e o **effort** que de fato precisa, pede sua aprovação e só então executa, delegando cada etapa a um subagente. Você acompanha a jornada num painel lateral no terminal e num dashboard local, com um mini Ultron em pixel art andando de etapa em etapa até a bandeira. O dashboard também reúne todas as sessões abertas do Claude Code, agrupadas por repositório, e deixa você iniciar um fluxo em qualquer uma delas.

![Jornada no dashboard](docs/dashboard.png)

## Por que existe

Uma sessão do Claude Code roda inteira num modelo e num effort escolhidos no início. Na prática, quase toda tarefa mistura trabalho barato (mapear arquivos, escrever docs) com trabalho difícil (desenhar uma arquitetura, revisar segurança). Rodar tudo no modelo mais forte desperdiça orçamento, e rodar tudo no mais barato perde qualidade.

O Ultron separa a tarefa em etapas e escolhe o par modelo/effort de cada uma. Nada roda antes de você aprovar o plano. Inspirado no [alethe](https://github.com/Kc1t/alethe-orchestrate-skill) (playbooks, papéis e tiers barato/padrão/forte), mas dentro do próprio Claude Code e com subagentes nativos.

## O que ele faz

- **Classifica** a tarefa (nota de complexidade de 0 a 10) e escolhe um **playbook**: `direct`, `scout-then-build`, `plan-build-check`, `research`, `audit`, `rescue` ou `review`.
- **Monta o fluxo** em ondas. Cada etapa tem um papel (scout, planner, builder, checker…), um tipo de agente, um modelo e um effort.
- **Modo e perfil**: o modo (`rápido` · `padrão` · `pensativo`) escolhe o effort dos agentes e o tamanho do fluxo; o perfil (`economia` · `equilibrado` · `qualidade`) escolhe o tamanho do modelo. Os dois se combinam, e o Ultron sugere o modo pela tarefa quando você não diz.
- **Gate de aprovação**: a aprovação vale para uma *revisão* do plano. Qualquer edição, feita no chat ou no dashboard, cria uma nova revisão e pede aprovação de novo. Só você aprova, no chat ou no dashboard, e só depois de ver o fluxo: aceitar um plano no plan mode não aprova o fluxo do Ultron.
- **Garante o plano**: quando o Ultron chama um subagente de uma etapa, o mod aplica o modelo, o effort e o tipo de agente do plano. Se o plano não foi aprovado, se a run está pausada ou se uma dependência ainda não terminou, o mod nega a chamada.
- **Dashboard interativo** (`http://127.0.0.1:4477`): edita o modelo, o effort, o papel, a onda e as dependências de cada etapa; adiciona, remove e reordena etapas; troca o modo e o perfil; aprova, pede mudanças, pausa e cancela. Tudo chega à sessão como mensagem.
- **Dashboard de sessões**: todas as sessões abertas, agrupadas por repositório, com a branch e o ponto em que o fluxo está; as sessões encerradas em que o Ultron trabalhou; e uma coluna com os fluxos em andamento. Dá para iniciar uma tarefa numa sessão aberta ou reabrir uma encerrada com uma tarefa nova.
- **Uma IA por repositório**: cada repositório git com sessão aberta ganha o nome e a cor de uma IA da Marvel (JARVIS, F.R.I.D.A.Y., Visão…). Sessões fora de um repositório git ficam no padrão, sem nome e com a cor neutra.
- **Painel lateral** no terminal: o Ultron em pixel art, a IA do repositório, a trilha de ondas e a lista de etapas. Aparece em toda sessão interativa, com o Ultron esperando uma tarefa até haver um fluxo.
- **Cérebro**: uma memória de longo prazo em notas markdown (compatível com o Obsidian), uma pasta por repositório. O Ultron consulta antes de planejar e grava o que aprendeu ao fechar o fluxo; você lê e edita pela aba Cérebro do dashboard, com busca, backlinks e grafo.
- **Revisão de PR como QA sênior** (`/ultron revisar`): contexto, auditoria e testes em paralelo, depois validação adversarial dos achados e um comentário que só é publicado com o seu ok.
- **Fluxo só quando você pede**: a skill só roda quando você digita `/ultron` ou inicia uma tarefa pelo dashboard (o modelo não a chama sozinho), e o plano sempre espera a sua aprovação. Nas outras sessões o mod só registra a presença e desenha o painel.

## Requisitos

- **Claude Code** recente, com suporte a mods (plugins com hooks de função). Testado na 2.1.318.
- **Node.js 22.18+** (recomendado 24) no `PATH`. A CLI e o dashboard não têm dependências.
- **git** e **[GitHub CLI](https://cli.github.com)** (`gh auth login`), só para o fluxo de revisão de PR.
- Windows, macOS ou Linux.

## Instalação

**1. Instale o plugin.** No prompt de uma sessão do Claude Code no terminal:

```
/plugin install ultron --marketplace VitorCapeleti/ultron-orchestrator
```

Responda `y` para adicionar o marketplace e escolha o escopo **user** (vale em todos os projetos).

<details>
<summary>Outras formas de instalar</summary>

Pelo shell:

```bash
claude plugin install ultron --marketplace VitorCapeleti/ultron-orchestrator
```

Em dois passos, no prompt:

```
/plugin marketplace add VitorCapeleti/ultron-orchestrator
/plugin install ultron@ultron-orchestrator
```

No app desktop, onde `/plugin` não roda: clique em **+** ao lado do prompt, depois **Plugins → Add marketplace**, informe `VitorCapeleti/ultron-orchestrator` e clique em **Add plugin**.

A partir de um clone local, para desenvolver:

```bash
git clone https://github.com/VitorCapeleti/ultron-orchestrator
claude --plugin-dir ./ultron-orchestrator
```
</details>

**2. Abra uma sessão nova** (ou rode `/reload-plugins` na atual).

**3. Use:**

```
/ultron adicionar autenticação por token na API de relatórios
```

Na primeira vez, o Ultron cria `~/.claude/ultron/config.json` com o perfil `equilibrado` e o modo `auto` (ele sugere o modo a cada tarefa). Para ver o painel lateral, deixe o terminal com pelo menos 110 colunas.

Para conferir a instalação, rode `claude plugin list`: `ultron@ultron-orchestrator` deve aparecer como **enabled**.

## Comandos

| comando | o que faz |
|---|---|
| `/ultron <tarefa>` | monta o fluxo e pede aprovação (no chat ou no dashboard) |
| `/ultron rápido qualidade <tarefa>` | o mesmo, com modo e perfil escolhidos, em qualquer ordem e com ou sem acento. Vale também `/ultron revisar rápido 123` |
| `/ultron revisar [PR]` | revisa uma PR como QA sênior. Aceita `owner/repo#N`, o link da PR ou linguagem natural ("revise o pr 123 do repositorio meu-app"). Sem argumento, lista as PRs que pedem a sua revisão |
| `/ultron agents` | lista os agentes revisores (um por repositório já revisado) |
| `/ultron dashboard` | abre o dashboard desta sessão no navegador |
| `/ultron status` | resumo da run desta sessão |
| `/ultron stop` | cancela a run |
| `/ultron` | retoma a run em andamento do ponto em que parou |

No chat, depois que o plano aparece, você pode responder `aprovar`, pedir mudanças ("troque o build para opus", "tire a etapa de docs", "mude para pensativo") ou editar pelo dashboard. O Ultron sempre para e espera essa resposta: o mod recusa uma aprovação pelo chat se você não escreveu nada depois que a versão atual do fluxo foi criada. Isso vale também quando você começa no plan mode, porque aceitar o plano para sair dele não aprova o fluxo.

## Dashboard de sessões

O mod registra toda sessão interativa do Claude Code (não as rodadas com `claude -p`) e mantém o dashboard de pé enquanto houver alguma aberta. Abra em `http://127.0.0.1:4477` ou com `/ultron dashboard`.

![Sessões abertas agrupadas por repositório](docs/sessoes.png)

- **Sessões**: as sessões abertas em cards, agrupadas por repositório, com o nome da sessão (o do `/rename` ou o título automático), a pasta, a branch e onde o fluxo está. O card leva à tela do fluxo. Numa sessão sem fluxo, **Definir fluxo** envia a tarefa para o terminal dela, onde roda como `/ultron <tarefa>`; o plano continua esperando a sua aprovação. Uma sessão com fluxo em andamento não recebe tarefa nova.
- **Finalizadas**: as sessões encerradas em que o Ultron trabalhou. **Continuar com nova tarefa** abre um terminal na pasta da sessão com `claude --resume <id>` (Windows e macOS; no Linux o dashboard mostra o comando para você rodar), e a tarefa começa assim que a sessão volta.
- **Em execução** (coluna lateral): as sessões abertas com fluxo não terminado (aguardando aprovação, aprovado, executando ou pausado).

![Sessões encerradas](docs/finalizadas.png)

**Sessões retomadas.** Uma sessão retomada pelo terminal volta a aparecer como aberta, seja com `claude --resume`, seja com `/resume` dentro de um Claude já aberto. Se ela tinha um fluxo sem terminar, o Ultron o retoma de onde parou. Depois de um `/clear`, a conversa nova também aparece como uma sessão aberta.

**Uma IA da Marvel por repositório.** A IA vale só para sessões dentro de um repositório git. O repositório é identificado pelo `origin` (`owner/repo`) ou, sem `origin`, pelo nome da pasta raiz. Cada repositório com sessão aberta ganha o nome e a cor de uma IA (JARVIS, F.R.I.D.A.Y., E.D.I.T.H., Jocasta, Visão, Karen, H.O.M.E.R., AIDA, Veronica, Dum-E), mostrados num holograma animado. Todas as sessões do repositório usam o mesmo nome (`JARVIS · 2` quando há mais de uma). Quando a última sessão do repositório fecha, o nome volta para o sorteio, e da próxima vez o repositório ganha outro. Sessões fora de um repositório git ficam no padrão: sem nome, com a cor neutra, num grupo "Sem repositório". O painel do terminal mostra a IA da sessão em que está.

**O Ultron.** No painel do terminal (12×16, estilo chibi) e no dashboard (32×32) ele muda de pose conforme o fluxo. Anda entre as ondas, ergue a garra enquanto os subagentes trabalham e cruza os braços esperando aprovação. Avaria quando algo falha e, no fim da jornada, para de pernas abertas, com a garra erguida e os olhos em brasa. As falas sarcásticas sobre o processo ficam em `core/quotes.ts`, são as mesmas no painel e no dashboard e trocam a cada 8s ou quando o fluxo anda.

![Fim da jornada](docs/fim-da-jornada.png)

## Cérebro

A memória de longo prazo do Ultron: um cofre de notas markdown em `~/.claude/ultron/cerebro/`, compatível com o Obsidian (dá para abrir a pasta como cofre).

![Uma nota do cérebro com backlinks, links e tags](docs/cerebro-nota.png)

- **Estrutura:** uma pasta por repositório (`<repo>/Projetos`, `Bug`, `Conceitos`, `Decisões`, o hub `<repo>.md` e o `Agente revisor.md`). Na raiz fica o que vale para todos: `Conceitos/`, `Insights/`, `Templates/`, `Regras do cérebro.md` e o índice `Cérebro.md`. Na primeira vez, o Ultron cria o cofre a partir de [`skills/ultron/references/cerebro/`](skills/ultron/references/cerebro/).
- **Quem usa:** só o Ultron lê e escreve. Os subagentes recebem dele só os trechos que servem à etapa. A exceção é a etapa de contexto da revisão de PR, que atualiza o `Agente revisor.md`.
- **Leitura pontual:** no Setup, o hub do repositório e uma busca (`brain search <termos>`), lendo só o que muda o plano, de preferência por seção (`brain read <nota> --section <seção>`). Ele nunca vaga pelo cofre.
- **Escrita por gatilho:** bug investigado, decisão com alternativas, conceito, insight entre repositórios e algo não óbvio do ambiente viram nota quando o fato se confirma. No fechamento de todo fluxo há uma passada obrigatória: o que faltou, mais uma linha no Registro do hub. O relatório final lista as notas criadas ou atualizadas, e o diário de bordo do fluxo mostra as notas lidas e escritas.
- **No dashboard:** a aba **Cérebro** tem a árvore de pastas, a nota renderizada e o botão Editar. Ao salvar, o dashboard avisa se a nota mudou desde que você a abriu, em vez de gravar por cima. Também tem busca, backlinks, links, tags e o grafo (`#/cerebro?grafo`). Dá para criar notas pelos templates, criar pastas, renomear (os `[[links]]` acompanham) e mandar para a lixeira do cofre (`.trash/`, sem apagar). Na tela de um fluxo, "Cérebro do repo" abre o hub do repositório.
- **Já tem um cofre num repositório?** Mova-o para `cerebro/<repo>/` e, se quiser manter o caminho antigo, deixe no lugar um link simbólico (ou junction, no Windows) para a pasta nova.

![O grafo do cérebro](docs/cerebro-grafo.png)

## O fluxo

```mermaid
flowchart LR
    A["/ultron &lt;tarefa&gt;"] --> B[Entender o escopo]
    B --> C["Classificar<br/>nota 0–10 → playbook"]
    C --> D["Montar o fluxo<br/>etapas · ondas · modelo/effort"]
    D --> E{"Gate<br/>aprovado?"}
    E -- "editar (chat ou dashboard)<br/>nova revisão" --> E
    E -- aprovado --> F["Onda 1<br/>subagentes em paralelo"]
    F --> G["Onda 2…N"]
    G --> H{Etapa falhou?}
    H -- "sim: escalate<br/>(+1 effort ou tier)" --> E
    H -- não --> I["Fechamento<br/>verificar · resumir · 🏁"]
```

1. **Entender**: uma busca rápida no repositório para medir o escopo.
2. **Classificar**: os sinais (arquivos tocados, ambiguidade, risco, código desconhecido, paralelismo, testes) viram uma nota de 0 a 10 e escolhem o playbook.
3. **Montar o fluxo**: cada etapa ganha um papel, e o papel define o agente, o modelo e o effort. O Ultron só foge do padrão com um motivo, e o motivo vai escrito no plano.
4. **Gate**: o plano aparece numa tabela no chat e no dashboard. Nada roda antes da aprovação.
5. **Ondas**: as etapas de uma onda rodam em paralelo, como subagentes. Antes de cada onda, o Ultron relê o plano (você pode ter editado no dashboard).
6. **Falha**: a etapa sobe um degrau (effort ou tier) e volta para aprovação. Há só uma nova tentativa; se falhar de novo, ele pergunta a você.
7. **Fechamento**: o Ultron integra, verifica e resume quais modelos e efforts foram usados.

### Playbooks

| playbook | quando | fluxo típico |
|---|---|---|
| `direct` | nota ≤ 2, tarefa clara | 1 etapa feita pelo próprio Ultron |
| `rescue` | bug, algo quebrado, teste falhando | scout → fixer → checker |
| `research` | a entrega é uma resposta, não código | scouts/researchers em paralelo → síntese |
| `audit` | revisar muitos arquivos, só leitura | checkers em paralelo por área → síntese |
| `scout-then-build` | nota 3–5, escopo claro | scout → builder → checker |
| `plan-build-check` | nota ≥ 6, ambíguo ou de alto risco | scout → planner → builders em paralelo → checker |
| `review` | revisar uma PR | contexto → auditoria + testes → validações → comentário |

### Modo e perfil

São dois eixos, que valem para todos os agentes do fluxo:

- **Modo** escolhe o effort e o tamanho do fluxo.
  - `rápido` desce um nível de effort (no máximo `medium`) e monta um fluxo enxuto: até 3 etapas, sem planejador e uma checagem só. Na revisão de PR, a auditoria e os testes da área mudada viram uma etapa, sem a onda de validações.
  - `padrão` usa os playbooks como estão.
  - `pensativo` sobe um nível (até `xhigh`), mapeia e planeja antes de construir e verifica à parte no fim. Na revisão de PR, cada achado é reproduzido e a validação usa o revisor crítico.
- **Perfil** escolhe o tamanho do modelo: `economia` desce um tier (o planejador fica no mínimo em sonnet), `equilibrado` fica na base e `qualidade` sobe um tier.

| combinação | builder | checker | planner |
|---|---|---|---|
| rápido + economia | haiku/low | haiku/medium | sonnet/medium |
| rápido + qualidade | opus/low | opus/medium | opus/medium |
| padrão + equilibrado | sonnet/medium | sonnet/high | opus/high |
| pensativo + equilibrado | sonnet/high | sonnet/xhigh | opus/xhigh |

**Como escolher:**
- **No comando:** as primeiras palavras do `/ultron`.
- **No dashboard:** o formulário de nova tarefa tem os seletores "Modo" e "Perfil", e a tela do fluxo troca os dois num plano já montado. A troca cria uma nova revisão.
- **No `config.json`:** os padrões `mode` e `profile`.

![Modo e perfil ao iniciar uma tarefa](docs/modos.png)

Com `mode: "auto"`, o padrão, o Ultron sugere o modo pela tarefa (correção simples → rápido; risco alto ou nota ≥ 7 → pensativo) e diz no plano que foi sugestão. `node bin/ultron.mjs roles --profile <p>` mostra a tabela completa. Etapas que você editou à mão não mudam quando o modo ou o perfil mudam.

### Papéis (perfil `equilibrado`, modo `padrão`)

| papel | agente | modelo | effort |
|---|---|---|---|
| scout (mapear/buscar) | Explore | haiku | low |
| researcher (docs/web) | general-purpose | sonnet | medium |
| planner (arquiteto) | Plan | opus | high |
| builder-simple (mecânico) | general-purpose | haiku | medium |
| builder | general-purpose | sonnet | medium |
| builder-complex | general-purpose | opus | high |
| checker | general-purpose | sonnet | high |
| checker-critical (segurança) | general-purpose | opus | high |
| fixer | general-purpose | sonnet | medium |
| writer (docs) | general-purpose | haiku | low |


### Exemplo de plano

```
onda | etapa      | papel            | execução        | modelo/effort
1    | map        | scout            | Explore         | haiku/low
1    | docs       | researcher       | general-purpose | sonnet/medium
2    | design     | planner          | Plan            | opus/high
3    | middleware | builder          | general-purpose | sonnet/medium
3    | routes     | builder-simple   | general-purpose | haiku/medium
3    | tests      | builder          | general-purpose | sonnet/medium
4    | review     | checker-critical | general-purpose | opus/high
5    | wrap       | builder          | Ultron (inline) | —
```

Só duas das oito etapas pedem Opus. O resto roda em Haiku ou Sonnet, com o effort que cada uma pede.

## Revisão de PR

O fluxo de revisão usa o mesmo motor, com quatro ondas:

1. **contexto** (researcher): lê a PR e a issue ligada, prepara um *worktree* limpo da PR fora do seu repositório e atualiza o **agente do repositório**.
2. **auditoria** (checker-critical) e **testes** (checker), em paralelo: corretude, segurança, código limpo, critérios de aceite; testes, typecheck, lint e build.
3. **validações**: tenta derrubar cada achado e reproduzi-lo. Falsos positivos são descartados.
4. **comentário** (o próprio Ultron): monta o texto, **mostra para você e só publica com o seu ok**, sempre como comentário. O agente nunca aprova nem mescla.

**Agente do repositório**: na primeira revisão de um repo, o Ultron cria `~/.claude/ultron/cerebro/<repo>/Agente revisor.md`, uma nota do cérebro, com um papel fixo de QA sênior e o *contexto do repo* (stack, comandos, CI, convenções, áreas sensíveis, armadilhas). A cada revisão esse contexto é atualizado. Cada subagente da run começa com um bloco curto que manda ler esse arquivo. O texto do bloco é fixo por repositório, então várias sessões do mesmo repositório revisam em paralelo sem atrapalhar umas às outras, inclusive no modo automático do Claude Code, que recusa chamadas alteradas por hook.

**Código da PR não é confiável**: as etapas que executam código (install, testes, build) pedem o seu ok explícito quando a PR vem de um fork. Mesmo com ok, as dependências são instaladas sem scripts de ciclo de vida (`npm ci --ignore-scripts` ou equivalente) e os hooks do git ficam desligados no worktree.

## Configuração local (o seu contexto)

O plugin é genérico. O que é da sua equipe fica na sua máquina, em `~/.claude/ultron/`, e nunca no plugin:

| arquivo | para quê |
|---|---|
| `config.json` | `profile` (perfil padrão), `mode` (`auto`, ou um modo fixo: `rapido`, `padrao`, `pensativo`), `port` (porta do dashboard, padrão `4477`), `defaultOwner` (owner usado quando você diz só o nome do repo, ex.: `"acme"`), `reposDir` (pasta onde ficam seus clones, para a revisão reaproveitá-los) |
| `review-comment.md` | o padrão de comentário de revisão da sua equipe (regras da organização, checks obrigatórios, tom, idioma). Quando existe, substitui o padrão genérico do plugin |
| `cerebro/` | o cérebro (ver [Cérebro](#cérebro)), com o agente revisor de cada repositório em `cerebro/<repo>/Agente revisor.md`. Você pode editar as notas à mão ou pela aba Cérebro. Agentes da versão anterior (`agents/<owner>__<repo>.md`) são movidos para lá sozinhos |

Exemplo de `config.json`:

```json
{
  "version": 1,
  "profile": "equilibrado",
  "mode": "auto",
  "port": 4477,
  "models": { "cheap": "haiku", "standard": "sonnet", "strong": "opus" },
  "defaultOwner": "acme",
  "reposDir": "/home/voce/projetos"
}
```

Para escrever o seu `review-comment.md`, comece copiando [`skills/ultron/references/review-comment.md`](skills/ultron/references/review-comment.md) e ajuste.

## Como funciona

```
skills/ultron/            a skill: o roteiro do orquestrador e seus playbooks (references/)
hooks/register.tsx        o mod: ativação, painel lateral, garantia do plano, ponte com o dashboard
core/run-core.ts          as regras da run (plano, revisões, gate, comandos); compartilhado
bin/ultron.mjs            a CLI que a skill chama (node bin/ultron.mjs help)
bin/lib/sessions.mjs      a lista de sessões do dashboard, as tarefas enviadas a elas e a reabertura de uma encerrada
bin/lib/names.mjs         a IA da Marvel de cada repositório com sessão aberta
bin/lib/brain.mjs         o cérebro: caminhos seguros, busca, links, backlinks e grafo
core/quotes.ts            as falas do Ultron, as mesmas no painel e no dashboard
dashboard/                servidor local (server.mjs) e página (index.html, app.js, sprite.js, holo.js, brain.js, markdown.js, brain-holo.js)
```

- **Presença**: em toda sessão interativa o mod grava `~/.claude/ultron/sessions/<id>.json` (pasta, branch, repositório e um batimento a cada 3s; `endedAt` quando a sessão fecha), abre o painel e sobe o dashboard. Ele também segue a troca de sessão feita por `/resume` e `/clear` no mesmo processo. O servidor guarda as IAs atribuídas em `~/.claude/ultron/names.json`.
- **Tarefas do dashboard**: o dashboard grava a tarefa em `sessions/<id>.task.json`, e o mod daquela sessão a roda como `/ultron <tarefa>` uma única vez.
- **Ativação do fluxo**: digitar `/ultron`, receber uma tarefa do dashboard ou a primeira chamada da CLI liga o fluxo naquela sessão.
- **Uma fonte da verdade**: `~/.claude/ultron/runs/<sessão>/run.json` só é escrito pelo mod. A CLI e o dashboard anexam comandos em `inbox.jsonl` e esperam a confirmação. Se a sessão não estiver mais aberta, a própria CLI ou o dashboard aplicam o comando.
- **Tag das etapas**: um subagente com `description: "ultron:<id> …"` pertence à etapa `<id>`. O mod liga a chamada à etapa, aplica o plano, acompanha o início e o fim e registra o consumo de tokens. O Ultron já escreve na chamada o modelo, o effort, o tipo de agente e o bloco do agente do repositório; o mod só a altera quando falta algo, porque o modo automático recusa uma chamada que um hook mudou.

## Segurança

- O dashboard escuta **só no loopback** (`127.0.0.1` e `::1`). Ele recusa pedidos cujo `Host` não seja `127.0.0.1:<porta>` ou `localhost:<porta>`, o que protege contra DNS rebinding.
- Os comandos do dashboard exigem `POST` com `Origin` da própria página e `Content-Type: application/json`, então formulários de outros sites não conseguem enviá-los. O corpo é limitado a 256 KB.
- O dashboard só aceita comandos de decisão (aprovar, editar, pausar…). Marcar etapas como feitas, gravar planos e concluir a run ficam com a sessão.
- Uma aprovação pelo chat só vale depois que você escreveu no terminal (ou pelo Remote Control) depois da revisão atual do plano. Mensagens que o próprio plugin envia, notificações e a aprovação do plan mode não contam.
- Nada é enviado para fora da sua máquina. O plugin não guarda tokens; os subagentes recebem a regra de não imprimir segredos, e o comentário de revisão é limpo de segredos e caminhos locais antes de você vê-lo.
- O mod não registra ferramentas nem seções de prompt. Nas sessões sem fluxo ele só registra a presença e desenha o painel.
- Uma tarefa enviada pelo dashboard é limpa (sem caracteres de controle, até 4.000 caracteres) e roda como `/ultron <tarefa>`, então o plano dela também espera a sua aprovação.
- Para reabrir uma sessão encerrada, a pasta e o id chegam ao terminal pelo ambiente, nunca por uma linha de comando montada. Uma pasta com caracteres que o terminal interpretaria é recusada.
- As edições de etapa vindas do dashboard só alteram os campos editáveis (título, papel, execução, tipo de agente, modelo, effort, onda e dependências), com tipos validados. O nome de um repositório é validado antes de virar caminho de arquivo.
- **Atenção ao agente do repositório**: o `## Contexto do repo` é escrito por subagentes a partir do código e das PRs, e entra no prompt das próximas revisões. Os subagentes são instruídos a tratar o código da PR como dado e não como instrução, mas, como em qualquer agente que lê conteúdo de terceiros, vale abrir esse arquivo de vez em quando e conferir o que está lá.
- A API do cérebro só lê e escreve arquivos `.md` dentro de `~/.claude/ultron/cerebro/`: caminhos com `..`, absolutos ou fora do cofre são recusados, e apagar manda para `.trash/`.
- O servidor se desliga depois de 30 minutos sem uso, desde que não haja nenhuma sessão aberta.

## Desenvolvimento

```bash
claude plugin validate .            # manifesto e hooks
claude plugin test .                # testes do mod (tests/*.test.tsx)
node --test tests/node/*.spec.mjs   # núcleo, CLI e servidor
```

Para isolar o estado durante os testes, use `ULTRON_HOME=<pasta>` (no lugar de `~/.claude/ultron`) e `ULTRON_PORT=<porta>`.

## Desinstalar

```
/plugin uninstall ultron
```

Depois, se quiser, apague `~/.claude/ultron/` (configuração, cérebro e histórico das runs).

## Licença

[MIT](LICENSE)
