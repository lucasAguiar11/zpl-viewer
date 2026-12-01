import {
  Compartment,
  EditorState,
  EditorView,
  highlightActiveLine,
  highlightSelectionMatches,
  keymap,
  lineNumbers,
  minimalSetup,
  search,
  searchKeymap
} from '../vendor/codemirror.js'
import { init, zplToBase64MultipleAsync } from '../vendor/zpl-renderer.js'
import { start } from './sync'
import { zpl } from './zpl'

const css = document.createElement('link')
css.rel = 'stylesheet'
css.href = new URL('./style.css', import.meta.url).href
document.head.append(css)

const root = document.getElementById('root') ?? document.body
root.innerHTML = `
  <header>
    <label>Width <input id="width" type="number" min="1" step="0.1" value="101.6"> mm</label>
    <label>Height <input id="height" type="number" min="1" step="0.1" value="152.4"> mm</label>
    <label>Density <select id="dpmm">
      <option value="6">6 dpmm (152 dpi)</option>
      <option value="8" selected>8 dpmm (203 dpi)</option>
      <option value="12">12 dpmm (300 dpi)</option>
      <option value="24">24 dpmm (600 dpi)</option>
    </select></label>
    <span id="status"></span>
  </header>
  <main>
    <div id="code" aria-label="ZPL code"></div>
    <section id="preview" aria-label="Rendered labels"></section>
  </main>`

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const code = byId<HTMLElement>('code')
const preview = byId<HTMLElement>('preview')
const status = byId<HTMLElement>('status')
const size = [byId<HTMLInputElement>('width'), byId<HTMLInputElement>('height'), byId<HTMLSelectElement>('dpmm')]

const ready = init({ wasmUrl: new URL('../vendor/zebrash.wasm', import.meta.url) })
let rendering: Promise<void> | undefined
let dirty = false

async function paint() {
  const [width, height, dpmm] = size.map((input) => Number(input.value))
  try {
    await ready
    const labels = await zplToBase64MultipleAsync(view.state.doc.toString(), width, height, dpmm)
    preview.replaceChildren(
      ...labels.map((png, i) => Object.assign(new Image(), { src: `data:image/png;base64,${png}`, alt: `Label ${i + 1}` }))
    )
    status.className = ''
    status.textContent = labels.length === 1 ? '1 label' : `${labels.length} labels`
  } catch (error) {
    status.className = 'error'
    status.textContent = error instanceof Error ? error.message : String(error)
  }
}

// At most one render in flight, plus one more for whatever changed while it ran: no timers, no stale queue.
function render() {
  dirty = true
  rendering ??= (async () => {
    while (dirty) {
      dirty = false
      await paint()
    }
    rendering = undefined
  })()
}

// Label size is per machine, not per file: ZPL has no reliable way to carry it.
for (const input of size) {
  input.value = localStorage.getItem(input.id) ?? input.value
  input.addEventListener('change', () => {
    localStorage.setItem(input.id, input.value)
    render()
  })
}

const doc = await start()
const dark = new Compartment()
const view = new EditorView({
  parent: code,
  state: EditorState.create({
    doc: doc.value,
    extensions: [
      minimalSetup,
      zpl,
      lineNumbers(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      search({ top: true }),
      keymap.of(searchKeymap),
      dark.of(EditorView.darkTheme.of(document.documentElement.classList.contains('dark'))),
      EditorState.readOnly.of(doc.readOnly),
      EditorView.updateListener.of((update) => {
        if (!update.docChanged) return
        const text = update.state.doc.toString()
        // A replace from onReplace already matches doc.value; sending it back would echo the outside write.
        if (text !== doc.value) doc.change(text)
        render()
      })
    ]
  })
})
doc.onReplace((value) => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: value } }))
orca.on('theme', ({ colorScheme }) => view.dispatch({ effects: dark.reconfigure(EditorView.darkTheme.of(colorScheme === 'dark')) }))
render()
