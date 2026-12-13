import { Invalid, field } from '../model.ts'
import type { Context, Input } from '../model.ts'
import { scope } from './evidence.ts'
import { digest } from './store.ts'
import { identifier, keys, list } from './validate.ts'

export interface Watch {
  id: string
  site: string
  query: string
  url: string | null
  country: string
  device: 'desktop' | 'mobile' | 'tablet'
  createdAt: string
  actor: string
}

export interface Panel {
  id: string
  site: string
  name: string
  country: string
  language: string
  questions: string[]
  previous: string | null
  createdAt: string
  actor: string
}

export async function tracked<T>(ctx: Context, table: 'tw_search_watches' | 'tw_answer_panels', site: string, id: string) {
  const row = await ctx.db.prepare('SELECT body FROM ' + table + ' WHERE id = ? AND site = ?')
    .bind(id, site).first<{ body: string }>()
  if (!row) throw new Invalid('Tracking record not found', 404)
  return JSON.parse(row.body) as T
}

export async function watch(ctx: Context, input: Input): Promise<Watch> {
  keys(input, ['site', 'query', 'url', 'country', 'device'])
  const site = identifier(input, 'site')
  const { query, url, country, device } = scope({
    query: input.query, url: input.url, country: input.country, device: input.device,
  }, 'serp')
  if (!query || !country || !device) throw new Invalid('A watch requires query, market and device')
  const body = { site, query, url, country, device }
  const id = await digest(['watch', body])
  const record = { id, ...body, createdAt: ctx.now, actor: ctx.actor }
  await ctx.db.prepare('INSERT INTO tw_search_watches (id, site, body) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING')
    .bind(id, site, JSON.stringify(record)).run()
  return tracked<Watch>(ctx, 'tw_search_watches', site, id)
}

export async function panel(ctx: Context, input: Input): Promise<Panel> {
  keys(input, ['site', 'name', 'country', 'language', 'questions', 'previous'])
  const site = identifier(input, 'site')
  const name = field(input, 'name', 160)
  const { country, language } = scope({ country: input.country, language: input.language }, 'answer')
  if (!country || !language) throw new Invalid('A panel requires market and language')
  const questions = list(input.questions, 'questions', 10).map(question => field({ question }, 'question'))
  if (!questions.length || new Set(questions).size !== questions.length) throw new Invalid('Supply distinct panel questions')
  const previous = input.previous == null ? null : identifier(input, 'previous')
  if (previous && (await tracked<Panel>(ctx, 'tw_answer_panels', site, previous)).name !== name) {
    throw new Invalid('Previous revision belongs to another panel')
  }
  const body = { site, name, country, language, questions, previous }
  const id = await digest(['panel', body])
  const record = { id, ...body, createdAt: ctx.now, actor: ctx.actor }
  await ctx.db.prepare('INSERT INTO tw_answer_panels (id, site, body) VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING')
    .bind(id, site, JSON.stringify(record)).run()
  return tracked<Panel>(ctx, 'tw_answer_panels', site, id)
}
