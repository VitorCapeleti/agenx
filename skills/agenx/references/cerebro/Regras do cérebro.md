---
tipo: regras
criado: {{date}}
atualizado: {{date}}
---

# Regras do cérebro

Este cofre é a memória de longo prazo do agenX. Ele guarda o que os repositórios não guardam: como um bug foi
caçado, por que uma escolha venceu as outras, o que um conceito significa num projeto e como as peças se
ligam. Fica só nesta máquina, em `~/.claude/agenx/cerebro/`, e abre também no Obsidian.

O índice é [[Cérebro]].

## Estrutura

| Onde | O que guarda |
|---|---|
| `<repo>/` | uma pasta por repositório em que o agenX trabalhou |
| `<repo>/Projetos/` | os hubs: a visão do repositório (o hub principal leva o nome do projeto) e de cada área que juntou três notas ou mais |
| `<repo>/Bug/` | investigações de bugs, resolvidas ou não: `Bug <sintoma>` |
| `<repo>/Conceitos/` | o que um conceito significa *neste* repositório |
| `<repo>/Decisões/` | escolhas técnicas e o raciocínio: `Decisão <a escolha feita>` |
| `<repo>/Agentes/` | os agentes do repositório (um por nota: papel, modelo/effort por complexidade, contexto), entre eles o `Revisor QA` das PRs |
| `Agentes/` | os agentes que servem a qualquer repositório |
| `Conceitos/` | entendimentos técnicos que valem para qualquer repositório |
| `Insights/` | aprendizados de um repositório que servem a outros: `Insight <o aprendizado>` |
| `Templates/` | o modelo de cada tipo de nota |

Uma nota vai para a pasta do repositório quando só faz sentido lá. Vai para a raiz quando ajudaria em outro
repositório: um conceito, uma armadilha de ferramenta, um padrão que funcionou.

## Ler: pontual, nunca vagar

- **No começo de uma tarefa:** o hub do repositório e **uma** busca com os termos da tarefa (módulo, classe,
  mensagem de erro, conceito, número da issue): `<CLI> brain search <termos>`.
- **Leia só o que a busca trouxe e serve à tarefa**, de preferência a seção (`<CLI> brain read <nota>
  --section <seção>`). Três notas bastam na maioria das tarefas.
- **Não abra notas para "conhecer o cofre".** Uma nota que não muda o plano não precisa ser lida.
- Antes de investigar um bug, procure um sintoma parecido. Antes de propor uma decisão, procure as
  decisões e os ADRs do repositório.

## Escrever: quando o fato se confirma

| Aconteceu | O que fazer |
|---|---|
| Um bug foi investigado (resolvido, abandonado ou ainda aberto) | criar ou atualizar `<repo>/Bug/Bug <sintoma>` |
| Uma escolha técnica foi feita com alternativas descartadas | criar `<repo>/Decisões/Decisão <escolha>` |
| Um conceito precisou ser entendido e vai voltar | criar ou completar o conceito (no repositório ou na raiz) |
| Algo não óbvio do ambiente (build, CI, ferramenta, SDK) | anotar no conceito ou no hub da área |
| Um aprendizado serve a outros repositórios | criar `Insights/Insight <aprendizado>` |
| Um trabalho significativo terminou (PR, issue, marco) | atualizar o hub: links novos e uma linha no Registro |
| Uma nota se mostrou errada ou foi superada | corrigir; se superada, `status: substituida` e link para a nova |

Escreva quando o fato fica estabelecido, não só no fim: o contexto pode ser resumido no meio do caminho.

## O que não entra

- **Segredo:** token, senha, chave, conteúdo de `.env`.
- **Dado pessoal de verdade.** Exemplo é sempre inventado.
- **Cópia do repositório:** ADR, spec e código já estão versionados. A nota linka o arquivo e guarda só o
  que falta lá: o porquê, o caminho percorrido, o que deu errado.
- **Narrativa da conversa** e log inteiro. Do log, só o trecho que identifica o erro.
- **Palpite como fato.** Hipótese não confirmada vai num callout `> [!question]`.

## Como escrever

- **Buscar antes de criar.** Se já existe nota do assunto, atualize ela.
- **Frontmatter em toda nota**, com `atualizado` renovado a cada mudança:

  ```yaml
  ---
  tipo: bug | decisao | conceito | insight | hub
  status: (ver abaixo)
  criado: 2026-01-31
  atualizado: 2026-01-31
  repo: owner/repo
  tags: []
  aliases: []
  fontes: []
  ---
  ```

  | tipo | status |
  |---|---|
  | `bug` | `investigando`, `resolvido`, `abandonado` |
  | `decisao` | `proposta`, `aceita`, `substituida` |
  | `conceito`, `insight` | `rascunho`, `estavel` |
  | `hub` | `ativo`, `arquivado` |

- **As seções** de cada tipo estão em `Templates/`. Seção sem conteúdo sai da nota.
- **Datas absolutas** (`2026-01-31`), nunca "ontem".
- **O vocabulário do repositório** (o glossário dele, se houver).
- **Curto e factual**, em tópicos.
- **Nome de arquivo** sem `\ / : * ? " < > | # ^ [ ]`, em caixa de frase.

## Links

- **Nenhuma nota órfã.** Toda nota linka o hub do repositório (ou [[Cérebro]], se for da raiz), e o hub
  linka de volta.
- **Entre notas, wikilink:** `[[Nome da nota]]` ou `[[Nome da nota#Seção]]`.
- **Arquivo do repositório:** caminho em código, relativo à raiz do repositório.
- **Issue, PR e commit:** URL completa e hash curto.
