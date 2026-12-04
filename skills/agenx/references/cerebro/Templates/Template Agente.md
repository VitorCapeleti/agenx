---
tipo: agente
nome: {{title}}
escopo: repo
repo: {{repo}}
papel: builder
descricao: Uma linha sobre o que este agente faz.
simples: sonnet/medium
media: sonnet/high
complexa: opus/high
criado: {{date}}
atualizado: {{date}}
tags: [agente]
---

# {{title}}

Hub: [[{{hub}}]]

Uma linha sobre o que este agente faz.

## Faixas

| complexidade da tarefa | modelo/effort |
|---|---|
| simples (0–3) | sonnet/medium |
| média (4–6) | sonnet/high |
| complexa (7–10) | opus/high |

O perfil da run sobe ou desce um tier de modelo, e o modo sobe ou desce um nível de effort. As faixas valem pelo frontmatter (`simples`, `media`, `complexa`); a tabela é só para ler.

## Papel

O que o agente é, como trabalha, o que nunca faz e o que entrega no fim.

## Contexto

<!-- o que este agente precisa saber do repositório ou do domínio; o agenX atualiza quando uma jornada confirma algo -->

## Histórico

- {{date}}: criado
