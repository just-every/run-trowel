import { workspaceRole } from '../access.ts'
import { commands } from '../commands.ts'
import { field } from '../model.ts'
import { release } from '../publishing.ts'
import { revision } from '../revisions.ts'
import { bindAgentCommands } from './tools.ts'

// One installation has one workspace. Match the operator checks in the app.
// The door independently resolves the current sponsor, company policy and Pause.
export const nativeCommands = bindAgentCommands(commands, {
  async authorize(_name, _input, { person }) {
    return workspaceRole(person)
  },
  async describeRelease(name, input, caller) {
    const ctx = { db: caller.db, origin: caller.origin, actor: caller.actor.label, now: new Date(caller.now()).toISOString() }
    const revisionId = name === 'release.publish' ? field(input,'revisionId') :
      (await release(ctx,field(input,name === 'release.rollback' ? 'releaseId' : 'expected'))).body.revision
    const { body, digest } = await revision(ctx, revisionId)
    const url = ctx.origin + '/p/' + body.slug
    return { id: digest, revisionId, url }
  }
})
