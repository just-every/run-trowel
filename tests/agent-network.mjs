export default {
  async fetch(request,{fixture}) {
    if (fixture && request.method==='GET' && request.url===fixture.url) {
      return new Response(fixture.html,{headers:{'Content-Type':'text/html','X-Trowel-Release':fixture.release}})
    }
    return new Response(null,{status:404})
  }
}
