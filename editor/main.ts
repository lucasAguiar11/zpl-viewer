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
import { fillPlaceholders, labelDots, placeholders, zpl } from './zpl'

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
  <nav id="samples" aria-label="Sample data" hidden></nav>
  <main>
    <div id="code" aria-label="ZPL code"></div>
    <div id="viewer">
      <section id="preview" class="fit" aria-label="Rendered labels"></section>
      <div id="zoom" role="toolbar" aria-label="Zoom">
        <button id="zoom-out" title="Zoom out (−)" aria-label="Zoom out">−</button>
        <button id="zoom-level" title="Fit (0) / actual size (1)">Fit</button>
        <button id="zoom-in" title="Zoom in (+)" aria-label="Zoom in">+</button>
      </div>
    </div>
  </main>`

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const code = byId<HTMLElement>('code')
const preview = byId<HTMLElement>('preview')
const status = byId<HTMLElement>('status')
const samples = byId<HTMLElement>('samples')
const widthInput = byId<HTMLInputElement>('width')
const heightInput = byId<HTMLInputElement>('height')
const dpmmSelect = byId<HTMLSelectElement>('dpmm')
const size = [widthInput, heightInput, dpmmSelect]
const zoomLevel = byId<HTMLButtonElement>('zoom-level')

// zebrash.wasm ships gzipped (7 MiB → 2.3 MiB): the plugin catalog flags large plugins for review.
const ready = fetch(new URL('../vendor/zebrash.wasm.gz', import.meta.url))
  .then(({ body }) =>
    WebAssembly.compileStreaming(
      new Response(body!.pipeThrough(new DecompressionStream('gzip')), { headers: { 'content-type': 'application/wasm' } })
    )
  )
  .then((wasmModule) => init({ wasmModule }))
let rendering: Promise<void> | undefined
let dirty = false

// One field per placeholder, rebuilt only when the set of names changes so typing in a field keeps focus.
// Values are kept by name, not by file: imei1 typed once fills every template that uses it.
function showSamples(names: string[]) {
  if (samples.dataset.names === names.join()) return
  samples.dataset.names = names.join()
  samples.hidden = names.length === 0
  samples.replaceChildren(
    Object.assign(document.createElement('span'), { textContent: 'Sample data' }),
    ...names.map((name) => {
      const input = Object.assign(document.createElement('input'), {
        value: localStorage.getItem(`sample:${name}`) ?? '',
        placeholder: `{{${name}}}`
      })
      input.addEventListener('input', () => {
        localStorage.setItem(`sample:${name}`, input.value)
        render()
      })
      const label = document.createElement('label')
      label.append(name, ' ', input)
      return label
    })
  )
}

async function paint() {
  const source = view.state.doc.toString()
  const names = placeholders(source)
  showSamples(names)
  // Samples fill only what is rendered; the file keeps its placeholders.
  const text = fillPlaceholders(source, Object.fromEntries(names.map((name) => [name, localStorage.getItem(`sample:${name}`) ?? ''])))
  const dpmm = Number(dpmmSelect.value)
  const dots = labelDots(text)
  // ^PW/^LL are the label's real size; the toolbar only fills in what the file leaves out.
  const [width, height] = (
    [
      [widthInput, dots.width, 'PW'],
      [heightInput, dots.height, 'LL']
    ] as const
  ).map(([input, fromFile, command]) => {
    input.disabled = fromFile !== undefined
    input.title = fromFile === undefined ? '' : `Set by ^${command}${fromFile} in the file`
    input.value = fromFile === undefined ? (localStorage.getItem(input.id) ?? input.defaultValue) : (fromFile / dpmm).toFixed(1)
    return fromFile === undefined ? Number(input.value) : fromFile / dpmm
  })
  try {
    await ready
    // Grayscale keeps the renderer's anti-aliasing: small text stays readable when zoomed; bars come out the same.
    const labels = await zplToBase64MultipleAsync(text, width, height, dpmm, { grayscaleOutput: true })
    preview.replaceChildren(
      ...labels.map((png, i) =>
        Object.assign(new Image(), { src: `data:image/png;base64,${png}`, alt: `Label ${i + 1}`, draggable: false })
      )
    )
    labelWidth = width
    applyZoom()
    status.className = ''
    status.textContent = `${labels.length === 1 ? '1 label' : `${labels.length} labels`} · ${width.toFixed(1)} × ${height.toFixed(1)} mm`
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

// Toolbar size is per machine: the fallback for files without ^PW/^LL.
for (const input of size) {
  input.value = localStorage.getItem(input.id) ?? input.value
  input.addEventListener('change', () => {
    localStorage.setItem(input.id, input.value)
    render()
  })
}

// Zoom like a PDF viewer: 100% is the label's real size on screen (CSS mm), 'fit' shows each label whole.
const pxPerMm = 96 / 25.4
const steps = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6, 8]
let zoom: number | 'fit' = 'fit'
let labelWidth = 0

function currentScale() {
  if (zoom !== 'fit') return zoom
  const img = preview.querySelector('img')
  return img && labelWidth ? img.clientWidth / (labelWidth * pxPerMm) : 1
}

function applyZoom() {
  preview.classList.toggle('fit', zoom === 'fit')
  for (const img of preview.querySelectorAll('img')) img.style.width = zoom === 'fit' ? '' : `${labelWidth * zoom}mm`
  zoomLevel.textContent = zoom === 'fit' ? 'Fit' : `${Math.round(zoom * 100)}%`
}

/** Keeps the point under `anchor` (client coordinates; default the pane's center) in place. */
function setZoom(next: number | 'fit', anchor?: { x: number; y: number }) {
  const before = currentScale()
  const box = preview.getBoundingClientRect()
  const x = (anchor?.x ?? box.left + box.width / 2) - box.left
  const y = (anchor?.y ?? box.top + box.height / 2) - box.top
  const contentX = preview.scrollLeft + x
  const contentY = preview.scrollTop + y
  zoom = next === 'fit' ? 'fit' : Math.min(8, Math.max(0.1, next))
  applyZoom()
  if (zoom === 'fit') return
  preview.scrollLeft = (contentX * zoom) / before - x
  preview.scrollTop = (contentY * zoom) / before - y
}

function step(direction: 1 | -1) {
  const scale = currentScale()
  const next = direction > 0 ? steps.find((z) => z > scale + 0.01) : steps.filter((z) => z < scale - 0.01).at(-1)
  setZoom(next ?? (direction > 0 ? steps.at(-1)! : steps[0]))
}

byId('zoom-in').addEventListener('click', () => step(1))
byId('zoom-out').addEventListener('click', () => step(-1))
zoomLevel.addEventListener('click', () => setZoom(zoom === 'fit' ? 1 : 'fit'))
preview.addEventListener(
  'wheel',
  (event) => {
    // A trackpad pinch arrives as ctrl+wheel; plain wheel keeps scrolling.
    if (!event.ctrlKey && !event.metaKey) return
    event.preventDefault()
    setZoom(currentScale() * Math.exp(-event.deltaY * 0.01), { x: event.clientX, y: event.clientY })
  },
  { passive: false }
)
// Orca keeps Cmd/Ctrl +, - and 0 for its own window zoom, so the preview takes the bare keys once clicked.
preview.tabIndex = 0
preview.addEventListener('keydown', (event) => {
  if (event.altKey || event.metaKey || event.ctrlKey) return
  if (event.key === '=' || event.key === '+') step(1)
  else if (event.key === '-') step(-1)
  else if (event.key === '0') setZoom('fit')
  else if (event.key === '1') setZoom(1)
  else return
  event.preventDefault()
})
// Drag to pan, like a PDF viewer's hand tool.
preview.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return
  const start = { x: event.clientX, y: event.clientY, left: preview.scrollLeft, top: preview.scrollTop }
  const stop = new AbortController()
  preview.setPointerCapture(event.pointerId)
  preview.classList.add('panning')
  preview.addEventListener(
    'pointermove',
    (move) => {
      preview.scrollLeft = start.left - (move.clientX - start.x)
      preview.scrollTop = start.top - (move.clientY - start.y)
    },
    { signal: stop.signal }
  )
  for (const type of ['pointerup', 'pointercancel'] as const) {
    preview.addEventListener(
      type,
      () => {
        stop.abort()
        preview.classList.remove('panning')
      },
      { signal: stop.signal }
    )
  }
})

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
