import { workspaceRole } from '../access.ts'
import { commands } from '../commands.ts'
import { field } from '../model.ts'
import { release } from '../publishing.ts'
import { requireExperiment } from '../experiments/store.ts'
import { digest as hash, revision } from '../revisions.ts'
import { moveCommands, moveTools } from './move.ts'
import { bindAgentCommands } from './tools.ts'

// One installation has one workspace. Match the operator checks in the app.
// The door independently resolves the current sponsor, company policy and Pause.
export const nativeCommands = bindAgentCommands({ ...commands, ...moveCommands }, {
  optionalTools: moveTools,
  discoveryRole: workspaceRole,
  async authorize(_name, _input, { person }) {
    return workspaceRole(person)
  },
  async describeRelease(name, input, caller) {
    const ctx = { db: caller.db, origin: caller.origin, actor: caller.actor.label, now: new Date(caller.now()).toISOString() }
    if (name === 'experiment.start') {
      const { config } = await requireExperiment(ctx, field(input, 'id'))
      const pair = await Promise.all([config.controlReleaseId, config.treatmentReleaseId].map(id => release(ctx, id)))
      return { id: await hash(JSON.stringify(pair.map(r => r.body.digest))),
        revisionId: pair.map(r => r.body.revision).join(' / '), url: config.url,
        details: config.measurement.source === 'local' ? [
          (config.measurement.treatmentPercent ?? 50) + '% treatment, ' + (config.metric ?? 'confirmed'),
          config.measurement.assignmentWindowSeconds + ' seconds per assignment',
        ] : [] }
    }
    const revisionId = name === 'release.publish' ? field(input,'revisionId') :
      (await release(ctx,field(input,name === 'release.rollback' || name === 'experiment.finish' ? 'releaseId' : 'expected'))).body.revision
    const { body, digest } = await revision(ctx, revisionId)
    const url = ctx.origin + '/p/' + body.slug
    return { id: digest, revisionId, url, details: body.requestReceiver
      ? ['Optional request sharing with ' + body.requestReceiver] : [] }
  }
})
