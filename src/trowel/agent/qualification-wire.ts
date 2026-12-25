import { schemas } from './input.ts'

// Base audits the raw key, trace and ignored argument names even on refusal,
// before native validation. Do not let them become a channel for case notes.
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const trace = /^00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$/
// The largest call is a page import. Its 1.5 MB (move/source.ts) arrive as up to 3.9 MB
// from a client that writes accents, other alphabets and angle brackets as \uXXXX.
export const maxBodyBytes = 4 * 1048576

function protect(bytes: Uint8Array) {
  let rpc
  try { rpc = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)) }
  catch { return bytes } // The door handles malformed requests.
  const params = rpc?.params
  if (rpc?.method !== 'tools/call' || !params) return bytes
  const name = String(params.name)
  const split = name === 'trowel.experiment.qualification'
  const suppress = name === 'trowel.lead.suppress'
  const history = name === 'trowel.lead.reply_history'
  const reply = name === 'trowel.lead.reply' || name === 'trowel.lead.propose_reply'
  const status = name === 'trowel.lead.reply_status'
  const elsewhere = name === 'trowel.lead.record_elsewhere'
  if (!suppress && !history && !split && !reply && !status && !elsewhere && name !== 'trowel.lead.qualify' && name !== 'trowel.lead.assessment') return bytes
  const write = suppress || reply || elsewhere || name === 'trowel.lead.qualify'
  const schema = elsewhere ? schemas['lead.record_elsewhere'] : suppress ? schemas['lead.suppress'] : history ? schemas['lead.reply_history'] :
    reply ? schemas['lead.reply'] : status ? schemas['lead.reply_status'] :
    split ? schemas['experiment.qualification'] : write ? schemas['lead.qualify'] : schemas['lead.assessment']
  const args = params.arguments
  let changed = false
  if (args && typeof args === 'object' && !Array.isArray(args)) {
    if (write && 'idempotency_key' in args && (typeof args.idempotency_key !== 'string' || !uuid.test(args.idempotency_key))) {
      delete args.idempotency_key
      changed = true
    }
    if (Object.keys(args).some(key=>!(write && key==='idempotency_key') && !Object.hasOwn(schema.properties!,key))) {
      // A missing selection fails closed through normal admission and audit.
      params.arguments = write ? {idempotency_key:args.idempotency_key} : {}
      changed = true
    }
  }
  if (typeof params._meta?.traceparent === 'string' && !trace.test(params._meta.traceparent)) {
    delete params._meta.traceparent
    changed = true
  }
  return changed ? new TextEncoder().encode(JSON.stringify(rpc)) : bytes
}

// Read lazily so Base still authenticates first. Respect its original byte
// limit even when invalid fields would make the rewritten body smaller.
export function privateQualificationCalls(request: Request) {
  const source = request.body
  if (!source || request.method !== 'POST' || Number(request.headers.get('content-length')) > maxBodyBytes) return request
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const reader = source.getReader()
      const chunks: Uint8Array[] = []
      let size = 0
      while (true) {
        const {done,value} = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > maxBodyBytes) {
          await reader.cancel()
          for (const chunk of chunks) controller.enqueue(chunk)
          controller.enqueue(value)
          controller.close()
          return
        }
        chunks.push(value)
      }
      const bytes = new Uint8Array(size)
      let offset = 0
      for (const chunk of chunks) { bytes.set(chunk,offset); offset += chunk.length }
      controller.enqueue(protect(bytes))
      controller.close()
    },
  }, {highWaterMark:0})
  const init = {body,duplex:'half'}
  return new Request(request,init)
}
