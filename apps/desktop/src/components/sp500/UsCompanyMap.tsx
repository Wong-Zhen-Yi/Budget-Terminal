import { useEffect, useRef, useState } from 'react'
import { canvas, circleMarker, divIcon, featureGroup, geoJSON, layerGroup, map as leafletMap, marker, polygon, TileLayer, tooltip } from 'leaflet'
import type { CircleMarker, Coords, GeoJSON as GeoJsonLayer, LatLngBoundsExpression, LeafletMouseEvent, Map as LeafletMap, Marker } from 'leaflet'
import type { Sp500IncorporatedCompany } from '@shared/sp500'
import { US_STATES } from '@shared/usStates'
import { US_STATE_GEOGRAPHY } from '@/assets/us-state-geography'
import { Button } from '@/components/ui/Button'
import { MIN_DOT_SPACING, placeCompanies, stateOutlines, tileTouchesStates } from './incorporationPlacement'
import type { StateCode, StatePlacement } from './incorporationPlacement'
import 'leaflet/dist/leaflet.css'

export const stateCodes = (Object.keys(US_STATES) as StateCode[]).sort((a, b) => US_STATES[a].localeCompare(US_STATES[b]))
export const companyKey = (company: Sp500IncorporatedCompany) => company.cik ?? company.symbols[0]

type Selection = { state: string; company: string }
type OnSelect = (state: StateCode, company?: string) => void

const regions: Record<string, LatLngBoundsExpression> = {
  'Lower 48': [[24.4, -125], [49.6, -66.5]],
  Alaska: [[51, -179.8], [72, -129]],
  Hawaii: [[18.7, -160.5], [22.4, -154.6]],
}
const tiles = 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}'
const minZoom = 3
// Incorporation is a state-level fact; past this zoom extra tiles add cost without detail.
const maxZoom = 10

/** Requests only tiles that overlap a U.S. state, so other countries and open ocean are never downloaded. */
class UsTileLayer extends TileLayer {
  _isValidTile(coords: Coords): boolean {
    const base = (TileLayer.prototype as unknown as { _isValidTile(this: TileLayer, coords: Coords): boolean })._isValidTile
    return base.call(this, coords) && tileTouchesStates(coords.x, coords.y, coords.z)
  }
}

interface StateLayer {
  placement: StatePlacement
  button: HTMLButtonElement
  diameter: number
  label: Marker
  dots: CircleMarker[]
  mode?: 'dots' | 'bubble'
}
interface Dot { state: StateCode; key: string; title: string }

interface Engine {
  element: HTMLDivElement
  map: LeafletMap
  fitted: boolean
  renderer: ReturnType<typeof canvas>
  hover: ReturnType<typeof tooltip>
  dots: ReturnType<typeof featureGroup>
  labels: ReturnType<typeof layerGroup>
  outline?: GeoJsonLayer
  states: Map<StateCode, StateLayer>
  dotByKey: Map<string, CircleMarker>
  dotInfo: Map<CircleMarker, Dot>
  highlighted: string
  selectedState: string
  onSelect: OnSelect
  colors: { dot: string; ring: string; highlight: string; outline: string; border: string; fill: string }
}

/**
 * One Leaflet map for the app's lifetime. Leaving the page detaches its element instead of
 * destroying it, so returning shows the same view and already-downloaded tiles without a reload.
 */
let engine: Engine | undefined

