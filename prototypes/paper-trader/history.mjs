import {writeFile} from 'node:fs/promises'
import {setTimeout as wait} from 'node:timers/promises'
import {assets,cryptoAsset,day,validateCandle} from './markets.mjs'
const end = Math.floor(Date.now()/1000/day)*day
const start = Date.UTC(2017,9,1)/1000
const iso = t => new Date(t*1000).toISOString()
const history = {}
// Sequential rate gate shared by all historical downloads, including Yahoo.
let next = 0
async function request(url) {
  await wait(Math.max(0,next-Date.now()))
  next = Date.now()+1100
  const r = await fetch(url,{headers:{'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'},signal:AbortSignal.timeout(20000)})
  if (!r.ok) throw Error('History request failed ' + r.status)
  return r.json()
}
for (const symbol of Object.keys(assets)) {
  const rows = []
  if (cryptoAsset(symbol)) {
    for(let from=start;from<end;from+=270*day) {
      const to = Math.min(end,from+270*day)
      const url = new URL('https://api.exchange.coinbase.com/products/'+symbol+'/candles')
      url.search = new URLSearchParams({start:iso(from),end:iso(to),granularity:day})
      const candles = await request(url)
      for(const [time,low,high,open,close,volume] of candles.sort((a,b)=>a[0]-b[0])) {
        if(time<from || time>=to) continue
        if(time!==start+rows.length*day) throw Error('Gap '+iso(time))
        rows.push(validateCandle({time,open,high,low,close,volume},rows.at(-1)))
      }
      if(rows.at(-1)?.time!==to-day) throw Error('Missing candle near '+iso(to))
    }
  } else {
    const response = await request('https://query1.finance.yahoo.com/v8/finance/chart/'+symbol+'?range=10y&interval=1d')
    const result = response.chart.result[0]
    if (result.meta.symbol!==symbol || result.meta.currency!=='USD') throw Error('Market mismatch')
    const q = result.indicators.quote[0]
    const price = n=>Number.isFinite(n) ? Number(n.toFixed(5)) : null
    for (const [i,stamp] of result.timestamp.entries()) {
      const time = Math.floor(stamp/day)*day
      if(time<start || time>=end) continue
      const open=price(q.open[i]), high=price(q.high[i]), low=price(q.low[i]), close=price(q.close[i]), volume=q.volume[i]
      if(open===null && close===null) continue
      rows.push(validateCandle({time,open,high,low,close,volume},rows.at(-1)))
    }
    if (rows.length<2000 || end-rows.at(-1).time>6*day) throw Error('Incomplete stock history '+symbol)
  }
  history[symbol] = rows
  console.log(symbol, rows.length, iso(rows.at(-1).time))
}
await writeFile('prices.json',JSON.stringify(history))
