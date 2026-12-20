import { CORE_CAPABILITIES, type ClassFacts, type ClassId } from '../../modules/agent-door/index.ts'
import type { Command, Input } from '../model.ts'
import { agentRegistry } from './tools.ts'

export const seed = 'trowel'
export const specialist = 'acquisition'
export const capabilities = [...CORE_CAPABILITIES, 'prompts'] as const

interface Step {
  id: string
  tool: string
  args: Input
  expect: Array<{ class: ClassId; facts?: Partial<ClassFacts> }>
  target?: { kind: string; id: string | Input }
  inject?: Input
}
type SurfaceEvidence = { witness: Pick<Step, 'tool' | 'args'>; journey: Step[]; verification?: Record<string, unknown> }

/** Generate the Base agent-surface.json declaration from the mounted registry. */
export function agentSurface(commands: Record<string, Command>, evidence: SurfaceEvidence) {
  const tools = agentRegistry(commands, async () => null).tools.map(({ name, scope, readOnly, classes, clauses, inputSchema, outputSchema, proof, proofKind }) => ({
    name, scope, readOnly, classes, clauses, inputSchema, outputSchema,
    ...(classes.some(risk => risk === 'access' || risk === 'security') ? { sponsorEscalation: false } : {}),
    ...(proof ? { proof, proofKind } : {}),
  }))
  return { ...evidence, schema: 'rer-agent-surface/1', seed, specialist, capabilities, tools, notTools: [], resources: [] }
}
