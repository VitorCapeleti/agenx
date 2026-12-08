# Playbook `review`: revisão de PR como QA sênior

Objetivo: achar erros e vulnerabilidades numa PR, avaliar se o código é limpo e seguro e se pode ser mergeado. Cada repo tem o seu **agente revisor** (ver "Agente do repo"): mesma configuração para todos, mais o contexto do repo. Entrada: `owner/repo#N`, URL da PR, linguagem natural ou nada.

## Entrada

- `owner/repo#N`: extraia `repo` e `N`.
- URL `github.com/<owner>/<repo>/pull/<N>`: extraia `owner`, `repo` e `N`.
- Linguagem natural ("revise o pr 123 do repositorio meu-app", "PR 45 da api-pagamentos"): extraia o nome do repo e o número. Nome sem owner: use `DEFAULT_OWNER` (de `<CLI> session`, vindo de `defaultOwner` no `config.json`); se for `none`, pergunte o owner ao usuário. Confirme com `gh repo view <owner>/<repo> --json nameWithOwner`, e use dali o `owner/repo` com a grafia exata (ele vira o nome do arquivo do agente); se não existir, pergunte ao usuário o repo certo e espere.
- Sem argumento: rode `gh search prs --review-requested=@me --state=open --json repository,number,title,url`, mostre a lista e pergunte qual revisar. Encerre o turno e espere.
- Número sem repo: use o repo do diretório atual (`gh repo view --json nameWithOwner`).
- Descubra o título com `gh pr view <N> -R <repo> --json title,author,isCrossRepository,headRefOid,additions,deletions,files` e substitua o placeholder do `goal` do template antes de gravar.
- Com `owner/repo` definido, rode `<CLI> agent <owner/repo> --init` (cria o arquivo do agente se faltar; imprime `AGENT_FILE` e `AGENT_STATE: novo|existente`) e diga em uma linha: repo conhecido (agente existente, com a data da última revisão e o nº de PRs em `prs_revisadas`) ou repo novo (o agente foi criado e será preenchido na onda 1). Grave o plano com `"agent": "<owner/repo>"` no topo.

## Ajuste de plano (antes do gate)

Grave o `flowMode` e o `profile` (ver "Modo e perfil" no SKILL.md; sem modo pedido e com `DEFAULT_MODE: auto`, sugira pelo tamanho e pelas áreas da PR). Cada modo pede um formato:

- `rapido` (code review rápido): `contexto` → uma etapa `checker` só, que audita e roda os testes da área mudada (`auditoria` com role `checker`, remova `testes` e `validacoes`, ajuste `dependsOn`) → `comentario` → `publicar`. Achados só com evidência no diff; o que não der para confirmar vai como pergunta no comentário.
- `padrao`: o template como está.
- `pensativo`: o template com `validacoes` em `checker-critical`, testes completos (suíte inteira, typecheck, lint, build) e cada achado reproduzido antes de entrar no comentário.

Depois, olhe o tamanho e as áreas da PR e ajuste; diga o ajuste no `rationale`:

- Repo/PR toca auth, dados, pagamento, ou diff > 400 linhas: mantenha `auditoria` em `checker-critical` (já é o padrão do template), considere `validacoes` também `checker-critical` e `complexity` 7+.
- PR trivial (só docs/config, < 50 linhas): junte auditoria e testes numa etapa `checker` só (remova `testes`, ajuste `dependsOn`) e marque `validacoes` como `skipped` (`<CLI> step validacoes skipped --note "PR trivial"`) ao chegar nela.
- Caso comum: use o template como está.

**Código não confiável.** `testes` e `validacoes` executam o código da PR na sua máquina (install, testes, build). Na apresentação do plano, diga isso numa linha. Se a PR vem de fork (`isCrossRepository: true`) ou de autor de fora da org, peça um ok explícito para executar; sem ele, ajuste o `title` dessas etapas para "só leitura" e elas não instalam nem rodam nada. Mesmo com ok: instale sem scripts de ciclo de vida (`npm ci --ignore-scripts` ou equivalente) e só rode scripts que existam também na branch base.

## Regras comuns a todo subagente

Inclua no prompt: objetivo e critério de pronto da etapa; caminhos (worktree, arquivo do agente); o briefing das ondas anteriores; e as regras. Comece o prompt com o `AGENT_BLOCK` (de `<CLI> agent` ou `<CLI> status`), copiado igual, e uma linha em branco: ele manda o subagente ler o arquivo do agente, que traz o papel e o contexto do repo. Não cole o conteúdo do arquivo.

