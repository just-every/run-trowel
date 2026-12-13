export interface VaneMapping {
  siteId: string
  experimentId: string
  goalId: string
  controlVariantId: string
  treatmentVariantId: string
}

interface Visit {
  assignmentId: string
  visitId: string
}

interface Counts {
  exposures: number | null
  completions: number | null
}

export interface VaneReport {
  assignmentWindowSeconds: number | null
  control: Counts
  treatment: Counts
  interval: { lower: number; upper: number; level: number; metric: string } | null
  minimumSample: number | null
  imbalance: boolean | null
  decision: string
  coverage: string
}

/**
 * Integrator-owned boundary for an authorized, site-scoped Vane experiment.
 * Provision the experiment and the variant/goal mappings in Vane before routing.
 * The connector owns assignment expiry, visit and goal receipt deduplication,
 * exposure-before-conversion enforcement, and reporting coverage. Pass only the
 * mapped experiment's aggregate data back from results. A missing report is null.
 */
export interface VaneExperiments {
  assign(mapping: VaneMapping, visit: Visit): Promise<{ variantId: string; expiresAt: string | null }>
  expose(mapping: VaneMapping, visit: Visit & { variantId: string }): Promise<boolean>
  convert(mapping: VaneMapping, visit: Visit & { eventId: string; occurredAt: string }): Promise<boolean>
  results(mapping: VaneMapping): Promise<VaneReport | null>
}
