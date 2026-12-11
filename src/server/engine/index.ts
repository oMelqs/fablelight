import { cond, cura, dano, pv, turno } from './combat'
import type { Ctx, OpResult } from './core'

/** Every rule the GM screen and (from phase 2) the narrator can call. Keys are the tool names. */
export const OPS: Record<string, (ctx: Ctx, args: any) => OpResult> = { dano, cura, pv, cond, turno }
