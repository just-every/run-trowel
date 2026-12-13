import { DatabaseSync } from 'node:sqlite'
import { readdirSync, readFileSync } from 'node:fs'

// Run production SQL in SQLite with D1's statement and transaction interface.
export function store() {
  const sql = new DatabaseSync(':memory:')
  const folder = new URL('../migrations/core/',import.meta.url)
  for (const file of readdirSync(folder).filter(f=>f.endsWith('.sql')).sort()) {
    sql.exec(readFileSync(new URL(file,folder),'utf8'))
  }
  function prepare(query) {
    const statement=sql.prepare(query)
    const bind=(...args)=>({
      bind,
      async first(column) {
        const row=statement.get(...args)
        return row ? column ? row[column] : {...row} : null
      },
      async all() {return {success:true,results:statement.all(...args).map(row=>({...row}))}},
      async run() {
        const {changes,lastInsertRowid}=statement.run(...args)
        return {success:true,results:[],meta:{changes,last_row_id:lastInsertRowid}}
      }
    })
    return bind()
  }
  return {prepare,close:()=>sql.close(),async batch(stmts){
    sql.exec('BEGIN')
    try {
      const results=[]
      for (const stmt of stmts) results.push(await stmt.run())
      sql.exec('COMMIT')
      return results
    } catch(error) {sql.exec('ROLLBACK');throw error}
  }}
}