function getEngine(): Engine {
  if (engine) return engine
  const style = getComputedStyle(document.documentElement)
  const token = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback
  const colors = {
    dot: token('--color-accent-hover', '#3b82e8'),
    ring: token('--color-bg', '#080b12'),
    highlight: token('--color-text', '#d5dee9'),
    outline: token('--color-accent-hover', '#3b82e8'),
    border: token('--color-border-strong', '#2c3e59'),
    fill: token('--color-surface-raised', '#121b2b'),
  }
  const element = document.createElement('div')
  element.className = 'sp-incorporation-leaflet'
  element.setAttribute('role', 'region')
  element.setAttribute('aria-label', 'United States map')
  element.setAttribute('aria-describedby', 'incorporation-map-key')
  const map = leafletMap(element, {
    zoomControl: false, attributionControl: false, minZoom, maxZoom, zoomSnap: 0.25, wheelPxPerZoomLevel: 100,
    preferCanvas: true, trackResize: false, fadeAnimation: false,
    zoomAnimation: !matchMedia('(prefers-reduced-motion: reduce)').matches,
    maxBounds: [[14, -190], [74, -60]], maxBoundsViscosity: 1,
  })
  map.createPane('state-boundaries').style.zIndex = '190'
  geoJSON(US_STATE_GEOGRAPHY, {
    pane: 'state-boundaries', interactive: false,
    style: { color: colors.border, fillColor: colors.fill, weight: 1, fillOpacity: 1 },
  }).addTo(map)
  new UsTileLayer(tiles, {
    className: 'sp-incorporation-tiles', minZoom, maxZoom, noWrap: true, keepBuffer: 1,
    updateWhenZooming: false, referrerPolicy: 'no-referrer',
  }).addTo(map)
  // Tiles along the border also cover Canada, Mexico and the sea; paint over everything outside the states.
  map.createPane('outside-mask').style.zIndex = '250'
  polygon([[[85, -260], [85, 10], [-85, 10], [-85, -260]], ...stateOutlines()], {
    pane: 'outside-mask', interactive: false, stroke: false, fillColor: colors.ring, fillOpacity: 1,
  }).addTo(map)

  const dots = featureGroup().addTo(map)
  const labels = layerGroup().addTo(map)
  const hover = tooltip({ direction: 'top', offset: [0, -5], opacity: 1, className: 'sp-map-tooltip' })
  const created: Engine = {
    element, map, fitted: false, renderer: canvas({ tolerance: 4 }), hover, dots, labels, states: new Map(), dotByKey: new Map(), dotInfo: new Map(),
    highlighted: '', selectedState: '', onSelect: () => {}, colors,
  }
  dots.on('mouseover', (event: LeafletMouseEvent) => {
    const dot = event.propagatedFrom as CircleMarker
    const info = created.dotInfo.get(dot)
    if (!info) return
    const text = document.createElement('span')
    text.textContent = info.title
    map.openTooltip(hover.setLatLng(dot.getLatLng()).setContent(text))
  })
  dots.on('mouseout', () => map.closeTooltip(hover))
  dots.on('click', (event: LeafletMouseEvent) => {
    const info = created.dotInfo.get(event.propagatedFrom as CircleMarker)
    if (info) created.onSelect(info.state, info.key)
  })
  map.on('zoomend', () => applyZoom(created))
  engine = created
  return created
}

const dotRadius = (spacing: number) => Math.min(4.5, Math.max(2, spacing * 0.32))

function styleDot(state: Engine, dot: CircleMarker, highlighted: boolean, spacing: number) {
  const radius = dotRadius(spacing)
  dot.setStyle(highlighted
    ? { fillColor: state.colors.highlight, color: state.colors.dot, weight: 2 }
    : { fillColor: state.colors.dot, color: state.colors.ring, weight: 1 })
  dot.setRadius(highlighted ? radius + 2 : radius)
  if (highlighted) dot.bringToFront()
}

/** Each state shows a count bubble until its dots are far enough apart to read individually. */
function applyZoom(state: Engine) {
  const zoom = state.map.getZoom()
  for (const layer of state.states.values()) {
    const spacing = layer.placement.spacing * 2 ** zoom
    const mode = spacing + 1e-6 >= MIN_DOT_SPACING ? 'dots' : 'bubble'
    if (mode !== layer.mode) {
      layer.mode = mode
      layer.button.dataset.mode = mode
      layer.label.setLatLng(mode === 'dots' ? layer.placement.south : layer.placement.anchor)
      for (const dot of layer.dots) {
        if (mode === 'dots') state.dots.addLayer(dot)
        else state.dots.removeLayer(dot)
      }
    }
    if (mode === 'dots') for (const dot of layer.dots) styleDot(state, dot, state.dotInfo.get(dot)?.key === state.highlighted, spacing)
    // A large bubble wider than its state would hide its neighbours, so it moves aside on a leader line.
    else layer.button.toggleAttribute('data-callout', layer.diameter >= 28 && layer.diameter > layer.placement.width * 2 ** zoom * 1.5)
  }
}

function setCompanies(state: Engine, companies: ReadonlyMap<string, Sp500IncorporatedCompany[]>) {
  state.dots.clearLayers()
  state.labels.clearLayers()
  state.states.clear()
  state.dotByKey.clear()
  state.dotInfo.clear()
  // Larger groups sit underneath so neighbouring small bubbles stay clickable.
  const codes = stateCodes.filter(code => companies.get(code)?.length).sort((a, b) => companies.get(b)!.length - companies.get(a)!.length)
  for (const [order, code] of codes.entries()) {
    const rows = companies.get(code)!
    const placement = placeCompanies(code, rows.length)
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'sp-map-state'
    button.dataset.state = code
    button.setAttribute('aria-label', `${US_STATES[code]}, ${rows.length} ${rows.length === 1 ? 'company' : 'companies'}`)
    button.setAttribute('aria-pressed', String(state.selectedState === code))
    button.title = button.getAttribute('aria-label')!
    const diameter = Math.round(16 + 2.4 * Math.sqrt(rows.length))
    button.style.setProperty('--size', `${diameter}px`)
    const codeLabel = document.createElement('span')
    codeLabel.textContent = code
    const count = document.createElement('b')
    count.textContent = String(rows.length)
    button.append(codeLabel, count)
    button.addEventListener('click', () => state.onSelect(code))
    const label = marker(placement.anchor, {
      keyboard: false, interactive: false, zIndexOffset: order * 10,
      icon: divIcon({ className: 'sp-map-marker', iconSize: [0, 0], html: button }),
    }).addTo(state.labels)
    const dots = rows.map((company, index) => {
      const key = companyKey(company)
      const dot = circleMarker(placement.points[index], { renderer: state.renderer, radius: 2, fillOpacity: 1, bubblingMouseEvents: false })
      state.dotByKey.set(key, dot)
      state.dotInfo.set(dot, { state: code, key, title: `${company.name} · ${company.symbols.join(', ')}` })
      return dot
    })
    state.states.set(code, { placement, button, diameter, label, dots })
  }
  state.map.whenReady(() => applyZoom(state))
}

