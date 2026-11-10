# Roteamento do Ultron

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
| `direct` | nota ≤ 2, tarefa clara | 1 etapa `inline` |
| `rescue` | algo quebrado, bug, falha de teste | scout (haiku/low) → fixer (sonnet) → checker |
| `research` | a entrega é uma resposta, não código | scouts/researchers em paralelo → síntese `inline` |
| `review` | a tarefa é revisar/auditar uma PR (achar erros e vulnerabilidades, dizer se pode mergear) | segue [review.md](review.md): contexto (via agente do repo) → auditoria + testes em paralelo → validações → comentário; template em `plans/review-pr.json` |
| `audit` | revisar/auditar muitos arquivos, só leitura | vários scouts ou checkers em paralelo, um por área → síntese `inline` |
| `scout-then-build` | nota 3–5, escopo claro | scout → builder → checker |
| `plan-build-check` | nota ≥ 6, ou ambíguo, ou risco alto | scout → planner (opus/high) → builders em paralelo por área → checker (crítico se risco alto) |

## Regras de escolha do papel

- **Builder**: `builder-simple` para mudança mecânica (renomear, ajustar config, CRUD seguindo um padrão que já existe); `builder` para o caso comum; `builder-complex` quando cruza camadas ou exige decisão de design no caminho.
- **Checker**: `checker-critical` quando o playbook ou o risco pede (dados, auth, segurança); senão `checker`.
- **Inline** (o próprio Ultron, no modelo da sessão): síntese final, integração entre etapas, decisões que precisam do contexto da conversa. Etapa inline não lança subagente.
- Prefira **menos etapas**: cada subagente começa sem contexto e paga para se orientar. Não divida o que um único builder faz bem.
- Perfil: o que o usuário pediu, senão `DEFAULT_PROFILE`. `economia` desce um tier de modelo, `qualidade` sobe um; o effort fica com o modo.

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
