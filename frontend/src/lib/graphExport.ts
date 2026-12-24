import { saveFile } from './saveFile'

export type GraphExportFormat = 'png' | 'svg'
export type GraphExportScope = 'view' | 'full'
export type GraphExportBackground = 'current' | 'plain' | 'white' | 'transparent'
export type GraphExportScale = 1 | 2 | 4

export type GraphExportOptions = {
  format: GraphExportFormat
  scope: GraphExportScope
  background: GraphExportBackground
  scale: GraphExportScale
  showNames: boolean
  keepHighlight: boolean
  addLegend: boolean
}

export type GraphExportSource = {
  svg: SVGSVGElement
  stage: HTMLElement | null
  zh: boolean
  label?: string | null
  /** Pre-resolved (downscaled) data URL of the map's galaxy backdrop. */
  backgroundDataUrl?: string | null
}

export type BuiltGraphExport = {
  svg: string
  fileName: string
  width: number
  height: number
}

type Box = { x: number; y: number; width: number; height: number }

const SVG_NS = 'http://www.w3.org/2000/svg'
const MAX_PNG_SIDE = 10000
const MAX_PNG_PIXELS = 32_000_000
const BACKGROUND_CACHE_LIMIT = 1920

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

function escapeXml(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function fmt(value: number) {
  return Number.isFinite(value) ? Number(value.toFixed(3)).toString() : '0'
}

function parseSvgFragment(markup: string): Element[] {
  const doc = new DOMParser().parseFromString(`<svg xmlns="${SVG_NS}">${markup}</svg>`, 'image/svg+xml')
  return [...doc.documentElement.childNodes]
    .filter((node): node is Element => node.nodeType === 1)
    .map((node) => document.importNode(node, true))
}

function matrixBox(matrix: DOMMatrix, box: Box): Box {
  const points = [
    [box.x, box.y],
    [box.x + box.width, box.y],
    [box.x, box.y + box.height],
    [box.x + box.width, box.y + box.height],
  ].map(([x, y]) => new DOMPoint(x, y).matrixTransform(matrix))
  const xs = points.map((point) => point.x)
  const ys = points.map((point) => point.y)
  const minX = Math.min(...xs)
  const minY = Math.min(...ys)
  return { x: minX, y: minY, width: Math.max(...xs) - minX, height: Math.max(...ys) - minY }
}

function unionBox(target: Box | null, next: Box | null): Box | null {
  if (!next) return target
  if (!target) return next
  const minX = Math.min(target.x, next.x)
  const minY = Math.min(target.y, next.y)
  const maxX = Math.max(target.x + target.width, next.x + next.width)
  const maxY = Math.max(target.y + target.height, next.y + next.height)
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

function localBoxToRoot(el: SVGGraphicsElement, inverseRoot: DOMMatrix): Box | null {
  if (typeof el.getScreenCTM !== 'function') return null
  let screen: DOMMatrix | null = null
  let bbox: DOMRect | null = null
  try {
    screen = el.getScreenCTM()
    bbox = el.getBBox()
  } catch {
    return null
  }
  if (!screen || !bbox || (!bbox.width && !bbox.height)) return null
  return matrixBox(inverseRoot.multiply(screen), { x: bbox.x, y: bbox.y, width: bbox.width, height: bbox.height })
}

function computeContentBounds(
  svg: SVGSVGElement,
  inverseRoot: DOMMatrix,
  options: { showNames: boolean; keepHighlight: boolean },
): Box | null {
  let bounds: Box | null = null
  const add = (box: Box | null) => { bounds = unionBox(bounds, box) }

  svg.querySelectorAll('.home-map-node').forEach((node) => {
    const muted = node.classList.contains('trace-muted')
    node.querySelectorAll(':scope > circle').forEach((circle) => {
      if (!options.keepHighlight && circle.classList.contains('home-map-node-ring')) return
      if (!options.keepHighlight && (circle.classList.contains('trace-goal-ring') || circle.classList.contains('trace-current-ring') || circle.classList.contains('trace-candidate-ring'))) return
      add(localBoxToRoot(circle as SVGGraphicsElement, inverseRoot))
    })
    if (options.showNames && !muted) {
      const label = node.querySelector('.home-map-node-name')
      if (label) add(localBoxToRoot(label as SVGGraphicsElement, inverseRoot))
    }
  })

  svg.querySelectorAll('.home-map-path, .live-expanded-edge').forEach((path) => {
    add(localBoxToRoot(path as SVGGraphicsElement, inverseRoot))
  })
  svg.querySelectorAll('.flow-mark').forEach((mark) => {
    add(localBoxToRoot(mark as SVGGraphicsElement, inverseRoot))
  })
  svg.querySelectorAll('.home-edge-label, .expanded-edge-label').forEach((label) => {
    const style = getComputedStyle(label)
    if (parseFloat(style.opacity || '1') <= 0.05) return
    if (style.display === 'none' || style.visibility === 'hidden') return
    add(localBoxToRoot(label as SVGGraphicsElement, inverseRoot))
  })
  return bounds
}

const PATH_PROPS = ['fill', 'stroke', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'fill-opacity', 'stroke-opacity']
const CIRCLE_PROPS = ['fill', 'stroke', 'fill-opacity', 'stroke-opacity']
const TEXT_PROPS = [
  'fill', 'stroke', 'stroke-width', 'fill-opacity', 'stroke-opacity', 'font-family', 'font-size',
  'font-weight', 'font-style', 'text-anchor', 'paint-order', 'letter-spacing', 'dominant-baseline',
]

function copyComputedStyle(
  live: Element,
  clone: Element,
  liveByClone: WeakMap<Element, Element>,
  vectorStrokes: Map<Element, number>,
) {
  const source = live as SVGElement
  const target = clone as SVGElement
  if (!target.style) return
  liveByClone.set(clone, live)
  const tag = live.tagName.toLowerCase()
  const cs = getComputedStyle(live)
  const set = (prop: string, value: string) => target.style.setProperty(prop, value)
  const copy = (prop: string, skip: string[] = []) => {
    const value = cs.getPropertyValue(prop)
    if (!value || skip.includes(value)) return
    set(prop, value)
  }
  // `non-scaling-stroke` pins strokes to the live viewport's CSS pixels. The
  // clone is rendered at an arbitrary export scale, so remember the intended
  // pixel weight and convert it to local user units once that scale is known.
  const copyVectorAwareStroke = () => {
    const vectorEffect = cs.getPropertyValue('vector-effect')
    if (vectorEffect === 'non-scaling-stroke') {
      vectorStrokes.set(clone, parseFloat(cs.getPropertyValue('stroke-width')) || 0)
      target.style.removeProperty('vector-effect')
      return
    }
    copy('stroke-width')
  }

  if (tag === 'path') {
    PATH_PROPS.forEach((prop) => copy(prop))
    copyVectorAwareStroke()
    copy('opacity', ['1'])
    copy('filter', ['none'])
    return
  }
  if (tag === 'circle') {
    CIRCLE_PROPS.forEach((prop) => copy(prop))
    copyVectorAwareStroke()
    copy('opacity', ['1'])
    copy('filter', ['none'])
    copy('scale', ['none', '1'])
    return
  }
  if (tag === 'text') {
    TEXT_PROPS.forEach((prop) => copy(prop))
    copy('opacity', ['1'])
    copy('filter', ['none'])
    return
  }
  // Group-level presentation (depth opacity, blur/drop-shadow, parallax/star scale).
  copy('opacity', ['1'])
  copy('filter', ['none'])
  copy('translate', ['none', '0px', '0px 0px'])
  copy('scale', ['none', '1'])
}

function clearHighlights(clone: SVGSVGElement, vectorStrokes: Map<Element, number>) {
  const styleOf = (el: Element) => (el as SVGElement).style

  // Foreground nodes and edges are absent from the base layer. Keep their
  // geometry when removing the selection styling, including in "only" mode.
  clone.querySelectorAll('.map-foreground').forEach(el => el.classList.replace('map-foreground', 'map-base'))
  clone.querySelectorAll('.map-base .home-map-edge-group').forEach(el => styleOf(el).removeProperty('filter'))
  clone.querySelectorAll('.is-distant').forEach((el) => {
    el.classList.remove('is-distant')
    styleOf(el).setProperty('opacity', '1')
    styleOf(el).removeProperty('filter')
  })
  clone.querySelector('.home-map-camera')?.classList.remove('has-depth-focus')

  clone.querySelectorAll('.home-map-path').forEach((el) => {
    const cls = el.classList
    if (!(cls.contains('active') || cls.contains('highlighted') || cls.contains('pathway'))) return
    cls.remove('active', 'highlighted', 'pathway')
    styleOf(el).setProperty('stroke', cls.contains('multi') ? 'rgba(224, 235, 255, 0.84)' : 'rgba(181, 214, 255, 0.76)')
    styleOf(el).removeProperty('filter')
    styleOf(el).setProperty('opacity', '1')
    vectorStrokes.set(el, 0.85)
  })

  const reactionColors = ['#a8687d', '#5b8794', '#b39a4b', '#6f8f72', '#7d789b', '#7d789b', '#7d789b', '#7d789b', '#7d789b', '#7d789b']
  clone.querySelectorAll('.live-expanded-edge').forEach((el) => {
    const cls = el.classList
    if (!(cls.contains('highlighted') || cls.contains('selected') || cls.contains('pathway') || cls.contains('scope-retrieved'))) return
    cls.remove('highlighted', 'selected', 'pathway', 'scope-retrieved')
    let color = '#a8687d'
    if (cls.contains('merged-source-line')) {
      color = cls.contains('src-trembl') ? '#f0b64c'
        : cls.contains('src-ai_literature') ? '#a894d6'
          : cls.contains('src-manual_literature') ? '#5f9fd6' : '#a8687d'
    } else {
      for (let index = 0; index < 10; index += 1) {
        if (cls.contains(`reaction-color-${index}`)) color = reactionColors[index]
      }
      if (cls.contains('single-reaction')) color = '#a8687d'
    }
    let opacity = '1'
    let widthPx = cls.contains('merged-source-line') ? 1.3 : 1.05
    if (cls.contains('scope-background')) {
      color = 'rgba(152, 160, 168, 0.55)'
      opacity = '0.72'
      widthPx = 0.8
    }
    styleOf(el).setProperty('stroke', color)
    styleOf(el).setProperty('opacity', opacity)
    styleOf(el).removeProperty('filter')
    vectorStrokes.set(el, widthPx)
  })

  clone.querySelectorAll('.home-map-node').forEach((node) => {
    const cls = node.classList
    if (!node.matches('.selected, .highlighted, .pathway, .neighbor, .search-anchor')) return
    cls.remove('selected', 'highlighted', 'pathway', 'neighbor', 'search-anchor')
    node.querySelectorAll('.home-map-node-ring').forEach((ring) => ring.remove())
    const dot = node.querySelector('.home-map-node-dot')
    if (dot) {
      styleOf(dot).setProperty('fill', 'url("#home-star") rgb(255, 224, 154)')
      styleOf(dot).setProperty('stroke', 'none')
      styleOf(dot).setProperty('stroke-width', '0.16px')
      styleOf(dot).setProperty('opacity', '1')
      styleOf(dot).removeProperty('scale')
      styleOf(dot).setProperty('filter', 'drop-shadow(rgba(255, 196, 86, 0.68) 0 0 0.35px)')
    }
    const name = node.querySelector('.home-map-node-name')
    if (name) styleOf(name).setProperty('fill', '#f3f7ff')
  })
}

function applyNodeNamePreference(clone: SVGSVGElement, showNames: boolean) {
  if (!showNames) {
    clone.querySelectorAll('.home-map-node-name').forEach((el) => el.remove())
    return
  }
  clone.querySelectorAll('.home-map-node').forEach((node) => {
    if (node.classList.contains('trace-muted')) return
    const label = node.querySelector('.home-map-node-name')
    if (label) (label as SVGElement).style.setProperty('opacity', '0.94')
  })
}

const PRINT_PALETTE = {
  highlight: '#c9561b',
  edge: '#4b6079',
  edgeStrong: '#3f536b',
  edgeMuted: 'rgba(120, 134, 150, 0.62)',
  text: '#0f2038',
  halo: '#ffffff',
  nodeFill: 'url("#graph-export-node-light")',
  nodeStroke: '#8a6715',
}

function applyLightPalette(clone: SVGSVGElement) {
  // Print-friendly: dark grey-blue links, deep gold nodes, deep orange highlights,
  // dark navy text with a white halo, no shadows.
  clone.querySelectorAll('[style]').forEach((el) => {
    const style = (el as SVGElement).style
    if (style.getPropertyValue('filter')) style.removeProperty('filter')
  })

  // Focus dimming is tuned for a dark starfield; keep a softer version on paper
  // so context stays legible while highlights still stand out.
  clone.querySelectorAll('.is-distant').forEach((el) => {
    ;(el as SVGElement).style.setProperty('opacity', el.classList.contains('home-map-node') ? '0.52' : '0.45')
  })

  clone.querySelectorAll('.home-map-path').forEach((el) => {
    const cls = el.classList
    const highlighted = cls.contains('highlighted') || cls.contains('active') || cls.contains('pathway')
    ;(el as SVGElement).style.setProperty('stroke', highlighted ? PRINT_PALETTE.highlight : cls.contains('multi') ? PRINT_PALETTE.edgeStrong : PRINT_PALETTE.edge)
  })

  clone.querySelectorAll('.live-expanded-edge').forEach((el) => {
    const cls = el.classList
    const selected = cls.contains('selected')
    const pathway = cls.contains('pathway')
    const scopeBackground = cls.contains('scope-background')
    const highlighted = (cls.contains('highlighted') && !scopeBackground) || selected || pathway
    let color: string = PRINT_PALETTE.edge
    if (highlighted) {
      color = PRINT_PALETTE.highlight
      ;(el as SVGElement).style.setProperty('opacity', '1')
    } else if (scopeBackground) {
      color = PRINT_PALETTE.edgeMuted
    } else if (cls.contains('merged-source-line')) {
      color = cls.contains('src-trembl') ? '#a36a08'
        : cls.contains('src-ai_literature') ? '#5b4a86'
          : cls.contains('src-manual_literature') ? '#245e8f' : PRINT_PALETTE.edge
    }
    ;(el as SVGElement).style.setProperty('stroke', color)
  })

  clone.querySelectorAll('.home-edge-label, .expanded-edge-label, .home-map-node-name').forEach((el) => {
    const style = (el as SVGElement).style
    style.setProperty('fill', PRINT_PALETTE.text)
    style.setProperty('stroke', PRINT_PALETTE.halo)
    style.setProperty('stroke-opacity', '0.92')
  })

  clone.querySelectorAll('.flow-mark').forEach((mark) => {
    mark.querySelectorAll('path').forEach((path) => {
      const style = (path as SVGElement).style
      style.setProperty('fill', '#ffffff')
      style.setProperty('stroke', '#2f435c')
    })
    mark.querySelectorAll('circle').forEach((circle) => {
      const style = (circle as SVGElement).style
      style.setProperty('fill', '#ffffff')
      style.setProperty('stroke', '#2f435c')
    })
  })

  clone.querySelectorAll('.home-map-node').forEach((node) => {
    const cls = node.classList
    const emphasized = cls.contains('selected') || cls.contains('highlighted') || cls.contains('pathway')
    const neighbor = cls.contains('neighbor')
    node.querySelectorAll('circle').forEach((circle) => {
      const style = (circle as SVGElement).style
      if (circle.classList.contains('home-map-node-ring')) {
        style.setProperty('fill', 'none')
        style.setProperty('stroke', PRINT_PALETTE.highlight)
        return
      }
      if (circle.classList.contains('trace-goal-ring') || circle.classList.contains('trace-current-ring')) {
        style.setProperty('stroke', PRINT_PALETTE.highlight)
        return
      }
      if (circle.classList.contains('trace-candidate-ring')) {
        style.setProperty('stroke', PRINT_PALETTE.edge)
        return
      }
      if (emphasized) {
        style.setProperty('fill', '#d0641e')
        style.setProperty('stroke', '#8a3f12')
      } else {
        style.setProperty('fill', PRINT_PALETTE.nodeFill)
        style.setProperty('stroke', neighbor ? PRINT_PALETTE.highlight : PRINT_PALETTE.nodeStroke)
        if (!neighbor) style.setProperty('stroke-width', '0.08px')
      }
    })
  })
}

function backgroundMarkup(
  vb: Box,
  liveRect: DOMRect,
  stageRect: DOMRect,
  scope: GraphExportScope,
  background: GraphExportBackground,
  backgroundDataUrl: string | null,
): string {
  if (background === 'transparent') return ''
  if (background === 'white') {
    return `<rect x="${fmt(vb.x)}" y="${fmt(vb.y)}" width="${fmt(vb.width)}" height="${fmt(vb.height)}" fill="#ffffff" />`
  }
  if (background === 'plain') {
    return `<rect x="${fmt(vb.x)}" y="${fmt(vb.y)}" width="${fmt(vb.width)}" height="${fmt(vb.height)}" fill="url(#graph-export-bg-plain)" />`
  }
  const userPerPxX = vb.width / Math.max(1, liveRect.width)
  const userPerPxY = vb.height / Math.max(1, liveRect.height)
  const imageBox: Box = scope === 'view'
    ? {
      x: vb.x + (stageRect.left - liveRect.left) * userPerPxX,
      y: vb.y + (stageRect.top - liveRect.top) * userPerPxY,
      width: stageRect.width * userPerPxX,
      height: stageRect.height * userPerPxY,
    }
    : vb
  const rect = `<rect x="${fmt(vb.x)}" y="${fmt(vb.y)}" width="${fmt(vb.width)}" height="${fmt(vb.height)}" fill="#050e22" />`
  if (!backgroundDataUrl) {
    return `${rect}<rect x="${fmt(vb.x)}" y="${fmt(vb.y)}" width="${fmt(vb.width)}" height="${fmt(vb.height)}" fill="url(#graph-export-bg-plain)" />`
  }
  const image = `<image href="${backgroundDataUrl}" x="${fmt(imageBox.x)}" y="${fmt(imageBox.y)}" width="${fmt(imageBox.width)}" height="${fmt(imageBox.height)}" preserveAspectRatio="xMidYMid slice" />`
  const shade = `<rect x="${fmt(vb.x)}" y="${fmt(vb.y)}" width="${fmt(vb.width)}" height="${fmt(vb.height)}" fill="url(#graph-export-bg-shade)" />`
  return `${rect}${image}${shade}`
}

function defsMarkup(light: boolean) {
  const lightDefs = light
    ? `<radialGradient id="graph-export-node-light" cx="36%" cy="32%" r="72%">
        <stop offset="0%" stop-color="#f8dc8b" />
        <stop offset="35%" stop-color="#e0b34a" />
        <stop offset="70%" stop-color="#c09028" />
        <stop offset="100%" stop-color="#966d14" />
      </radialGradient>`
    : ''
  return `${lightDefs}
    <radialGradient id="graph-export-bg-plain" cx="53%" cy="54%" r="78%">
      <stop offset="0%" stop-color="#122a54" />
      <stop offset="52%" stop-color="#0a1a38" />
      <stop offset="100%" stop-color="#040c1d" />
    </radialGradient>
    <radialGradient id="graph-export-bg-shade" cx="53%" cy="54%" r="76%">
      <stop offset="0%" stop-color="#050f27" stop-opacity="0.65" />
      <stop offset="53%" stop-color="#06112a" stop-opacity="0.38" />
      <stop offset="92%" stop-color="#020717" stop-opacity="0.85" />
      <stop offset="100%" stop-color="#020717" stop-opacity="0.85" />
    </radialGradient>`
}

function chromeMarkup(vb: Box, baseWidth: number, options: GraphExportOptions, zh: boolean, light: boolean) {
  const u = vb.width / Math.max(1, baseWidth)
  const parts: string[] = []

  if (options.addLegend) {
    const rows: Array<[string, string]> = [
      [zh ? '化合物' : 'Compound', 'node'],
      [zh ? '反应连线' : 'Reaction', 'edge'],
      [zh ? '高亮 / 通路' : 'Highlight / pathway', 'highlight'],
    ]
    const boxW = 186 * u
    const boxH = 106 * u
    const x = vb.x + vb.width - boxW - 14 * u
    const y = vb.y + vb.height - boxH - 14 * u
    const boxFill = light ? 'rgba(255, 255, 255, 0.93)' : 'rgba(5, 14, 34, 0.8)'
    const boxStroke = light ? 'rgba(15, 32, 56, 0.2)' : 'rgba(180, 212, 255, 0.3)'
    const textFill = light ? '#0f2038' : '#e8f0fd'
    const edgeColor = light ? '#4b6079' : 'rgba(181, 214, 255, 0.9)'
    const highlightColor = light ? '#c9561b' : '#ffda87'
    const rowsMarkup = rows.map(([label, kind], index) => {
      const rowY = y + (25 + index * 27) * u
      const iconX = x + 20 * u
      const labelX = x + 44 * u
      let icon = ''
      if (kind === 'node') {
        icon = `<circle cx="${fmt(iconX)}" cy="${fmt(rowY)}" r="${fmt(5.5 * u)}" fill="${light ? PRINT_PALETTE.nodeFill : 'url(#home-star) rgb(255, 224, 154)'}"${light ? ` stroke="${PRINT_PALETTE.nodeStroke}" stroke-width="${fmt(0.6 * u)}"` : ''} />`
      } else if (kind === 'edge') {
        icon = `<line x1="${fmt(x + 11 * u)}" y1="${fmt(rowY)}" x2="${fmt(x + 28 * u)}" y2="${fmt(rowY)}" stroke="${edgeColor}" stroke-width="${fmt(1.5 * u)}" stroke-linecap="round" />
          <path d="M ${fmt(x + 27 * u)} ${fmt(rowY - 3.2 * u)} L ${fmt(x + 34 * u)} ${fmt(rowY)} L ${fmt(x + 27 * u)} ${fmt(rowY + 3.2 * u)} Z" fill="${edgeColor}" />`
      } else {
        icon = `<line x1="${fmt(x + 11 * u)}" y1="${fmt(rowY)}" x2="${fmt(x + 32 * u)}" y2="${fmt(rowY)}" stroke="${highlightColor}" stroke-width="${fmt(2 * u)}" stroke-linecap="round" />
          <circle cx="${fmt(iconX + 6 * u)}" cy="${fmt(rowY)}" r="${fmt(4.2 * u)}" fill="${highlightColor}" />`
      }
      return `${icon}<text x="${fmt(labelX)}" y="${fmt(rowY + 4 * u)}" fill="${textFill}" font-family="Inter, 'Segoe UI', 'Microsoft YaHei', system-ui, sans-serif" font-size="${fmt(12.5 * u)}" font-weight="600">${escapeXml(label)}</text>`
    }).join('')
    parts.push(`<g class="graph-export-legend">
      <rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(boxW)}" height="${fmt(boxH)}" rx="${fmt(9 * u)}" fill="${boxFill}" stroke="${boxStroke}" stroke-width="${fmt(1 * u)}" />
      ${rowsMarkup}
    </g>`)
  }
  return parts.join('')
}

function fitBaseSize(width: number, height: number, longSide: number): { width: number; height: number } {
  const aspect = width / Math.max(1e-6, height)
  let baseW = aspect >= 1 ? longSide : Math.round(longSide * aspect)
  let baseH = aspect >= 1 ? Math.round(longSide / aspect) : longSide
  const minSide = 360
  if (baseW < minSide) {
    const scale = minSide / baseW
    baseW = minSide
    baseH = Math.round(baseH * scale)
  }
  if (baseH < minSide) {
    const scale = minSide / baseH
    baseH = minSide
    baseW = Math.round(baseW * scale)
  }
  baseW = clamp(baseW, minSide, 3600)
  baseH = clamp(baseH, minSide, 3600)
  return { width: baseW, height: baseH }
}

export function graphExportFileName(label: string | null | undefined, format: GraphExportFormat, now = new Date()): string {
  let slug = (label || '').trim()
    .replace(/[\s/\\:*?"<>|]+/g, '_')
    .replace(/[^\p{L}\p{N}_-]+/gu, '')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40)
  if (!slug) slug = 'Graph'
  const yyyy = now.getFullYear()
  const mm = String(now.getMonth() + 1).padStart(2, '0')
  const dd = String(now.getDate()).padStart(2, '0')
  return `StaraseAtlas_${slug}_${yyyy}-${mm}-${dd}.${format}`
}

export function buildGraphExport(source: GraphExportSource, options: GraphExportOptions): BuiltGraphExport {
  const liveSvg = source.svg
  if (!liveSvg) throw new Error('Graph is not ready')
  const liveRect = liveSvg.getBoundingClientRect()
  if (liveRect.width < 2 || liveRect.height < 2) throw new Error('Graph is not visible')
  const liveCtm = liveSvg.getScreenCTM()
  if (!liveCtm) throw new Error('Graph is not visible')
  const inverseRoot = liveCtm.inverse()
  const viewBox = matrixBox(inverseRoot, { x: liveRect.left, y: liveRect.top, width: liveRect.width, height: liveRect.height })

  const clone = liveSvg.cloneNode(true) as SVGSVGElement
  const liveByClone = new WeakMap<Element, Element>()
  const vectorStrokes = new Map<Element, number>()
  const copyTree = (live: Element, target: Element) => {
    liveByClone.set(target, live)
    const tag = live.tagName.toLowerCase()
    if (tag === 'defs') return
    if (tag !== 'title') copyComputedStyle(live, target, liveByClone, vectorStrokes)
    const liveChildren = live.children
    const targetChildren = target.children
    const count = Math.min(liveChildren.length, targetChildren.length)
    for (let index = 0; index < count; index += 1) copyTree(liveChildren[index], targetChildren[index])
  }
  copyTree(liveSvg, clone)

  clone.querySelectorAll('title, .home-map-hit, [data-pair], .home-map-pan-layer').forEach((el) => el.remove())
  clone.removeAttribute('tabindex')
  clone.removeAttribute('role')
  clone.removeAttribute('aria-label')
  clone.removeAttribute('inert')
  clone.removeAttribute('style')
  clone.setAttribute('class', 'atlas-export-svg')
  clone.setAttribute('xmlns', SVG_NS)

  if (!options.keepHighlight) clearHighlights(clone, vectorStrokes)
  applyNodeNamePreference(clone, options.showNames)

  const light = options.background === 'white' || options.background === 'transparent'
  if (light) applyLightPalette(clone)

  let vb: Box
  if (options.scope === 'full') {
    const content = computeContentBounds(liveSvg, inverseRoot, { showNames: options.showNames, keepHighlight: options.keepHighlight })
    const fallback = viewBox
    const bounds = content ?? fallback
    const pad = Math.max(3, Math.max(bounds.width, bounds.height) * 0.06)
    vb = { x: bounds.x - pad, y: bounds.y - pad, width: bounds.width + pad * 2, height: bounds.height + pad * 2 }
  } else {
    vb = viewBox
  }
  if (!Number.isFinite(vb.width) || vb.width <= 0 || vb.height <= 0) throw new Error('Unable to compute export range')

  let base: { width: number; height: number }
  if (options.scope === 'view') {
    const baseW = clamp(Math.round(liveRect.width), 320, 2400)
    base = { width: baseW, height: Math.max(1, Math.round(baseW / (vb.width / vb.height))) }
  } else {
    base = fitBaseSize(vb.width, vb.height, 3000)
  }

  const scaleOut = base.width / vb.width
  const liveRootScale = Math.abs(liveCtm.a) || 1
  vectorStrokes.forEach((px, el) => {
    const live = liveByClone.get(el) as SVGGraphicsElement | undefined
    let localToRoot = 1
    try {
      const matrix = live?.getCTM?.()
      if (matrix && Math.abs(matrix.a) > 1e-6) localToRoot = Math.abs(matrix.a) / liveRootScale
    } catch { /* detached element */ }
    if (!Number.isFinite(localToRoot) || localToRoot < 1e-6) localToRoot = 1
    const localWidth = px / Math.max(1e-6, scaleOut * localToRoot)
    ;(el as SVGElement).style.setProperty('stroke-width', `${localWidth}px`)
  })

  clone.setAttribute('viewBox', `${fmt(vb.x)} ${fmt(vb.y)} ${fmt(vb.width)} ${fmt(vb.height)}`)
  clone.setAttribute('width', String(base.width))
  clone.setAttribute('height', String(base.height))
  clone.setAttribute('preserveAspectRatio', 'xMidYMid meet')

  // Definitions used by the backdrop, the light node fill and the legend chrome.
  const defsNodes = parseSvgFragment(defsMarkup(light))
  let defs = clone.querySelector('defs')
  if (!defs) {
    defs = document.createElementNS(SVG_NS, 'defs')
    clone.insertBefore(defs, clone.firstChild)
  }
  defsNodes.forEach((node) => defs!.insertBefore(node, defs!.firstChild))

  const stageRect = source.stage?.getBoundingClientRect() ?? liveRect
  const bgMarkup = backgroundMarkup(vb, liveRect, stageRect, options.scope, options.background, source.backgroundDataUrl ?? null)
  if (bgMarkup) {
    const bgNodes = parseSvgFragment(bgMarkup)
    const camera = clone.querySelector('.home-map-camera')
    bgNodes.forEach((node) => clone.insertBefore(node, camera ?? null))
  }

  const chrome = chromeMarkup(vb, base.width, options, source.zh, light)
  if (chrome) {
    const chromeNodes = parseSvgFragment(chrome)
    chromeNodes.forEach((node) => clone.appendChild(node))
  }

  const svg = new XMLSerializer().serializeToString(clone)
  return {
    svg,
    fileName: graphExportFileName(source.label, options.format),
    width: base.width,
    height: base.height,
  }
}

const backgroundCache = new Map<string, Promise<string | null>>()

function loadImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.decoding = 'async'
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('Background image failed to load'))
    image.src = url
  })
}

