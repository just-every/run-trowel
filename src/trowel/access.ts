// The operator directory is installation-scoped. An active, explicitly
// assigned native admin can edit drafts. Business members are not elevated.
export function workspaceRole(person: {role:string, active:boolean}) {
  if (!person.active) return null
  if (person.role === 'owner') return 'owner'
  if (person.role === 'admin') return 'editor'
  return null
}
