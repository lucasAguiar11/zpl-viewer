import { StreamLanguage, syntaxHighlighting, tagHighlighter, tags, type StreamParser } from '../vendor/codemirror.js'

interface ZplState {
  /** Set after ^FD/^FV (field data) or ^FX (comment): text up to the next command is not parameters. */
  field: 'string' | 'comment' | null
}

/** The label size a ZPL file sets itself, in dots: ^PW (print width) and ^LL (label length). */
// shortcut: reads the first ^PW/^LL for every label; a file mixing sizes renders all of them at the first one.
export function labelDots(zpl: string): { width?: number; height?: number } {
  const dots = (command: string) => Number(new RegExp(`\\^${command}\\s*(\\d+)`, 'i').exec(zpl)?.[1]) || undefined
  return { width: dots('PW'), height: dots('LL') }
}

// Mustache/Handlebars variables: {{name}}, {{&name}}, {{{name}}}.
// shortcut: sections ({{#list}}…{{/list}}) and partials stay as written; add them if a template needs them.
const placeholder = /\{\{\{?\s*&?\s*([\w.-]+)\s*\}?\}\}/g

/** Placeholder names in the order they first appear, each once. */
export function placeholders(zpl: string): string[] {
  return [...new Set(Array.from(zpl.matchAll(placeholder), (match) => match[1]))]
}

/** Replaces each placeholder that has a non-empty value; the rest stay visible as written. */
export function fillPlaceholders(zpl: string, values: Record<string, string>): string {
  return zpl.replace(placeholder, (match, name: string) => values[name] || match)
}

// shortcut: assumes the default ^ and ~ prefixes; labels that change them with ^CC/~CC/^CT/~CT highlight as plain text.
export const zplParser: StreamParser<ZplState> = {
  name: 'zpl',
  startState: () => ({ field: null }),
  token(stream, state) {
    if (stream.match(/^[\^~]X[AZ]/i)) {
      state.field = null
      return 'controlKeyword'
    }
    if (stream.match(/^[\^~][A-Z0-9@]{1,2}/i)) {
      const command = stream.current().slice(1).toUpperCase()
      state.field = command === 'FD' || command === 'FV' ? 'string' : command === 'FX' ? 'comment' : null
      return 'keyword'
    }
    if (state.field) {
      // A prefix with no command name after it is data too; always advance.
      if (!stream.match(/^[^\^~]+/)) stream.next()
      return state.field
    }
    if (stream.match(/^-?\d+(\.\d+)?/)) return 'number'
    if (stream.match(/^[A-Z]+/i)) return 'atom'
    return stream.next() === ',' ? 'separator' : null
  }
}

/** ZPL language and its token classes, colored in style.css for light and dark. */
export const zpl = [
  StreamLanguage.define(zplParser),
  syntaxHighlighting(
    tagHighlighter([
      { tag: tags.controlKeyword, class: 'zpl-format' },
      { tag: tags.keyword, class: 'zpl-command' },
      { tag: tags.string, class: 'zpl-data' },
      { tag: tags.comment, class: 'zpl-comment' },
      { tag: tags.number, class: 'zpl-number' },
      { tag: tags.atom, class: 'zpl-param' }
    ])
  )
]