function setSelection(state: Engine, selection: Selection) {
  if (state.selectedState !== selection.state) {
    state.selectedState = selection.state
    for (const [code, layer] of state.states) layer.button.setAttribute('aria-pressed', String(code === selection.state))
    state.outline?.remove()
    const feature = US_STATE_GEOGRAPHY.features.find(item => item.properties?.state === selection.state)
    state.outline = feature ? geoJSON(feature, {
      interactive: false, style: { renderer: state.renderer, color: state.colors.outline, weight: 2, fill: false },
    }).addTo(state.map) : undefined
    state.outline?.bringToBack()
  }
  if (state.highlighted !== selection.company) {
    const previous = state.dotByKey.get(state.highlighted)
    state.highlighted = selection.company
    const zoom = state.map.getZoom()
    for (const dot of [previous, state.dotByKey.get(selection.company)]) {
      const info = dot && state.dotInfo.get(dot)
      const layer = info && state.states.get(info.state)
      if (dot && info && layer?.mode === 'dots') styleDot(state, dot, info.key === selection.company, layer.placement.spacing * 2 ** zoom)
    }
  }
}

/** Bring the selected state's dots (or the selected company) into view at a zoom that separates them. */
function focusSelection(state: Engine, selection: Selection) {
  const layer = state.states.get(selection.state as StateCode)
  if (!layer) return
  const { map } = state
  const zoom = map.getZoom()
  const target = Math.min(maxZoom, Math.max(zoom, Math.ceil(layer.placement.revealZoom * 4) / 4))
  const point = state.dotByKey.get(selection.company)?.getLatLng() ?? layer.placement.center
  if (zoom >= target && map.getBounds().pad(-0.1).contains(point)) return
  map.setView(point, target, { animate: false })
}

export function UsCompanyMap({ companies, selection, onSelect }: {
  companies: ReadonlyMap<string, Sp500IncorporatedCompany[]>
  selection: Selection
  onSelect: OnSelect
}) {
  const host = useRef<HTMLDivElement>(null)
  const previousSelection = useRef(selection)
  const [zoom, setZoom] = useState(() => engine?.fitted ? engine.map.getZoom() : 4)

  useEffect(() => {
    const node = host.current
    if (!node) return
    const shared = getEngine()
    const { map } = shared
    node.append(shared.element)
    const resize = () => {
      if (node.clientWidth === 0 || node.clientHeight === 0) return
      map.invalidateSize({ pan: false })
      if (!shared.fitted) {
        shared.fitted = true
        map.fitBounds(regions['Lower 48'], { padding: [24, 24], animate: false })
      }
      setZoom(map.getZoom())
    }
    const zoomed = () => setZoom(map.getZoom())
    const observer = new ResizeObserver(resize)
    observer.observe(node)
    map.on('zoomend', zoomed)
    resize()
    return () => {
      observer.disconnect()
      map.off('zoomend', zoomed)
      map.closeTooltip(shared.hover)
      shared.element.remove()
    }
  }, [])

  useEffect(() => { getEngine().onSelect = onSelect }, [onSelect])
  useEffect(() => { setCompanies(getEngine(), companies) }, [companies])
  useEffect(() => {
    const shared = getEngine()
    setSelection(shared, selection)
    if (previousSelection.current === selection) return
    previousSelection.current = selection
    shared.map.whenReady(() => focusSelection(shared, selection))
  }, [selection])

  return <div className="sp-incorporation-plot">
    <div ref={host} className="sp-incorporation-host" />
    <div className="sp-map-zoom" role="group" aria-label="Map zoom">
      <Button aria-label="Zoom in" disabled={zoom >= maxZoom} onClick={() => engine?.map.zoomIn(1, { animate: false })}>+</Button>
      <Button aria-label="Zoom out" disabled={zoom <= minZoom} onClick={() => engine?.map.zoomOut(1, { animate: false })}>−</Button>
      <output aria-label="Zoom level">z{Number(zoom.toFixed(2))}</output>
    </div>
    <div className="sp-map-regions" role="group" aria-label="Map views">
      {Object.entries(regions).map(([name, bounds]) => <Button key={name} onClick={() => engine?.map.fitBounds(bounds, { padding: [24, 24], animate: false })}>{name}</Button>)}
    </div>
  </div>
}
