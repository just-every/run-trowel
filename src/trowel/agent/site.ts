import { ToolRefusal } from '../../modules/agent-door/index.ts'
import type { JsonSchema, JsonSchemaObject } from '../../modules/agent-door/index.ts'
import { Invalid, type Command } from '../model.ts'
import { closed, commands, ownSite, pageMegabytes } from '../sites/pages.ts'
import { publicUrl, urlLimit } from '../sites/urls.ts'
import type { AgentAccess } from './tools.ts'

const object = (properties: Record<string, JsonSchema>, required: string[]): JsonSchemaObject => ({ type: 'object', properties, required, additionalProperties: false })
const page = (description: string) => ({ type: 'string', minLength: 1, maxLength: urlLimit, description })
const unproven = 'Tell the owner what this names. trowel.site.list shows each website and the proof it waits for.'

export const siteCommands: Record<string, Command> = {
  ...commands,
  async 'site.check_page'(ctx, input) {
    try { return await commands['site.check_page']!(ctx, input) } catch (error) {
      if (error instanceof Invalid && error.status === 403) throw new ToolRefusal('forbidden', error.message, { next: unproven })
      if (error instanceof Invalid && error.status === 429) throw new ToolRefusal('conflict', 'This website is being read already, or its server asked for a pause. No page was opened.',
        { next: 'Wait a minute, then call again with a new idempotency_key.' })
      throw error
    }
  },
}

export const siteTools: NonNullable<AgentAccess['optionalTools']> = {
  'site.check_page': {
    description: `Open one page of the company's own website and record what a search engine would find there: status, title, description, main headings and problems such as a missing page, an address that leads back to itself, a request not to be listed, or unusable structured data. Only a website the owner has proven under Site checks is read, and its proof is read again first. robots.txt is respected, at most ${pageMegabytes} MB is read, and nothing on the website changes. issues null means the page was not read: say so, never that it has no problems. earlier says which problems of the last check are resolved, open or unconfirmed. Links are not opened, scripts are not run, and speed and search position are not measured. Trowel's own pages are read by trowel.release.verify.`,
    inputSchema: object({ url: page('The https address of one page.') }, ['url']),
    outputSchema: { type: 'object' },
    classes: ['standard', 'external'],
    classify: () => [{ class: 'standard', facts: { measure: 1 } }, { class: 'external', facts: { measure: 1, counterparty: 'public' } }],
    // Nobody is asked for a yes to a check that could not run.
    async summary(input, ctx) {
      const url = publicUrl(String(input.url))
      const why = closed(ctx)
      if (why) throw new ToolRefusal('forbidden', why, { next: unproven })
      if (url) try { await ownSite(ctx, url) } catch (error) {
        throw error instanceof Invalid ? new ToolRefusal('forbidden', error.message, { next: unproven }) : error
      }
      return { target: { id: String(input.url) }, items: ['Read ' + input.url + ' and record what is found. Nothing on the website changes.'] }
    },
  },
  'site.list': {
    description: 'List the company\'s own websites, which of them the owner has proven, and the pages checked last. canCheck false says why no page can be opened from here. A website with provenAt null waits for its proof: publish the file with its text, or put the tag in the head of proof.page, then ask the owner to press Look for the proof under Site checks. Only the owner adds, proves and removes a website.',
    inputSchema: object({ url: page('Only the checks of this page.'), limit: { type: 'integer', minimum: 1, maximum: 50 } }, []),
    outputSchema: { type: 'object' },
    classes: ['standard'],
    classify: input => [{ class: 'standard', facts: { measure: Number(input.limit ?? 20) } }],
  },
}
