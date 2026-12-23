export default {
  async fetch(request,{fixture}) {
    // The company's website is an ordinary public address. Everything else there is missing.
    const url=new URL(request.url)
    if (url.hostname==='cloudflare-dns.com') {
      const type=url.searchParams.get('type')
      return Response.json({Status:0,Answer:type==='A' ? [{type:1,data:'93.184.216.34'}] : []})
    }
    if (fixture?.pages && request.method==='GET') {
      const page=fixture.pages[request.url]
      return page ? new Response(page.body,{headers:{'Content-Type':page.type}}) : new Response(null,{status:404})
    }
    if (fixture && request.method==='GET' && request.url===fixture.url) {
      return new Response(fixture.html,{headers:{'Content-Type':'text/html','X-Trowel-Release':fixture.release}})
    }
    return new Response(null,{status:404})
  }
}
