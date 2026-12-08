# Roteamento do agenX

Como sair da tarefa para o plano. A tabela papel → agentType/modelo/effort vem de `<CLI> roles` (modelo pelo perfil, effort por modo); aqui ficam os sinais, o modo, os playbooks e o formato do plano.

## Sinais → nota de complexidade (0–10)

Some os pontos que se aplicam:

| sinal | pontos |
|---|---|
| mexe em 1–3 arquivos de uma área | 0 |
| mexe em 4–10 arquivos ou 2+ áreas | +2 |
| mexe em 10+ arquivos, migração, refactor transversal | +4 |
| requisito ambíguo, precisa decidir arquitetura | +2 |
| risco alto: dados, auth, segurança, pagamento, produção | +2 |
| código desconhecido, precisa mapear antes | +1 |
| precisa de pesquisa externa (docs, APIs) | +1 |
| dá para dividir em partes independentes | +1 |
| sem testes para verificar | +1 |

Limite a nota a 10.

## Modo e formato do fluxo

**Escolher o modo** (só quando o usuário não disse e `DEFAULT_MODE` é `auto`):

- `rapido`: nota ≤ 3 e nada de risco alto. Correção simples, ajuste pontual, revisão de PR pequena (até ~150 linhas, sem auth, dados, pagamento ou migração).
- `pensativo`: nota ≥ 7, ou risco alto (dados, auth, segurança, pagamento, produção, migração), ou requisito ambíguo que pede decisão de arquitetura.
- `padrao`: o resto.

**O formato que cada modo pede** (o playbook continua vindo da tabela abaixo; o modo ajusta quantas etapas ele tem):

| modo | formato |
|---|---|
| `rapido` | o mínimo que entrega com segurança: até 3 etapas e 3 ondas. Sem `planner` (o builder decide no caminho, ou você decide inline); sem scout se a sua leitura do Setup já mapeou o terreno; uma checagem só no fim, ou nenhuma se o builder roda os testes e você confere o diff. Nota ≤ 2 vira `direct`. |
| `padrao` | os playbooks como estão. |
| `pensativo` | mapear e planejar antes de construir, mesmo em nota 3–5: scout → `planner` → builders → checagem. Checagem com `checker-critical` quando houver risco, e uma etapa de verificação separada (rodar a suíte, regressão, casos de borda) antes de fechar. Em pesquisa, um segundo researcher confere as fontes do primeiro. |

O modo não troca o papel de uma etapa: quem fica mais forte ou mais leve é o effort (pelo modo) e o modelo (pelo perfil).

## Playbooks

Escolha o primeiro que encaixa; `review` tem precedência sobre todos (revisar uma PR nunca é `direct`, `research` nem auditoria genérica):

| playbook | quando | fluxo típico |
|---|---|---|
| `direct` | nota ≤ 2, tarefa clara | 1 etapa `inline` (`inlineReason: "direct"`) |
| `rescue` | algo quebrado, bug, falha de teste | scout (haiku/low) → fixer (sonnet) → checker |
| `research` | a entrega é uma resposta, não código | scouts/researchers em paralelo → síntese `inline` (`sintese`) |
| `review` | a tarefa é revisar/auditar uma PR (achar erros e vulnerabilidades, dizer se pode mergear) | segue [review.md](review.md): contexto (via agente do repo) → auditoria + testes em paralelo → validações → comentário; template em `plans/review-pr.json` |
| `audit` | revisar/auditar muitos arquivos, só leitura | vários scouts ou checkers em paralelo, um por área → síntese `inline` (`sintese`) |
| `scout-then-build` | nota 3–5, escopo claro | scout → builder → checker |
| `plan-build-check` | nota ≥ 6, ou ambíguo, ou risco alto | scout → planner (opus/high) → builders em paralelo por área → checker (crítico se risco alto) |

## Regras de escolha do papel

- **Builder**: `builder-simple` para mudança mecânica (renomear, ajustar config, CRUD seguindo um padrão que já existe); `builder` para o caso comum; `builder-complex` quando cruza camadas ou exige decisão de design no caminho.
- **Checker**: `checker-critical` quando o playbook ou o risco pede (dados, auth, segurança); senão `checker`.
- **Inline** (o próprio agenX, no modelo da sessão, o mais caro do fluxo): só com um `inlineReason`, e a CLI recusa sem ele:
  - `ok`: ação que precisa do ok do usuário e que você executa: `git push`, `gh pr create`/`ready`, publicar comentário, falar com o PO no GitHub, mover o Trello. Só a ação: o que vem antes dela é de um agente;
  - `humano`: passo que o usuário faz (você para e entrega o comando);
  - `sintese`: a síntese final curta, juntando o que as etapas entregaram;
  - `direct`: o playbook `direct` inteiro.
  Todo o resto é de um agente, mesmo quando parece rápido: worktree e branch (`Integrador`), rodar baterias e portões (`Testador`), aplicar achados e correções (`Dev`), code review (um checker), commits, corpo da PR, comentário e acompanhar o CI (`Integrador`).
