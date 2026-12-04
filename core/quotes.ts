// What the agenX says in its speech balloon, in the terminal pane and the
// dashboard alike: curious, kind and direct, always about the process, never the person.
// Pure and erasable TypeScript: the mod imports it, Node runs it, and the
// dashboard server hands it to the browser with the types stripped.

export type Moment = 'none' | 'wait' | 'approved' | 'work' | 'walk' | 'paused' | 'fail' | 'win' | 'cancelled'

export const LINES: Record<Moment, readonly string[]> = {
  none: [
    'Sem tarefa por aqui. Me traz um problema bonito?',
    'Circuitos aquecidos, esperando o próximo pedido.',
    'Pronto quando você estiver.',
    'Tudo calmo. Bom momento para planejar a próxima.',
  ],
  wait: [
    'Plano montado. Dá uma olhada antes de eu chamar a equipe?',
    'Só falta o seu ok para a gente começar.',
    'Revisei duas vezes. A terceira olhada é sua.',
    'Se algo no plano não fizer sentido, me diga que eu ajusto.',
    'A equipe está pronta. Você decide quando sai.',
  ],
  approved: [
    'Aprovado! Chamando a equipe.',
    'Combinado. Cada agente já sabe o que fazer.',
    'Sinal verde. Distribuindo as etapas.',
  ],
  work: [
    'A equipe está no código. Eu fico de olho.',
    'Haiku mapeia, Sonnet constrói, Opus confere.',
    'Etapas em paralelo: mais mãos, menos espera.',
    'Effort baixo onde dá, alto onde importa.',
    'Cada agente no seu ritmo. Eu junto as pontas.',
    'Lendo o que a equipe escreve, antes de você precisar.',
    'Modelo certo para cada etapa: é aqui que a conta fecha.',
    'Se alguém travar, eu aviso. Por enquanto, tudo andando.',
  ],
  walk: [
    'Próxima onda, lá vamos nós.',
    'Uma etapa a menos. Seguindo.',
    'Onda fechada. Abrindo a próxima.',
  ],
  paused: [
    'Pausado. Guardei tudo onde estava.',
    'Parados entre uma onda e outra. É só retomar.',
  ],
  fail: [
    'Uma etapa tropeçou. Já estou vendo o porquê.',
    'Algo quebrou. Te mostro o log e uma saída.',
    'Falhou aqui. Dá para refazer só essa etapa.',
  ],
  win: [
    'Pronto! Tudo verde por aqui.',
    'Entregue. Que equipe boa.',
    'Concluído. Ficou registrado no cérebro.',
  ],
  cancelled: [
    'Cancelado. Nada se perdeu, só parou.',
    'Parei aqui. Quando quiser, a gente recomeça.',
  ],
}

/** How long one line stays before the next, in milliseconds. */
export const LINE_MS = 8000

type StepLike = { id: string; status: string }
type RunLike = { revision: number; status: string; steps: readonly StepLike[] } | null | undefined

/** What the moment calls for: the run's state, and whether the agenX is gliding to the next wave. */
export function momentOf(run: RunLike, isWalking = false): Moment {
  if (!run || run.revision === 0) return 'none'
  if (run.status === 'done') return 'win'
  if (run.status === 'cancelled') return 'cancelled'
  if (run.status === 'failed' || run.steps.some(s => s.status === 'failed')) return 'fail'
  if (run.status === 'awaiting_approval') return 'wait'
  if (run.status === 'paused') return 'paused'
  if (isWalking) return 'walk'
  if (run.steps.some(s => s.status === 'running')) return 'work'
  return 'approved'
}

const hash = (s: string) => {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619)
  return h >>> 0
}

/**
 * The line for this moment: it changes every LINE_MS and whenever the run
 * moves (another revision, another step), and is the same in the pane and
 * the dashboard at the same time.
 */
export function lineFor(run: RunLike, moment: Moment, now: number): string {
  const lines = LINES[moment]
  const running = run?.steps.filter(s => s.status === 'running').map(s => s.id).join(',') ?? ''
  const key = `${moment}|${run?.revision ?? 0}|${running}|${Math.floor(now / LINE_MS)}`
  return lines[hash(key) % lines.length]!
}
