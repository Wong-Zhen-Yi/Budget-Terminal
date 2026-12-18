import { readFileSync } from 'node:fs'
import { defaults, simulate } from './engine.mjs'

const data = JSON.parse(readFileSync('prices.json'))
const pct = n => (100 * n).toFixed(2) + '%'
const result = []
for (const [pair, series] of Object.entries(data)) {
  for (const [start, end] of [[2022,2025],[2018,2022],[2025,2027],[2022,2027],[2018,2027]]) {
    const from = Date.UTC(start,0) / 1000
    const to = Date.UTC(end,0) / 1000
    const bars = series.filter(b => b.time >= from && b.time < to)
    if (!bars.length) continue
    const warm = series.filter(b => b.time < from).slice(-61)
    const period = start + '–' + new Date(bars.at(-1).time * 1000).toISOString().slice(0,10)
    const variants = {classic:{strategy:'classic'}, uncappedRisk:{risk:100}, breakout:{}}
    for (const [model, overrides] of Object.entries(variants)) {
      const settings = {...defaults, ...overrides}
      const {points, orders} = simulate(bars, settings, warm)
      const last = points.at(-1)
      const stress = simulate(bars, {...settings,fee:2*settings.fee,slip:2*settings.slip}, warm).points.at(-1)
      result.push({pair,period,model,
        net:pct(last.value/settings.capital-1), drawdown:pct(last.drawdown),
        hold:pct(last.hold/settings.capital-1), fills:orders.length,
        invested:pct(points.filter(p=>p.quantity>0).length/points.length),
        doubleCosts:pct(stress.value/settings.capital-1)})
    }
  }
}
console.table(result)
