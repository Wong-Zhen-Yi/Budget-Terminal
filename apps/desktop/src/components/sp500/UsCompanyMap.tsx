import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { divIcon, geoJSON, map as leafletMap, marker, tileLayer } from 'leaflet'
import type { LatLng, LatLngBoundsExpression, Map as LeafletMap } from 'leaflet'
import type { Sp500IncorporatedCompany } from '@shared/sp500'
import { US_STATES } from '@shared/usStates'
import { STATE_ANCHORS, US_STATE_GEOGRAPHY } from '@/assets/us-state-geography'
import { Button } from '@/components/ui/Button'
import 'leaflet/dist/leaflet.css'

type StateCode = keyof typeof US_STATES
export const stateCodes = (Object.keys(US_STATES) as StateCode[]).sort((a, b) => US_STATES[a].localeCompare(US_STATES[b]))
export const companyKey = (company: Sp500IncorporatedCompany) => company.cik ?? company.symbols[0]

const regions: Record<string, LatLngBoundsExpression> = {
  'Lower 48': [[24.4, -125], [49.6, -66.5]],
  Alaska: [[51, -179.8], [72, -129]],
  Hawaii: [[18.7, -160.5], [22.4, -154.6]],
}
const tiles = 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/{z}/{y}/{x}'
const maxZoom = 16
const goldenAngle = Math.PI * (3 - Math.sqrt(5))

export function UsCompanyMap({ companies, selection, onSelect }: {
  companies: ReadonlyMap<string, Sp500IncorporatedCompany[]>
  selection: { state: string; company: string }
  onSelect: (state: StateCode, company?: string) => void
}) {
  const container = useRef<HTMLDivElement>(null)
  const map = useRef<LeafletMap | null>(null)
  const viewport = useRef<{ center: LatLng; zoom: number } | null>(null)
  const previousSelection = useRef(selection)
  const [anchors, setAnchors] = useState<Array<[StateCode, HTMLDivElement]>>([])
  const [zoom, setZoom] = useState(4)

  useEffect(() => {
    const node = container.current
    if (!node) return
    const instance = leafletMap(node, {
      zoomControl: false, attributionControl: false, minZoom: 2, maxZoom, zoomSnap: 0.25,
      wheelPxPerZoomLevel: 100, zoomAnimation: !matchMedia('(prefers-reduced-motion: reduce)').matches,
    })
    map.current = instance
    const outline = instance.createPane('state-boundaries')
    outline.style.zIndex = '190'
    geoJSON(US_STATE_GEOGRAPHY, {
      pane: 'state-boundaries', interactive: false,
      style: { color: 'var(--color-border-strong)', fillColor: 'var(--color-surface-raised)', weight: 1, fillOpacity: 1 },
    }).addTo(instance)
    tileLayer(tiles, {
      className: 'sp-incorporation-tiles', maxZoom, referrerPolicy: 'no-referrer',
    }).addTo(instance)

    setAnchors(stateCodes.map(code => {
      const element = document.createElement('div')
      marker(STATE_ANCHORS[code], {
        keyboard: false, interactive: false, icon: divIcon({ className: 'sp-map-marker', iconSize: [0, 0], html: element }),
      }).addTo(instance)
      return [code, element]
    }))

    let fitted = false
    const resize = () => {
      if (node.clientWidth === 0 || node.clientHeight === 0) return
      instance.invalidateSize({ pan: false })
      if (!fitted) {
        fitted = true
        const saved = viewport.current
        if (saved) instance.setView(saved.center, saved.zoom, { animate: false })
        else instance.fitBounds(regions['Lower 48'], { padding: [24, 24], animate: false })
      }
    }
    const observer = new ResizeObserver(resize)
    observer.observe(node)
    instance.on('zoomend', () => setZoom(instance.getZoom()))
    resize()
    return () => {
      if (fitted) viewport.current = { center: instance.getCenter(), zoom: instance.getZoom() }
      observer.disconnect()
      instance.remove()
      map.current = null
    }
  }, [])

  useEffect(() => {
    if (previousSelection.current === selection) return
    previousSelection.current = selection
    const instance = map.current
    if (!instance || !Object.hasOwn(STATE_ANCHORS, selection.state)) return
    const center = STATE_ANCHORS[selection.state as StateCode]
    const zoom = instance.getZoom()
    if (zoom >= 7 && instance.getBounds().contains(center)) return
    instance.setView(center, Math.max(zoom, 7), { animate: false })
  }, [selection])

  return <div className="sp-incorporation-plot">
    <div ref={container} className="sp-incorporation-leaflet" role="region" aria-label="United States map"
      aria-describedby="incorporation-map-key" />
    <div className="sp-map-zoom" role="group" aria-label="Map zoom">
      <Button aria-label="Zoom in" disabled={zoom >= maxZoom} onClick={() => map.current?.zoomIn(1, { animate: false })}>+</Button>
      <Button aria-label="Zoom out" disabled={zoom <= 2} onClick={() => map.current?.zoomOut(1, { animate: false })}>−</Button>
      <output aria-label="Zoom level">z{Number(zoom.toFixed(2))}</output>
    </div>
    <div className="sp-map-regions" role="group" aria-label="Map views">
      {Object.entries(regions).map(([name, bounds]) => <Button key={name} onClick={() => map.current?.fitBounds(bounds, { padding: [24, 24], animate: false })}>{name}</Button>)}
    </div>
    {anchors.map(([code, host]) => {
      const rows = companies.get(code) ?? []
      if (!rows.length) return null
      const gap = zoom >= 6 ? 4.1 : 2.5
      const diameter = Math.max(30, 2 * gap * Math.sqrt(rows.length) + 8)
      return createPortal(<button type="button" className="sp-map-location" style={{ width: diameter, height: diameter }}
        aria-label={`${US_STATES[code]}, ${rows.length} ${rows.length === 1 ? 'company' : 'companies'}`}
        aria-pressed={selection.state === code} onClick={event => {
          const target = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>('[data-company]') : null
          onSelect(code, target?.dataset.company)
        }}>
        <span aria-hidden="true" className="sp-map-dot-cloud">
          {rows.map((company, index) => {
            const angle = index * goldenAngle
            const radius = gap * Math.sqrt(index)
            const key = companyKey(company)
            return <span key={key} data-company={key} data-highlighted={selection.company === key || undefined}
              title={`${company.name} · ${company.symbols.join(', ')}`}
              style={{ left: Math.cos(angle) * radius, top: Math.sin(angle) * radius }} />
          })}
        </span>
        <span className="sp-map-location-label" aria-hidden="true">{code} <b>{rows.length}</b></span>
      </button>, host, code)
    })}
  </div>
}
