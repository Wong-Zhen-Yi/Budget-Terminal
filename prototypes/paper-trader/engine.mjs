import { customDecision, validateRules } from './rules.mjs'

export const defaults = { strategy: 'breakout', risk: 5, capital: 10000, allocation: 100, fast: 10, slow: 30, fee: 0.1, slip: 0.05 }

export function createTrader(settings, warmup = []) {
  const { capital, allocation, fast, slow, fee, slip, strategy = 'classic', risk } = settings
  const breakout = strategy === 'breakout'
  const cycle = strategy === 'cycle'
  if (!['classic','breakout','cycle','custom'].includes(strategy)) throw Error('Unknown strategy')
  const rule = strategy === 'custom' ? validateRules(settings.rule) : null
  if (rule && (fast !== rule.fast || slow !== rule.slow)) throw Error('Use the custom strategy windows')
  if (breakout && (!Number.isFinite(risk) || risk <= 0 || risk > 100)) throw Error('Invalid risk budget')
  if (![capital, allocation, fast, slow, fee, slip].every(Number.isFinite) ||
      capital <= 0 || allocation <= 0 || allocation > 100 || fast < 1 || slow <= fast ||
      !Number.isInteger(fast) || !Number.isInteger(slow) || slow > 60 ||
      fee < 0 || slip < 0 || fee > 5 || slip > 5) throw Error('Invalid strategy settings')

  const cost = fee / 100
  const friction = slip / 100
  const entryFactor = (1 + friction) * (1 + cost)
  const exitFactor = (1 - friction) * (1 - cost)
  let cash = capital
  let quantity = 0
  let basis = 0
  let peak = capital
  let drawdown = 0
  let fees = 0
  let benchmark = 0
  let lastTime = -Infinity
  const closes = []
  let held = 0
  let count = 0
  let fills = 0
  let wins = 0
  let realized = 0

  function observe({time, open, close}) {
    if (![open, close, time].every(Number.isFinite) || time <= lastTime || open <= 0 || close <= 0) {
      throw Error('Invalid or out-of-order quote')
    }
    lastTime = time
    if (cycle) return {short:null, long:null, time, target:!quantity, reason:quantity ? 'Cycle exit' : 'Cycle entry'}
    const high = rule && closes.length === slow ? Math.max(...closes) : null
    const low = rule && closes.length >= fast ? Math.min(...closes.slice(-fast)) : null
    const previous = closes.at(-1)
    // Breakout levels exclude the current close. Classic averages include it.
    if (breakout) {
      const short = closes.length < fast ? null : Math.min(...closes.slice(-fast))
      const long = closes.length < slow ? null : Math.max(...closes)
      closes.push(close)
      if (closes.length > slow) closes.shift()
      const level = {short, long, time}
      if (long === null) return {...level, target:null}
      if (quantity > 0) return {...level, target:close >= short, reason:'Low break'}
      if (close <= long) return {...level, target:false, reason:'Below high'}
      // Ignore breakouts when even the recent range is smaller than trading costs.
      if (close * exitFactor <= short * entryFactor) return {...level, target:false, reason:'Costs'}
      return {...level, target:true, reason:'New high'}
    }
    closes.push(close)
    if (closes.length > slow) closes.shift()
    const mean = n => closes.length < n ? null : closes.slice(-n).reduce((sum, c) => sum + c, 0) / n
    const short = mean(fast)
    const long = mean(slow)
    if (rule) {
      const values = {close, fast:short, slow:long, high, low, held,
        changePct:previous ? (close / previous - 1) * 100 : null,
        profitPct:basis ? (quantity * close * exitFactor / basis - 1) * 100 : null}
      return {short, long, time, ...customDecision(rule, values)}
    }
    return {short, long, time, target: long === null ? null : short > long, reason: short > long ? 'Fast > slow' : 'Fast ≤ slow'}
  }

  // The first cycle buy is instructed by Go, before seeing the first price.
  let signal = cycle ? {time:null, target:true, reason:'Go', short:null, long:null} : null
  if (!cycle) for (const bar of warmup) signal = observe(bar)
  return function advance(bar) {
    const {open, close, time} = bar
    const buyPrice = open * (1 + friction)
    if (!count) benchmark = capital / (buyPrice * (1 + cost))
    // Only a signal from an earlier observation can be filled here.
    let order = null
    const cancelled = breakout && signal?.target === true && !quantity && open <= signal.short
    if (!cancelled && signal?.target != null && signal.target !== (quantity > 0)) {
      const buy = signal.target
      const price = buy ? buyPrice : open * (1 - friction)
      if (buy) {
        let fraction = allocation / 100
        if (breakout) {
          // Size from the observed fill and the prior exit level. Gaps can exceed this estimate.
          const lossFraction = 1 - (signal.short * exitFactor) / (open * entryFactor)
          fraction = Math.min(fraction, (risk / 100) / lossFraction)
        }
        basis = cash * fraction
        quantity = basis / (price * (1 + cost))
        cash -= basis
      }
      const charge = quantity * price * cost
      const proceeds = quantity * price - charge
      fees += charge
      order = {time, side: buy ? 'Buy' : 'Sell', quantity, price, fee: charge,
        profit: buy ? null : proceeds - basis, signal}
      order.id = ++fills
      if (order.profit > 0) wins++
      realized += order.profit ?? 0
      if (!buy) {
        cash += proceeds
        quantity = 0
        basis = 0
      }
    }
    held = quantity ? held + 1 : 0
    signal = observe(bar)
    const value = cash + quantity * close
    peak = Math.max(peak, value)
    drawdown = Math.min(drawdown, value / peak - 1)
    if (order) Object.assign(order, {cash, position:quantity, account:value, mark:close, fees, realized})
    return {time, close, signal, order, cancelled, cash, quantity, value, hold: benchmark * close,
      count:++count, wins, fills, realized, drawdown, fees, unrealized: quantity * close - basis}
  }
}

export function simulate(bars, settings, warmup = []) {
  const advance = createTrader(settings, warmup)
  const points = bars.map(advance)
  return {points, orders:points.flatMap(p => p.order ? [p.order] : [])}
}

export function readQuote(data, now, previous) {
  const time = Date.parse(data.time) / 1000
  const price = Number(data.price)
  if (!Number.isFinite(time) || !Number.isFinite(price) || price <= 0 ||
      now - time > 15 || time - now > 5 || time <= (previous?.time ?? -Infinity)) {
    throw Error('Stale or invalid quote')
  }
  return {time, open: price, close: price}
}
