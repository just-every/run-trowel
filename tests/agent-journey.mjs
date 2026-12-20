import assert from 'node:assert/strict'

// The isolated network has no route back into the hosted worker. Capture the
// real visitor response after publication and expose it only at that URL.
export async function afterStep({step,request,origin,result,fixtures}) {
  if (step.tool==='trowel.release.publish') {
    assert.equal(new URL(result.url).origin,origin)
    const response=await request(result.url)
    assert.equal(response.status,200)
    const release=response.headers.get('X-Trowel-Release')
    assert.equal(release,result.id)
    fixtures.set(origin,{url:result.url,html:await response.text(),release})
  }
  if (step.tool==='trowel.release.verify') assert.equal(result.outcome,'verified')
  if (step.tool==='trowel.release.unpublish') assert.equal((await request(result.url)).status,404)
}

export default async function retired({request,origin}) {
  assert.equal((await request(origin+'/p/trial')).status,404)
}
