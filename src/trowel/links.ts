export const skip = '<a class="skip" href="#main">Skip to content</a>'
export const arrow = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M3 13 13 3M3 3h10v10"/></svg>'

// Only an internal revision id travels through a detour, never a return URL.
export function withRevision(path:string, id?:string|null) {
  if (!id) return path
  const hash = path.indexOf('#')
  const route = hash < 0 ? path : path.slice(0,hash)
  return route + (route.includes('?')?'&':'?') + 'revision=' + encodeURIComponent(id) + path.slice(route.length)
}
