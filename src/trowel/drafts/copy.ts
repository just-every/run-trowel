import { field, Invalid } from '../model.ts'

// Earlier editorial drafts contain arbitrary prose, including JSON. Only the
// new ID namespace carries structured copy in the existing draft body.
export const briefPrefix = 'brief1-'
export type Words = Record<string,string>
export type Offer = { kind:'offer', root:string|null, values:Words }
export type Page = {
  kind:'page', root:string, offerId:string, values:Words
  // True marks the version checked by its author. Later saves point back
  // to it. Null means no check yet. Older writers omitted this field.
  checked?:true|string|null
  // An earlier offer to compare, or the same offer for changed layouts.
  reviewFrom?:string
}
export type Brief = Offer | Page

export const quoted = ['claim','terms','cta'] as const
export const sections = ['heading','claim','terms','cta','sectionTitle','section','position'] as const
export const mobile = (key:string) => 'mobile' + key[0].toUpperCase() + key.slice(1)
export const offerFields = ['name','reference',...quoted]
export const pageFields = ['audience',...sections,...sections.map(mobile)]

const fields:Record<string,[string,number]> = {
  name:['Offer name',140], reference:['Reference name',300], audience:['Audience',140],
  heading:['Heading',200], claim:['Offer claim',1000], terms:['Conditions',500], cta:['Button text',80],
  sectionTitle:['Section heading',120], section:['Section text',700], position:['Section position',6],
}
export const positionNames:Words = {before:'Before the offer',after:'After the offer'}
const baseField = (key:string) => sections.find(k=>mobile(k)===key) ?? key
export const label = (key:string) => fields[key]?.[0] ?? 'Mobile ' + fields[baseField(key)][0].toLowerCase()
export const limit = (key:string) => fields[key][1]
export const required = (key:string) => !key.startsWith('mobile') && !['terms','section','sectionTitle'].includes(key)

export function values(data:Words, kind:Brief['kind']) {
  const result:Words = {}
  for (const key of kind==='offer' ? offerFields : pageFields) {
    const base = baseField(key)
    const text = (data[key]??'').replace(/\r\n?/g,'\n').trim()
    if (base==='position' && (text || required(key)) && !Object.hasOwn(positionNames,text)) throw new Invalid('Choose a section position')
    result[key] = text || required(key) ? field({[key]:text},key,limit(base)) : ''
  }
  return result
}

export function rendered(values:Words, phone:boolean) {
  return Object.fromEntries(sections.map(k=>[k,(phone && values[mobile(k)]) || values[k]]))
}

export function draftText(brief:Brief) {
  const {values:v}=brief
  if (brief.kind==='offer') return [v.reference,v.claim,v.terms,v.cta].filter(Boolean).join('\n\n')
  const text = (copy:Words) => {
    const block=[copy.sectionTitle,copy.section]
    const offer=[copy.claim,copy.terms]
    return [copy.heading,...(copy.position==='before'?[...block,...offer]:[...offer,...block]),copy.cta].filter(Boolean).join('\n\n')
  }
  const desk=text(v), phone=text(rendered(v,true))
  return desk===phone?desk:'Desktop\n'+desk+'\n\nMobile\n'+phone
}
