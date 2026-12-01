import type { US_STATES } from '../../../electron/shared/usStates'
import { STATE_ANCHORS, US_STATE_GEOGRAPHY } from '../../assets/us-state-geography'

/**
 * Pure geometry for the incorporation map. Coordinates are Web Mercator pixels at zoom 0
 * (a 256px world, the same space Leaflet uses), so a spacing multiplied by 2^zoom is screen pixels.
 */
export type StateCode = keyof typeof US_STATES
export type LatLngPair = [number, number]
type Point = [number, number]
type Box = [minX: number, minY: number, maxX: number, maxY: number]
interface Polygon { box: Box; rings: Point[][] }
interface Shape { polygons: Polygon[]; box: Box; area: number }

export interface StatePlacement {
  /** One position per company, nearest the state's representative point first. */
  points: LatLngPair[]
  /** Distance between neighbouring dots in zoom-0 pixels. */
  spacing: number
  /** First zoom at which neighbouring dots are at least MIN_DOT_SPACING screen pixels apart. */
  revealZoom: number
  anchor: LatLngPair
  center: LatLngPair
  /** Southernmost dot, where the state label sits once dots are shown. */
  south: LatLngPair
  /** Width of the state's outline in zoom-0 pixels. */
  width: number
}

const WORLD = 256
/** Screen pixels between dot centres before a state switches from a count bubble to dots. */
export const MIN_DOT_SPACING = 6
/** Small groups stay compact: no looser than the spacing that just reads at the national view. */
const MAX_SPACING = MIN_DOT_SPACING / 2 ** 4
const HEX_ROW = Math.sqrt(3) / 2

export function project(lat: number, lng: number): Point {
  const sin = Math.sin(lat * Math.PI / 180)
  return [(lng + 180) / 360 * WORLD, (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * WORLD]
}

export function unproject([x, y]: Point): LatLngPair {
  const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * y / WORLD))) * 180 / Math.PI
  return [lat, x / WORLD * 360 - 180]
}

const ringArea = (ring: Point[]) => {
  let sum = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) sum += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1])
  return Math.abs(sum / 2)
}

const boxOf = (points: Point[]): Box => {
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity]
  for (const [x, y] of points) {
    if (x < box[0]) box[0] = x
    if (y < box[1]) box[1] = y
    if (x > box[2]) box[2] = x
    if (y > box[3]) box[3] = y
  }
  return box
}

let shapes: Map<string, Shape> | undefined
let allPolygons: Polygon[] = []

function stateShapes(): Map<string, Shape> {
  if (shapes) return shapes
  shapes = new Map()
  for (const feature of US_STATE_GEOGRAPHY.features) {
    const polygons = feature.geometry.coordinates.map(polygon => {
      const rings = polygon.map(ring => ring.map(([lng, lat]) => project(lat, lng)))
      return { box: boxOf(rings[0]), rings }
    })
    const area = polygons.reduce((total, { rings }) => total + ringArea(rings[0]) - rings.slice(1).reduce((holes, ring) => holes + ringArea(ring), 0), 0)
    const box = boxOf(polygons.flatMap(({ box }): Point[] => [[box[0], box[1]], [box[2], box[3]]]))
    shapes.set(String(feature.properties?.state), { polygons, box, area })
    allPolygons = allPolygons.concat(polygons)
  }
  return shapes
}

function contains(shape: Shape, x: number, y: number): boolean {
  for (const { box, rings } of shape.polygons) {
    if (x < box[0] || x > box[2] || y < box[1] || y > box[3]) continue
    let inside = false
    for (const ring of rings) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i]
        const [xj, yj] = ring[j]
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside
      }
    }
    if (inside) return true
  }
  return false
}

