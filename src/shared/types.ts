export type RollMode = 'pool' | 'd20' | 'sum' | 'd100'

export interface RollRule {
  mode: RollMode
  maxRolled?: number
  maxSummed?: number
  critical?: { pairMin?: number }
  fumble?: 'allOnes'
}

export interface Die { sides: number; value: number }

export interface RollResult {
  kept: Die[]
  discarded: Die[]
  sum: number
  total: number
  high: number
  low: number
  critical: boolean
  fumble: boolean
  success?: boolean
  margin?: number
}

export interface EvalOpts { dt?: number; modifier?: number; advantage?: 'adv' | 'dis' }

export interface SystemConfig {
  dice: number[]
  attributes: { key: string; label: string }[]
  skills: { key: string; label: string; attribute?: string }[]
  fields: { key: string; label: string; type: 'text' | 'select' | 'number'; options?: string[] }[]
  resources: { key: string; label: string }[]
  tracks: { key: string; label: string; min: number; max: number }[]
  conditions: string[]
  roll: RollRule
  difficulties: { label: string; dt: number }[]
}

export type CoverPattern = 'ondas' | 'pontos' | 'grade' | 'raios'
export type CoverTone = 'noite' | 'indigo' | 'brasa'
export interface CampaignConfig {
  tracks?: SystemConfig['tracks']
  cover?: { pattern: CoverPattern; tone: CoverTone; image?: string }
  archived?: boolean
}
/** One row of GET /api/hub. */
export interface HubSummary {
  id: number; sessions: number; pcs: number; last_played: string | null
  next_session: { number: number | null; title: string | null; date: string | null } | null
  last_session: { number: number | null; title: string | null } | null
}

export interface CharacterData {
  fields: Record<string, string | number>
  attributes: Record<string, number>
  skills: Record<string, number>
  marks: Record<string, number>
  resources: Record<string, { cur: number; max: number }>
  tracks: Record<string, number>
  /** Optional: sheets created before the autonomous table have neither. */
  inventory?: InventoryItem[]
  xp?: number
}

export type LogKind = 'combat' | 'roll' | 'scene' | 'note' | 'system'
export interface LogEntry { id: number; campaign_id: number; session_id: number | null; kind: LogKind; text: string; data: Record<string, any>; created_at: string }
export interface InventoryItem { name: string; qty: number; notes?: string }

export interface CreatureStats {
  hp?: number; armor?: number
  attributes?: Record<string, number>; skills?: Record<string, number>
  damage?: string; extra?: Record<string, unknown>
}

export type AudioPreset = { track?: number; ambients?: { id: number; volume: number }[] }

export interface SceneRow {
  points: { title: string; description?: string; context?: string; checks?: { skill: string; dt: number; info?: string; found?: boolean }[] }[]
  audio_preset: AudioPreset
}

export interface MesaState { mode: 'blank' | 'image' | 'text' | 'scene'; title?: string; image?: string; text?: string }

// Rows as returned by /api/:table (JSON columns already parsed)
export interface System { id: number; name: string; config: SystemConfig; created_at: string }
export interface Campaign { id: number; system_id: number; name: string; description: string | null; config: CampaignConfig; created_at: string }
export interface RollRow { id: number; campaign_id: number | null; who: string | null; label: string | null; input: unknown; result: RollResult; created_at: string }

/** GM setup of the autonomous table (mesas.config). */
export interface MesaConfig {
  tom?: string; ambientacao?: string; premissa?: string; ganchos?: string; regras_casa?: string; limites?: string
  /** Hours per turn before the turn is skipped. Default 24. */
  prazo_horas?: number
  /** Full turns sent to the narrator. Default 6. */
  recentes?: number
  /** Player order: character ids (pc). */
  ordem?: number[]
  cena_inicial?: { title?: string; text?: string }
}
/** Tokens of one turn, summed over every model call in it. */
export interface TurnUsage { input: number; output: number; cache_read: number; cache_write: number; calls: number }

export interface AutonomaTurno { id: number; character_id: number | null; who: string; action: string | null; narration: string | null; status: 'running' | 'done' | 'error' | 'skipped' | 'undone'; created_at: string }
export interface AutonomaEstado {
  config: MesaConfig; paused: boolean; started: boolean; ocupado: boolean
  vez: { character_id: number; name: string; since: string; prazo: string } | null
  cena: { title: string; text: string | null } | null
  combate: { round: number; ativo: string | null; combatentes: { name: string; pc: boolean; hp_cur: number | null; hp_max: number | null; estado: string; conditions: string[] }[] } | null
  turnos: AutonomaTurno[]
  historia: string
  personagens: { id: number; name: string }[]
  pcs: { id: number; name: string }[]
  personagem: { id: number; name: string; data: CharacterData } | null
}
export interface AutonomaRegistro {
  turnos: (AutonomaTurno & { usage: Partial<TurnUsage> })[]
  erros: LogEntry[]
  total: TurnUsage
}
