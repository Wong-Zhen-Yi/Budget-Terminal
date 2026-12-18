import {createTrader,defaults} from './engine.mjs'
import {assets,cryptoAsset,day} from './markets.mjs'
import {validateRules} from './rules.mjs'

export const builtins = [
  {id:'cycle',name:'Every quote'},
  {id:'breakout',name:'Breakout'},
  {id:'classic',name:'Crossover'}
]

export function restoreLibrary(raw,legacy) {
  const entries = raw ? JSON.parse(raw) : legacy ? [JSON.parse(legacy)] : []
  if (!Array.isArray(entries)) throw Error('Invalid saved library')
  return entries.map(validateRules)
}

export function makePlan(base,symbols,methods) {
  if(!symbols.length || new Set(symbols).size !== symbols.length || symbols.some(s=>!Object.hasOwn(assets,s))) throw Error('Select distinct markets.')
  if(!methods.length || new Set(methods.map(m=>m.id)).size!==methods.length) throw Error('Select distinct strategies.')
  if(!Number.isFinite(base.capital) || base.capital<1) throw Error('Invalid budget.')
  return {base:{...base}, symbols:[...symbols], methods:methods.map(m=>({...m}))}
}

export function splitSeries(history, symbols, period) {
  const last = history['BTC-USD'].at(-1).time
  const rolling = ['90','365'].includes(period)
  const year = Number(period.replace('since',''))
  const start = rolling ? last-(Number(period)-1)*day : Date.UTC(year,0)/1000
  const end = rolling || period.startsWith('since') ? last : Date.UTC(year+1,0)/1000-day
  const frames = new Map()
  const warm = {}
  for(const symbol of symbols) {
    const series = history[symbol]
    const first = series.findIndex(b=>b.time>=start)
    if(first<0 || series[first].time>end) throw Error('No candles for '+symbol)
    warm[symbol] = series.slice(Math.max(0,first-61),first)
    for(const b of series.slice(first)){
      if(b.time>end) break
      if(!frames.has(b.time)) frames.set(b.time,{time:b.time,quotes:{}})
      frames.get(b.time).quotes[symbol]=b
    }
  }
  return {warm,frames:[...frames.values()].sort((a,b)=>a.time-b.time)}
}

function addCandle(rows,b,interval) {
  if(!interval) {
    rows.push(b)
    return
  }
  const time = Math.floor(b.time/interval)*interval
  const last = rows.at(-1)
  if(last?.time===time){
    last.high = Math.max(last.high,b.close)
    last.low = Math.min(last.low,b.close)
    last.close = b.close
  } else {
    rows.push({time,open:b.close,high:b.close,low:b.close,close:b.close,volume:0})
    if(rows.length>360) rows.shift()
  }
}

export function createDesk(plan,warm={},live=false) {
  const {base, symbols, methods} = plan
  const share = base.capital / symbols.length
  const charts = Object.fromEntries(symbols.map(s=>[s,[]]))
  const intervals = Object.fromEntries(symbols.map(s=>[s,live ? (cryptoAsset(s) ? 60 : 300) : 0]))
  const latest = {}
  const records = []
  const benchmark=[base.capital]
  const benchmarkStats={peak:base.capital,drawdown:0}
  const timeline=[null]
  const accounts = methods.map(method=>{
    const rule = method.rule
    const settings = {...defaults,...base,capital:share,strategy:rule?'custom':method.id,
      ...(rule ? {rule,fast:rule.fast,slow:rule.slow} : {})}
    const lanes = {}
    for(const s of symbols) {
      lanes[s]={advance:createTrader(settings,warm[s]),point:null,markers:new Map()}
    }
    return {method,settings,lanes,peak:base.capital,value:base.capital,cash:base.capital,drawdown:0,
      hold:base.capital,curve:[base.capital],fees:0,realized:0,fills:0,wins:0,closed:0}
  })
  function advance(quotes) {
    const fresh = []
    for(const s of symbols) {
      const b = quotes[s]
      if(!b || b.time<=latest[s]?.time) continue
      if(![b.time,b.open,b.close].every(Number.isFinite) || b.open<=0 || b.close<=0) throw Error('Invalid '+s+' quote')
      fresh.push(s)
    }
    if(!fresh.length) return []
    for(const s of fresh) {
      latest[s]=quotes[s]
      addCandle(charts[s],quotes[s],intervals[s])
    }
    const batch=[]
    for(const a of accounts) {
      const fills=[]
      for(const s of fresh) {
        const lane=a.lanes[s]
        const p=lane.advance(quotes[s])
        lane.point=p
        if(!p.order) continue
        const time = charts[s].at(-1).time
        if(!lane.markers.has(time)) lane.markers.set(time,[])
        lane.markers.get(time).push(p.order)
        a.fills++
        if(p.order.side==='Sell') a.closed++
        if(p.order.profit>0) a.wins++
        fills.push({pair:s,mode:live?'paper':'replay',settings:a.settings,method:a.method.name,
          portfolioBudget:base.capital,order:p.order})
      }
      const sum = (field,fallback=0) => symbols.reduce((total,s)=>total+(a.lanes[s].point?.[field] ?? fallback),0)
      a.value=sum('value',share)
      a.cash=sum('cash',share)
      a.hold=sum('hold',share)
      a.realized=sum('realized')
      a.fees=sum('fees')
      a.peak=Math.max(a.peak,a.value)
      a.drawdown=Math.min(a.drawdown,a.value/a.peak-1)
      a.curve.push(a.value)
      if(live && a.curve.length>2000) a.curve.shift()
      for(const row of fills){
        row.portfolioValue=a.value
        row.sequence=records.length+1
        records.push(row)
        batch.push(row)
      }
    }
    timeline.push(Math.max(...fresh.map(s=>quotes[s].time)))
    benchmark.push(accounts[0].hold)
    benchmarkStats.peak=Math.max(benchmarkStats.peak,accounts[0].hold)
    benchmarkStats.drawdown=Math.min(benchmarkStats.drawdown,accounts[0].hold/benchmarkStats.peak-1)
    if(live && timeline.length>2000){
      timeline.shift()
      benchmark.shift()
    }
    return batch
  }
  return {accounts,charts,latest,intervals,records,advance,timeline,benchmark,benchmarkStats}
}