- **Agentes de execução** (globais, no cérebro): `Integrador` (commits, corpo da PR, comentário, CI; nunca publica), `Testador` (baterias de verificação) e `Dev` (muda código). Eles vêm com o plugin (`references/agents/execucao.json`): se o cérebro ainda não os tem, a CLI os propõe sozinha quando o plano usa o nome deles, e eles vão para o cérebro com a aprovação. Use-os antes de propor um agente novo.
- **Git e GitHub:** o `Integrador` prepara (commits, texto em arquivo, estado do CI) e você publica numa etapa `inline` com `inlineReason: "ok"` logo depois, com o ok do usuário. Por isso, num fluxo que termina em PR, as duas últimas etapas costumam ser `integrar` (Integrador) → `publicar` (inline ok).
- Prefira **menos etapas**: cada subagente começa sem contexto e paga para se orientar. Não divida o que um único builder faz bem.
- **Toda etapa de subagente é um agente do time** (`agentName`): um do cérebro (`<CLI> agents`) ou um novo, proposto em `newAgents`. O papel da tabela vem do agente; ele guia a escolha do agente e as faixas de um agente novo. Só as etapas `inline` (o agenX) ficam sem agente.
- Perfil: o que o usuário pediu, senão `DEFAULT_PROFILE`. `economia` desce um tier de modelo, `qualidade` sobe um; o effort fica com o modo. Em `economia`, nada passa de sonnet no plano, nem fixado à mão, exceto `planner` e `checker-critical` (a CLI baixa sozinha); acima disso, só o usuário, editando no dashboard ou pedindo.
- **Papel × agente:** o modelo e o effort de uma etapa são os do **papel** (pelo perfil e pelo modo), limitados pela faixa do agente: cada um fica no menor dos dois. O agente traz o contexto; o papel diz quanto a etapa custa. Por isso, escolha o papel da etapa pelo trabalho dela (`"role"` na etapa), mesmo com um agente forte: o Revisor QA numa etapa `researcher` roda em sonnet/medium.

## Formato do plano (`plan --file`)

```json
{
  "goal": "Adicionar endpoint /health com testes",
  "playbook": "scout-then-build",
  "profile": "equilibrado",
  "flowMode": "padrao",
  "complexity": 4,
  "rationale": "Escopo claro em 2 áreas (rotas e testes); um builder sonnet dá conta, scout barato mapeia antes.",
  "steps": [
    { "id": "map", "title": "Mapear rotas e padrão de testes", "role": "scout", "wave": 1 },
    { "id": "build", "title": "Implementar /health e testes", "role": "builder", "wave": 2, "dependsOn": ["map"] },
    { "id": "check", "title": "Rodar a suíte e revisar o diff", "role": "checker", "wave": 3, "dependsOn": ["build"] }
  ]
}
```

`flowMode`: `rapido` | `padrao` | `pensativo` (sem ele, o modo fixado no `config.json`, ou `padrao`). Campos opcionais por etapa: `model`, `effort`, `agentType`, `mode` (`agent` | `inline`, que é outra coisa: quem executa a etapa). Sem eles, vale o padrão do papel no perfil e no modo. `id`: minúsculas, dígitos e hífen. Uma etapa só pode depender de etapas de ondas anteriores; etapas da mesma onda rodam em paralelo.

### Com agentes do cérebro

```json
{
  "goal": "Adicionar endpoint /health com testes",
  "playbook": "scout-then-build",
  "complexity": 4,
  "newAgents": [
    {
      "name": "Auditor de segurança",
      "scope": "global",
      "role": "checker-critical",
      "description": "Audita mudanças em auth, dados e entradas externas; aponta a falha com arquivo:linha e como explorar.",
      "instructions": "Você audita a segurança do diff da etapa... (o papel, como trabalha, o que nunca faz, o que entrega)",
      "bands": { "simples": "sonnet/high", "media": "opus/high", "complexa": "opus/xhigh" }
    }
  ],
  "steps": [
    { "id": "build", "title": "Implementar /health e testes", "agentName": "Dev", "wave": 1 },
    { "id": "sec", "title": "Auditar o endpoint", "agentName": "Auditor de segurança", "wave": 2, "dependsOn": ["build"] }
  ]
}
```

- `agentName`: obrigatório em toda etapa que não é `inline`; um agente do time (`<CLI> agents`) ou um dos `newAgents`. Sem `role` na etapa, vale o papel do agente. O modelo e o effort são os do papel, limitados pela faixa do agente para a `complexity` (0–3 `simples`, 4–6 `media`, 7–10 `complexa`), ambos deslocados pelo perfil e pelo modo.
- `inlineReason`: obrigatório em etapa `mode: "inline"` (`ok` | `humano` | `sintese` | `direct`, ver "Regras de escolha do papel"). `model`/`effort` na etapa só com um motivo, que vai no `title` ou no `rationale`.
- `newAgents`: até 10; `name` com letras, dígitos, espaço, ponto e hífen (até 40, nunca `agenX` nem `Você`); `scope` `repo` (vai para `<repo>/Agentes/`) ou `global` (vai para `Agentes/` na raiz); `role` é um dos papéis da tabela; `bands` em `modelo/effort`. Um nome que já existe no cérebro é recusado: use o agente que existe.