/** Hex-grid points inside the state, aligned to the anchor and limited to a radius around it. */
function gridPoints(shape: Shape, anchor: Point, spacing: number, radius: number): Point[] {
  const row = spacing * HEX_ROW
  const [minX, minY, maxX, maxY] = shape.box
  const top = Math.max(minY, anchor[1] - radius)
  const bottom = Math.min(maxY, anchor[1] + radius)
  const points: Point[] = []
  for (let j = Math.ceil((top - anchor[1]) / row); anchor[1] + j * row <= bottom; j++) {
    const y = anchor[1] + j * row
    const offset = j % 2 ? spacing / 2 : 0
    const left = Math.max(minX, anchor[0] - radius)
    const right = Math.min(maxX, anchor[0] + radius)
    for (let i = Math.ceil((left - anchor[0] - offset) / spacing); anchor[0] + offset + i * spacing <= right; i++) {
      const x = anchor[0] + offset + i * spacing
      if ((x - anchor[0]) ** 2 + (y - anchor[1]) ** 2 <= radius * radius && contains(shape, x, y)) points.push([x, y])
    }
  }
  return points
}

const placements = new Map<string, StatePlacement>()

/**
 * Spread `count` dots on an even grid inside the state's own outline, packed around its
 * representative point. Crowded states (Delaware) shrink the grid until every company fits
 * inside the state, and reveal their dots only once zoomed in far enough to separate them.
 */
export function placeCompanies(state: StateCode, count: number): StatePlacement {
  const key = `${state}:${count}`
  const cached = placements.get(key)
  if (cached) return cached
  const shape = stateShapes().get(state)
  const anchorLatLng: LatLngPair = [STATE_ANCHORS[state][0], STATE_ANCHORS[state][1]]
  const anchor = project(...anchorLatLng)
  let spacing = MAX_SPACING
  let chosen: Point[] = [anchor]
  if (shape && count > 1) {
    spacing = Math.min(MAX_SPACING, Math.sqrt(shape.area / (count * HEX_ROW)))
    const reach = Math.hypot(shape.box[2] - shape.box[0], shape.box[3] - shape.box[1]) + spacing
    let radius = spacing * (Math.sqrt(count) * 1.2 + 2)
    let candidates = gridPoints(shape, anchor, spacing, radius)
    for (let attempt = 0; candidates.length < count && attempt < 60; attempt++) {
      if (radius < reach) radius *= 1.6
      else {
        spacing *= 0.9
        radius = spacing * (Math.sqrt(count) * 1.2 + 2)
      }
      candidates = gridPoints(shape, anchor, spacing, radius)
    }
    const distance = ([x, y]: Point) => (x - anchor[0]) ** 2 + (y - anchor[1]) ** 2
    chosen = candidates.sort((a, b) => distance(a) - distance(b)).slice(0, count)
    // Should the outline be degenerate, fall back to stacking at the anchor rather than dropping companies.
    while (chosen.length < count) chosen.push(anchor)
  } else if (count > 1) chosen = Array.from({ length: count }, () => anchor)

  const center: Point = [chosen.reduce((sum, [x]) => sum + x, 0) / chosen.length, chosen.reduce((sum, [, y]) => sum + y, 0) / chosen.length]
  const south = chosen.reduce((low, point) => point[1] > low[1] ? point : low, chosen[0])
  const placement: StatePlacement = {
    points: chosen.map(unproject),
    spacing,
    revealZoom: Math.log2(MIN_DOT_SPACING / spacing),
    anchor: anchorLatLng,
    center: unproject(center),
    south: unproject(south),
    width: shape ? shape.box[2] - shape.box[0] : 0,
  }
  placements.set(key, placement)
  return placement
}

/** Whether a map tile overlaps any U.S. state polygon, so ocean, Canada and Mexico are never requested. */
export function tileTouchesStates(x: number, y: number, z: number): boolean {
  stateShapes()
  const size = WORLD / 2 ** z
  const left = x * size
  const top = y * size
  const right = left + size
  const bottom = top + size
  return allPolygons.some(({ box }) => box[0] < right && box[2] > left && box[1] < bottom && box[3] > top)
}

/** Outer rings of every state, for masking the basemap outside U.S. borders. */
export function stateOutlines(): LatLngPair[][] {
  return US_STATE_GEOGRAPHY.features.flatMap(feature => feature.geometry.coordinates.map(polygon => polygon[0].map(([lng, lat]): LatLngPair => [lat, lng])))
}