As etapas de análise rodam como o Revisor QA do repo (`"agentName": "Revisor QA"` no template), então depois do `AGENT_BLOCK` vem o `TEAM_BLOCK` dele (também do `status`): é com ele que o revisor fala no canal e na DM. O modelo e o effort vêm do **papel** de cada etapa, e a faixa do Revisor QA é só o teto: `contexto` (researcher) roda em sonnet/medium, `testes` e `validacoes` (checker) em sonnet/high e só a `auditoria` (checker-critical) em opus. O comentário é montado pelo Integrador (agente global de execução). O usuário pode mudar tudo por etapa na aba Fluxo.

- não fazer commit, push nem abrir PR;
- não comentar, aprovar nem alterar nada na PR/GitHub (só leitura via `gh`);
- não lançar subagentes;
- não editar o repo do usuário (no clone dele, só `git fetch` e `git worktree add/remove`); no worktree só arquivos temporários;
- não imprimir nem copiar segredos (tokens, `.env`, variáveis de ambiente) para a resposta;
- responder com resumo + evidências (comando e saída real, arquivo:linha).

## Onda 1: `contexto` (researcher)

Faz:

1. Contexto do repo, no arquivo apontado pelo bloco `<agente-do-repo>` do seu prompt (`AGENT_FILE`, `~/.claude/agenx/cerebro/<repo>/Agentes/Revisor QA.md`). Releia o arquivo logo antes de editar: outras sessões do mesmo repo podem tê-lo mudado. Edite **só** a seção `## Contexto do repo` e o frontmatter; nunca o `## Papel`.
   - Agente existente: veja `ultima_revisao` e atualize só o que mudou desde então (`git log --since`, mudanças em CI, CLAUDE.md, dependências).
   - Agente novo (arquivo só com o template): preencha o Contexto inteiro: mapeie o projeto (stack, estrutura, comandos de teste/typecheck/lint/build, CI em `.github/workflows`, CLAUDE.md/AGENTS.md/CONTEXT.md/ADRs, convenções, áreas sensíveis como auth, dados, pagamento) nas subseções que o template já traz.
2. Leia a PR: `gh pr view <N> -R <repo>`, `gh pr diff <N> -R <repo>`, `gh pr checks <N> -R <repo>`; e a issue ligada (`Closes #N`) com critérios de aceite e definição de pronto.
3. Worktree limpo da PR fora do repo do usuário. Clone base: o clone local `<REPOS_DIR>/<nome-do-repo>` (de `<CLI> session`; ignore se `none`) se existir e o `origin` dele for `<owner>/<repo>`; senão `~/.claude/agenx/clones/<owner>__<repo>` (`gh repo clone` se faltar). No clone base, sem checkout nem troca de branch:
   - `git fetch origin pull/<N>/head` e confira que `git rev-parse FETCH_HEAD` é o `headRefOid` da PR;
   - `git -c core.hooksPath=/dev/null worktree add --detach ~/.claude/agenx/worktrees/<owner>__<repo>-pr<N> <sha>` (hooks desligados: o `.husky` da PR não roda no checkout).

Pronto quando: o Contexto do agente está atualizado e entrega um **briefing** com resumo da PR, issue e critérios de aceite, stack e comandos, convenções, áreas sensíveis, estado dos checks, caminho do clone base, caminho do worktree e sha7.

## Onda 2 (em paralelo, só leitura no código da PR)

**`auditoria` (checker-critical)**: no worktree, avalie corretude; segurança (injeção, authz, segredos, validação de entrada, dados sensíveis, concorrência); código limpo e padrões do repo; cada critério de aceite, um a um; o que a PR pode ter quebrado em volta (busque usos dos símbolos alterados). Pronto quando cada achado traz arquivo:linha, severidade (escala do arquivo `REVIEW_COMMENT`; no padrão do plugin, a seção 3), se é reprodutível e como, e a lista de critérios de aceite com atendido/não atendido.

**`testes` (checker)**: no worktree, respeitando a regra de código não confiável acima, instale dependências se preciso e rode testes, typecheck, lint e build com os comandos do briefing. Avalie a cobertura do código novo e se o CI roda os testes; reporte o estado de `gh pr checks`. Pronto quando traz, por comando, o resultado e a saída real relevante, mais a avaliação de cobertura e do CI.

## Onda 3: `validacoes` (checker)