function backgroundUrlFromStage(stage: HTMLElement | null): string | null {
  if (!stage) return null
  const style = getComputedStyle(stage)
  const raw = style.getPropertyValue('--atlas-background-image') || style.backgroundImage || ''
  const match = raw.match(/url\((["']?)(.*?)\1\)/)
  const url = match?.[2]?.trim()
  if (!url) return null
  return new URL(url, window.location.href).href
}

/** Resolve and downscale the map's galaxy backdrop once, returning a data URL that
 *  can be embedded into a standalone SVG without CORS/taint issues. */
export function loadStageBackgroundDataUrl(stage: HTMLElement | null): Promise<string | null> {
  const url = backgroundUrlFromStage(stage)
  if (!url) return Promise.resolve(null)
  const cached = backgroundCache.get(url)
  if (cached) return cached
  const promise = (async () => {
    try {
      const response = await fetch(url)
      if (!response.ok) return null
      const blob = await response.blob()
      const blobUrl = URL.createObjectURL(blob)
      try {
        const image = await loadImageElement(blobUrl)
        const scale = Math.min(1, BACKGROUND_CACHE_LIMIT / Math.max(image.naturalWidth || 1, image.naturalHeight || 1))
        const width = Math.max(1, Math.round((image.naturalWidth || 1) * scale))
        const height = Math.max(1, Math.round((image.naturalHeight || 1) * scale))
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        const context = canvas.getContext('2d')
        if (!context) return null
        context.drawImage(image, 0, 0, width, height)
        return canvas.toDataURL('image/jpeg', 0.82)
      } finally {
        URL.revokeObjectURL(blobUrl)
      }
    } catch {
      return null
    }
  })()
  backgroundCache.set(url, promise)
  return promise
}

function renderGraphPng(svg: string, baseWidth: number, baseHeight: number, scale: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    let factor = scale
    factor = Math.min(factor, MAX_PNG_SIDE / baseWidth, MAX_PNG_SIDE / baseHeight)
    factor = Math.min(factor, Math.sqrt(MAX_PNG_PIXELS / Math.max(1, baseWidth * baseHeight)))
    if (!Number.isFinite(factor) || factor <= 0) factor = 1
    const outWidth = Math.max(1, Math.round(baseWidth * factor))
    const outHeight = Math.max(1, Math.round(baseHeight * factor))
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const image = new Image()
    image.decoding = 'async'
    image.onload = () => {
      URL.revokeObjectURL(url)
      try {
        const canvas = document.createElement('canvas')
        canvas.width = outWidth
        canvas.height = outHeight
        const context = canvas.getContext('2d')
        if (!context) throw new Error('Canvas is unavailable')
        context.drawImage(image, 0, 0, outWidth, outHeight)
        canvas.toBlob((png) => {
          if (png) resolve(png)
          else reject(new Error('PNG encoding failed'))
        }, 'image/png')
      } catch (error) {
        reject(error instanceof Error ? error : new Error('PNG export failed'))
      }
    }
    image.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('SVG rasterisation failed'))
    }
    image.src = url
  })
}

export async function runGraphExport(source: GraphExportSource, options: GraphExportOptions): Promise<BuiltGraphExport> {
  let backgroundDataUrl = source.backgroundDataUrl
  if (options.background === 'current' && !backgroundDataUrl) {
    backgroundDataUrl = await loadStageBackgroundDataUrl(source.stage)
  }
  const built = buildGraphExport({ ...source, backgroundDataUrl }, options)
  if (options.format === 'svg') {
    const blob = new Blob([`<?xml version="1.0" encoding="UTF-8"?>\n`, built.svg], { type: 'image/svg+xml;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    saveFile(url, built.fileName)
    window.setTimeout(() => URL.revokeObjectURL(url), 5000)
    return built
  }
  const png = await renderGraphPng(built.svg, built.width, built.height, options.scale)
  const url = URL.createObjectURL(png)
  saveFile(url, built.fileName)
  window.setTimeout(() => URL.revokeObjectURL(url), 5000)
  return built
}
