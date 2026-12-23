import { type Command } from './model.ts'
import { commands as search } from './observations/index.ts'
import { commands as sites } from './sites/index.ts'
import { commands as changes } from './change/index.ts'
import { commands as outcomes } from './outcomes/index.ts'
import { nativeExperiments as experiments } from './experiments/native.ts'
import { commands as leads } from './leads/index.ts'
import { commands as move } from './move/index.ts'
import { observeSite } from './observations/site.ts'
import { readDraft, saveDraft } from './editorial.ts'
import { prepare, propose } from './revisions.ts'
import { publish, verify } from './publishing.ts'
import { history, workspaceRead } from './agent/history.ts'
import { workspaceVersion } from './workspace.ts'
import { commands as look } from './look/index.ts'

export const commands: Record<string,Command> = {
  ...sites, ...search, ...changes, ...outcomes, ...experiments, ...leads, ...move, ...look,
  'workspace.version': workspaceVersion,
  'workspace.read': workspaceRead,
  'page.list_drafts': (ctx,args) => history(ctx,args,'drafts'),
  'experiment.list': (ctx,args) => history(ctx,args,'experiments'),
  'change.save_draft': saveDraft,
  'page.read_draft': readDraft,
  'change.observe_site': observeSite,
  'change.propose': propose,
  'page.revise': propose,
  'page.preview': prepare,
  'release.prepare': prepare,
  'release.publish': (ctx,args) => publish(ctx,args,'publish'),
  'release.rollback': (ctx,args) => publish(ctx,args,'rollback'),
  'release.unpublish': (ctx,args) => publish(ctx,args,'unpublish'),
  'release.verify': verify
}