Receba os achados e as saídas das duas etapas da onda 2. Para cada achado, tente refutá-lo: releia o código, busque usos, e tente reproduzir com teste temporário **sem commit** no worktree, guardando a saída real. Descarte falsos positivos, ajuste severidades e registre o que não deu para reproduzir. Pronto quando entrega a lista final confirmada (achado, severidade, evidência com saída real, recomendação) e a lista dos descartados com o motivo.

## Onda 4: `comentario` (Integrador)

O Integrador monta o comentário a partir da lista final da `validacoes`, seguindo o arquivo `REVIEW_COMMENT` de `<CLI> session` (o padrão local do usuário, se ele criou um; senão [review-comment.md](review-comment.md)). Passe no prompt o caminho desse arquivo, a lista confirmada e o caminho do arquivo de saída (no seu scratchpad). Ele tira das saídas coladas segredos, tokens e caminhos locais e **não publica nada**. Pronto quando o arquivo existe e segue o padrão.

## Onda 5: `publicar` (inline, `inlineReason: ok`)

1. Leia o arquivo do Integrador e confira que ele segue o padrão e não tem segredos nem caminhos locais.
2. Mostre o texto ao usuário no chat e **espere o ok explícito** (encerre o turno; a etapa fica `running`). Aplique ajustes que ele pedir. Aprovar o plano no gate não vale como ok para publicar.
3. Só então publique: `gh pr review <N> -R <repo> --comment --body-file <arquivo>`. Nunca `--approve`; `--request-changes` só se o usuário mandar.
4. Atualize o agente do repo (`AGENT_FILE`): frontmatter `atualizado`, `ultima_revisao` e `prs_revisadas`; uma linha no Histórico de revisões (`- #N (AAAA-MM-DD): veredito`); e as armadilhas aprendidas (falsos positivos, comandos que funcionaram) em Armadilhas conhecidas. Reescreva, não só anexe; nada de segredos. Não altere o Papel.
5. Remova o worktree: no clone base, `git worktree remove --force <worktree>` e `git worktree prune`.

Pronto quando o comentário foi publicado (ou o usuário decidiu não publicar), o agente do repo está atualizado e o worktree removido.

## Fechamento e interrupção

- No fechamento normal do SKILL.md, não rode os testes de novo (o worktree já foi removido): o `finish --summary` traz o veredito e se o comentário foi publicado.
- Se a run for cancelada (`stop`, dashboard) ou falhar antes da onda 5: remova o worktree (passo 5 acima) e não publique nada.

## Agente do repo

Arquivo: `~/.claude/agenx/cerebro/<repo>/Agentes/Revisor QA.md`, uma nota do cérebro e um agente do time do repositório (aparece na aba Cérebro do dashboard e em `<CLI> agents`), criado por `<CLI> agent <owner/repo> --init` a partir de [agent-template.md](agent-template.md). Tem o frontmatter (`name`, `nome`, `papel`, as faixas `simples`/`media`/`complexa`, `repo`, `criado`, `atualizado`, `ultima_revisao`, `prs_revisadas`), o `## Papel` (revisor QA sênior, regras, padrão de comentário; igual em todos os repos) e o `## Contexto do repo` (o que muda de repo para repo).

Com `"agent": "<owner/repo>"` no plano, toda etapa `agent` da run começa pelo `AGENT_BLOCK`, o bloco `<agente-do-repo repo="..." arquivo="...">` que manda o subagente ler o arquivo. O texto do bloco é fixo por repo, e não muda quando o arquivo muda, então várias sessões do mesmo repo rodam em paralelo sem atrapalhar umas às outras. Escreva o bloco você mesmo, igual ao que a CLI imprime. Se ele faltar, o mod o acrescenta, mas no modo automático uma chamada alterada por hook é recusada e precisa ser reenviada.

Quem edita: a onda 1 atualiza o Contexto e a onda 5 fecha o ciclo. É a única nota do cérebro que um subagente escreve (a de contexto); o resto do cérebro segue as regras do SKILL.md. Os achados da revisão que valem além da PR (um bug real do repo, uma decisão, uma armadilha) vão para as notas do repositório no fechamento. Alvo: menos de 150 linhas com tudo preenchido. Histórico: 1 linha por PR. Reescreva a cada revisão; nunca grave segredos.

## Vários repositórios / sessão pai

A sessão do agenX é a sessão pai: o usuário pede "revise o pr N do repositorio X" e o agenX roda a revisão com o agente do repo X. Cada PR é uma run do agenX com o agente do seu repo. A run é única por sessão, então revise uma PR por vez; para revisar outra, termine ou cancele a atual (`stop`). `<CLI> agents` lista os repos conhecidos.
