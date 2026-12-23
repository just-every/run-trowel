import { Invalid } from '../model.ts'

// One chosen colour becomes a whole page. The colour itself fills the box with the button or form, unchanged.
// Everything written on or beside it is checked against WCAG 2.2: 4.5:1 for text and 3:1 for shapes.
export const readableText = 4.5
export const visibleShape = 3

export interface Palette {
  /** The company's colour, exactly as chosen. */
  colour: string
  /** Headings and text on the page, and the text on a white button. */
  ink: string
  page: string
  /** Text on the company's colour. */
  onColour: string
  button: string
  buttonText: string
  buttonHover: string
  /** The line around the box, where the colour alone hardly stands out from the page. */
  outline: string | null
}
export interface Contrast { where: string, text: string, background: string, ratio: number, needs: number }

export function readColour(value: unknown): string {
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value.trim())) {
    throw new Invalid('Write the colour as # and six letters or digits, such as #1F4E79')
  }
  return value.trim().toUpperCase()
}

const channels = (colour: string) => [1, 3, 5].map(at => parseInt(colour.slice(at, at + 2), 16))
const written = (values: number[]) => '#' + values.map(value => Math.round(value).toString(16).padStart(2, '0')).join('').toUpperCase()
const mix = (colour: string, other: string, share: number) => {
  const [a, b] = [channels(colour), channels(other)]
  return written(a.map((value, i) => value * share + b[i]! * (1 - share)))
}
function luminance(colour: string) {
  const [r, g, b] = channels(colour).map(value => {
    const part = value / 255
    return part <= .04045 ? part / 12.92 : ((part + .055) / 1.055) ** 2.4
  })
  return .2126 * r! + .7152 * g! + .0722 * b!
}
export function contrast(one: string, other: string) {
  const [a, b] = [luminance(one), luminance(other)]
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05)
}

const white = '#FFFFFF', nearBlack = '#141414', black = '#000000'

export function palette(colour: string): Palette {
  const page = mix(colour, white, .1)
  // The lightest shade of the colour that can be read on the page. Black always can.
  let ink = colour
  for (let share = 99; contrast(ink, page) < readableText; share--) ink = mix(colour, black, share / 100)
  // One of white and black always reads on any colour.
  const onColour = [white, nearBlack, black].find(text => contrast(text, colour) >= readableText)!
  const light = onColour === white
  return {
    colour, ink, page, onColour,
    button: light ? white : onColour, buttonText: light ? ink : white, buttonHover: light ? page : '#3A3A3A',
    outline: contrast(colour, page) < visibleShape ? ink : null,
  }
}

const shown = (ratio: number) => (Math.floor(ratio * 10) / 10).toFixed(1) + ':1'

/** Every pair of colours a visitor has to read or see, with what it reaches. */
export function contrasts(p: Palette): Contrast[] {
  const pair = (where: string, text: string, background: string, needs = readableText): Contrast =>
    ({ where, text, background, ratio: Math.floor(contrast(text, background) * 100) / 100, needs })
  return [
    pair('Heading and text on the page', p.ink, p.page),
    pair('Text on your colour', p.onColour, p.colour),
    pair('Words on the button', p.buttonText, p.button),
    pair('Words on the button under the pointer', p.buttonText, p.buttonHover),
    pair('Button against your colour', p.button, p.colour, visibleShape),
    p.outline ? pair('Line around the box against the page', p.outline, p.page, visibleShape)
      : pair('Box in your colour against the page', p.colour, p.page, visibleShape),
  ]
}

/** What was changed so that people can read the page, in plain words. Empty when the colour is used as it is. */
export function colourChanges(p: Palette): string[] {
  const changes: string[] = []
  if (p.ink !== p.colour) {
    changes.push(`Headings and text use ${p.ink}, a darker shade of your colour. ${p.colour} itself reaches only ${shown(contrast(p.colour, p.page))} on the light page, and text needs 4.5:1.`)
  }
  if (p.onColour !== white) {
    changes.push(`Text on your colour is dark and the button is dark with white words. White text on ${p.colour} would reach only ${shown(contrast(white, p.colour))}.`)
  }
  if (p.outline) {
    changes.push(`The box in your colour has a thin line around it. Without one it hardly stands out from the light page (${shown(contrast(p.colour, p.page))}, and shapes need 3:1).`)
  }
  return changes
}

/** The same for a page, a screen and an agent: what the colour does and what was changed. */
export function colourNotes(colour: string | null | undefined): string[] {
  if (!colour) return []
  const changes = colourChanges(palette(colour))
  return [`${colour} fills the box with the button or form, exactly as chosen.`,
    ...(changes.length ? changes : ['Nothing had to be changed: text is readable everywhere the colour is used.'])]
}
