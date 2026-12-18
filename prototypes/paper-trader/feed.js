const statuses={}
let contextBars={}
async function chartContext(symbol,token){
  try {
    const coin=cryptoAsset(symbol)
    const url=coin?'https://api.exchange.coinbase.com/products/'+symbol+'/candles?granularity=60':
      'http://127.0.0.1:48173/history/'+symbol
    const response=await fetch(url,{credentials:'omit',signal:AbortSignal.timeout(30000)})
    if(!response.ok) return
    const data=await response.json()
    if(generation!==token) return
    const bars=coin?data.map(([time,low,high,open,close,volume])=>({time,low,high,open,close,volume})).reverse():data
    bars.forEach((b,i)=>validateCandle(b,bars[i-1]))
    contextBars[symbol]=bars.filter(b=>b.time+desk.intervals[symbol]<=Date.now()/1000).slice(-180)
    drawAll()
  } catch { /* Context candles are optional and never generate orders. */ }
}
let generation=0
let timer
let stocksDue=0
const stockURL='http://127.0.0.1:48173/quote/'
function lock(runningNow){
  running=runningNow
  for(const id of ['capital','replay','live','methods','markets','builder','options']) $(id).disabled=running
  $('go').textContent=running?'Stop':'▶ Go'
  $('go').classList.toggle('stop',running)
}
function stopFeed(message='Stopped. Positions frozen. Go starts a new run.'){
  generation++
  clearTimeout(timer)
  lock(false)
  $('feed').textContent=message
  render()
}
async function fetchPrice(s){
  const coin=cryptoAsset(s)
  const url=coin?'https://api.exchange.coinbase.com/products/'+s+'/ticker':stockURL+s
  const response=await fetch(url,{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(10000)})
  if(!response.ok) throw Error('Unavailable')
  const data=await response.json()
  const now=Date.now()/1000
  const previous=desk.latest[s]
  if(coin){
    if(previous && now-previous.time>20) throw Error('Interrupted')
    if(previous && Date.parse(data.time)/1000===previous.time) return null
    return readQuote(data,now,previous)
  }
  if(data.symbol!==s || data.waiting) return null
  const {time,close}=data
  if(!Number.isFinite(time) || !Number.isFinite(close) || close<=0 || now-time>180 || time-now>5 || time<=previous?.time) return null
  return {time,open:close,close}
}
async function poll(token){
  if(token!==generation) return
  const start=Date.now()
  const due=symbols.filter(s=>cryptoAsset(s) || start>=stocksDue)
  if(start>=stocksDue) stocksDue=start+25000
  const batch=await Promise.allSettled(due.map(fetchPrice))
  if(token!==generation) return
  const quotes={}
  for(const [i,result] of batch.entries()){
    const s=due[i]
    if(result.status==='rejected'){
      if(cryptoAsset(s)) return stopFeed(s+' feed stale or missing. Session stopped.')
      statuses[s]='Stock feed unavailable'
    } else if(result.value){
      quotes[s]=result.value
      statuses[s]=''
    } else if(!cryptoAsset(s) && (!desk.latest[s] || Date.now()/1000-desk.latest[s].time>180)){
      statuses[s]='Waiting for a fresh trade'
    }
  }
  for(const row of desk.advance(quotes)) saveFill({...row,run:runId,order:{...row.order,id:row.sequence}})
  const missing=symbols.filter(s=>statuses[s]==='Stock feed unavailable')
  $('feed').textContent=missing.length ? missing.join(', ')+': stock feed unavailable. Open Launch Paper Trader.cmd and check your connection.' :
    'Running · '+desk.records.length+' fills · Crypto sampled every 5s · Stocks by trade minute, including extended hours'
  render()
  timer=setTimeout(()=>poll(token),Math.max(1000,(symbols.some(cryptoAsset)?5000:26000)-(Date.now()-start)))
}
function startFeed(){
  lock(true)
  stocksDue=0
  runId=new Date().toISOString()+'-'+crypto.randomUUID().slice(0,8)
  $('feed').textContent='Waiting for fresh prices…'
  poll(++generation)
  for(const s of symbols) chartContext(s,generation)
}
