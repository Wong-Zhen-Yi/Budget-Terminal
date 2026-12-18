import {createServer} from 'node:http'
import {assets,cryptoAsset,validateCandle} from './markets.mjs'

const port = 48173
const host = '127.0.0.1'
const cache = new Map()
let activity = Date.now()
const clock = new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',hour12:true})

function easternMinute(stamp) {
  // Nasdaq labels trades to the minute in Eastern time. Only accept recent matching minutes.
  const clean = s=>s.toLowerCase().replace(/[^a-z0-9]/g,'').replace('at','')
  const label = clean(stamp.replace(/\s+ET$/i,''))
  const now = Math.floor(Date.now()/60000)*60000
  for(let ago=0;ago<=2;ago++){
    const ms = now-ago*60000
    if(clean(clock.format(ms))===label) return ms/1000
  }
  return null
}
async function quote(symbol) {
  const response = await fetch('https://api.nasdaq.com/api/quote/'+symbol+'/info?assetclass=stocks',{
    headers:{'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',Accept:'application/json'},
    signal:AbortSignal.timeout(9000)
  })
  if(!response.ok) throw Error('Stock provider unavailable')
  const {data}=await response.json()
  if(data?.symbol!==symbol) throw Error('Wrong symbol')
  const q=data.primaryData
  const time = easternMinute(q?.lastTradeTimestamp ?? '')
  const close = Number(q?.lastSalePrice?.replace(/[$,]/g,''))
  if(!time || !Number.isFinite(close) || close<=0 || q.isRealTime!==true) return {symbol,waiting:true}
  return {symbol,time,close}
}
let historyQueue=Promise.resolve()
async function recent(symbol) {
  const response=await fetch('https://query1.finance.yahoo.com/v8/finance/chart/'+symbol+'?range=5d&interval=5m&includePrePost=true',{
    headers:{'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'},
    signal:AbortSignal.timeout(10000)
  })
  if(!response.ok) throw Error('Chart provider unavailable')
  const result=(await response.json()).chart.result[0]
  if(result.meta.symbol!==symbol) throw Error('Wrong symbol')
  const q=result.indicators.quote[0]
  const bars=[]
  result.timestamp.forEach((time,i)=>{
    if(time%300 || time+300>Date.now()/1000 || q.close[i]==null || !q.open[i]) return
    const b={time,open:q.open[i],close:q.close[i],high:q.high[i],low:q.low[i],volume:q.volume[i]??0}
    bars.push(validateCandle(b,bars.at(-1)))
  })
  return bars.slice(-180)
}
function queueHistory(symbol) {
  const result=historyQueue.then(()=>recent(symbol))
  historyQueue=result.catch(()=>{}).then(()=>new Promise(resolve=>setTimeout(resolve,1100)))
  return result
}
const server=createServer(async (req,res)=>{
  res.setHeader('Content-Type','application/json')
  res.setHeader('Cache-Control','no-store')
  if(req.headers.host!==host+':'+port || (req.headers.origin && req.headers.origin!=='null')) {
    res.writeHead(403).end('{}')
    return
  }
  res.setHeader('Access-Control-Allow-Origin','null')
  res.setHeader('Access-Control-Allow-Private-Network','true')
  if(req.method==='OPTIONS') return res.writeHead(204).end()
  const route = req.url.match(/^\/(quote|history)\/([A-Z]+)$/)
  const symbol = route?.[2]
  if(req.method!=='GET' || !Object.hasOwn(assets,symbol) || cryptoAsset(symbol)) return res.writeHead(404).end('{}')
  activity=Date.now()
  const key=req.url
  const chart=route[1]==='history'
  if(!cache.has(key) || activity-cache.get(key).at>(chart?120000:20000)) cache.set(key,{at:activity,data:chart?queueHistory(symbol):quote(symbol)})
  try {res.end(JSON.stringify(await cache.get(key).data))}
  catch {res.writeHead(503).end('{}')}
})
server.on('error',e=>{if(e.code!=='EADDRINUSE') throw e})
server.listen(port,host)
setInterval(()=>{if(Date.now()-activity>7200000)server.close()},60000).unref()
