import { concealed, Invalid } from '../model.ts'

/** What a request form can ask beside the email address, and what it says happens next. The words are the company's. */
export interface RequestForm {
  /** The label of an optional text field. */
  question?: string
  /** What the company uses an optional telephone number for. The form shows it beside the field. */
  telephone?: string
  /** One sentence about what happens next, above the button and on the thank-you page. */
  next?: string
}
export const askLimits = { question: 120, telephone: 200, next: 240 } as const
export const askNames = Object.keys(askLimits) as (keyof RequestForm)[]
export const suggested = {
  question: 'What would you like to know?',
  telephone: 'We use it only to call you about this request.',
}

/** The longest answers a visitor can send. */
export const answerLimits = { question: 1000, telephone: 40 } as const
const names = { question: 'question', telephone: 'telephone number' }

/** What the visitor wrote in a field that this page asks for. Null when it does not ask or they left it empty. */
export function answered(form: URLSearchParams, asks: RequestForm | undefined, name: keyof typeof answerLimits): string | null {
  if (!asks?.[name]) return null
  const values = form.getAll(name)
  if (values.length > 1) throw new Invalid('Check your ' + names[name])
  let text = (values[0] ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, ' ')
  // Keep the request. Drop only what a person reading it would not see.
  if (concealed(text)) text = text.replace(/[\u{e0000}-\u{e0fff}]|\p{Default_Ignorable_Code_Point}|\p{Bidi_Control}/gu, '')
  if (name === 'telephone') text = text.replace(/\s+/g, ' ')
  text = text.trim()
  if (text.length > answerLimits[name]) {
    throw new Invalid(`Your request was not sent. Keep the ${names[name]} under ${answerLimits[name]} characters.`, 413)
  }
  return text || null
}

/** The visitor's text for an agent. Addresses and numbers stay with the owner, who reads them in Requests. */
export const withoutContacts = (text: string) => text
  .replace(/[^\s@<>"']+@[^\s@<>"']+/g, '[address, see Requests]')
  .replace(/\+?\d(?:[\s().\/-]*\d){7,}/g, '[number, see Requests]')
