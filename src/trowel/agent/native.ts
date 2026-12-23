import { workspaceRole } from '../access.ts'
import { commands } from '../commands.ts'
import { field, type Revision } from '../model.ts'
import { release } from '../publishing.ts'
import { requireExperiment, routedExperiment } from '../experiments/store.ts'
import { digest as hash, revision } from '../revisions.ts'
import { moveCommands, moveTools } from './move.ts'
import { bindAgentCommands } from './tools.ts'

// What a visitor can do on the page, with the address as a browser resolves it.
// Brackets are written as a browser may also send them, so that the whole address is shown.
const action = ({ brief }: Revision) => brief.href === 'lead' ? 'the inquiry form on the page' :
  (URL.parse(brief.href)?.href ?? brief.href).replaceAll('(', '%28').replaceAll(')', '%29')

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
    const details = body.requestReceiver ? ['Optional request sharing with ' + body.requestReceiver] : []
    if (name !== 'release.unpublish') {
      // Whoever approves sees where the page sends people and whether that changes.
      const live = input.expected == null ? null : await release(ctx, field(input, 'expected'))
      const before = live && live.action !== 'unpublish' ? action((await revision(ctx, live.body.revision)).body) : null
      details.push('Heading “' + body.copy.heading.replace(/\s+/g, ' ') + '”', 'Button leads to ' + action(body),
        ...(before && before !== action(body) ? ['Now the button leads to ' + before] : []),
        'Read the page at /app?revision=' + body.id)
    }
    // Any other release at this address ends the running split. Naming it here also refuses an approval
    // given before the split began.
    const split = name === 'experiment.finish' ? null : await routedExperiment(ctx, url)
    if (split?.started && !split.finished && split.started.expected === input.expected) details.push('Ends the running experiment ' + split.id)
    return { id: digest, revisionId, url, details }
  }
})
