import { DatabaseSync } from 'node:sqlite'
import { readdirSync, readFileSync } from 'node:fs'

// Run production SQL in SQLite with D1's statement and transaction interface.
export function store(before='~') {
  const sql = new DatabaseSync(':memory:')
  const folder = new URL('../migrations/core/',import.meta.url)
  for (const file of readdirSync(folder).filter(f=>f.endsWith('.sql')&&f<before).sort()) {
    sql.exec(readFileSync(new URL(file,folder),'utf8'))
  }
  function prepare(query) {
    const bind=(...args)=>({
      bind,
      async first(column) {
        const statement=sql.prepare(query)
        const row=statement.get(...args)
        return row ? column ? row[column] : {...row} : null
      },
      async all() {return {success:true,results:sql.prepare(query).all(...args).map(row=>({...row}))}},
      async run() {
        const statement=sql.prepare(query)
        if (statement.columns().length) {
          const results=statement.all(...args).map(row=>({...row}))
          return {success:true,results,meta:sql.prepare('SELECT changes() AS changes').get()}
        }
        const {changes,lastInsertRowid}=statement.run(...args)
        return {success:true,results:[],meta:{changes,last_row_id:lastInsertRowid}}
      }
    })
    return bind()
  }
  return {prepare,sql,close:()=>sql.close(),async batch(stmts){
    sql.exec('BEGIN')
    try {
      const results=[]
      for (const stmt of stmts) results.push(await stmt.run())
      sql.exec('COMMIT')
      return results
    } catch(error) {sql.exec('ROLLBACK');throw error}
  }}
}
