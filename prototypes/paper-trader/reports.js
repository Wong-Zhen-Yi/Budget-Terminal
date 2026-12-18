// Store one row per live fill. No network calls or account identifiers.
let database
function openLedger() {
  if (!database) database = new Promise((resolve,reject) => {
    const request = indexedDB.open('paper-trader-reports',1)
    request.onupgradeneeded = () => request.result.createObjectStore('fills',{keyPath:['run','order.id']})
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  return database
}
async function saveFill(row) {
  try {
    const db = await openLedger()
    const tx = db.transaction('fills','readwrite')
    tx.onabort = () => { $('storageWarning').hidden = false }
    tx.objectStore('fills').put(row)
  } catch {
    $('storageWarning').hidden = false
  }
}
async function readLedger() {
  const db = await openLedger()
  return new Promise((resolve,reject) => {
    const request = db.transaction('fills').objectStore('fills').getAll()
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function downloadReport(records, filename) {
  const columns = ['pair','mode','run','fill_number','time_utc','side','quantity','fill_usd','notional_usd','fee_usd',
    'realized_usd','realized_total_usd','fees_total_usd','cash_after_usd','position_after','mark_usd','account_at_mark_usd',
    'signal_utc','trigger','exit_low','entry_high','fast_mean','slow_mean',...Object.keys(defaults),'custom_json','strategy_name','strategy_budget_usd','portfolio_at_mark_usd']
  const rows = [columns]
  for (const {pair,mode,run,settings,order:o,method,portfolioBudget,portfolioValue} of records) {
    const s = o.signal
    const breakout = settings.strategy === 'breakout'
    rows.push([pair,mode,run,o.id,iso(o.time),o.side,o.quantity,o.price,o.quantity*o.price,o.fee,o.profit,o.realized,o.fees,
      o.cash,o.position,o.mark,o.account,s.time == null ? '' : iso(s.time),s.reason,
      ...(breakout ? [s.short,s.long,null,null] : [null,null,s.short,s.long]),
      ...Object.keys(defaults).map(k=>settings[k]),settings.rule ? JSON.stringify(settings.rule) : '',method??strategyLabel(settings),portfolioBudget??settings.capital,portfolioValue??o.account])
  }
  const field = v => {
    const str = String(v ?? '')
    return /[",\r\n]/.test(str) ? '"' + str.replaceAll('"','""') + '"' : str
  }
  const csv = rows.map(row => row.map(field).join(',')).join('\r\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}))
  a.download = filename.replace(/:/g,'-') + '.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
$('download').onclick = () => {
  const run=live?runId:'replay-'+$('period').value
  const records=filteredLog().map(row=>({...row,run}))
  downloadReport(records,'paper-'+run)
}
$('archive').onclick = async () => {
  const sessions = $('sessions')
  sessions.textContent = 'Reading local reports…'
  $('allTrades').disabled = true
  $('historyDialog').showModal()
  try {
    const records = await readLedger()
    if (!records.length) {
      sessions.textContent = 'No live paper trades have been saved yet.'
      return
    }
    const grouped = new Map()
    for (const row of records) {
      if (!grouped.has(row.run)) grouped.set(row.run,[])
      grouped.get(row.run).push(row)
    }
    sessions.replaceChildren()
    $('allTrades').disabled = false
    $('allTrades').onclick = () => downloadReport(records,'all-live-paper-trades')
    for (const [run,rows] of [...grouped].reverse()) {
      const {settings, portfolioBudget} = rows.at(-1)
      const line = document.createElement('div')
      const info = document.createElement('span')
      const traded=new Set(rows.map(r=>r.pair))
      const algos=new Set(rows.map(r=>r.method??strategyLabel(r.settings)))
      info.textContent=run.slice(0,19).replace('T',' ')+' UTC · '+rows.length+' fills\n'+traded.size+' assets traded · '+algos.size+' strategies traded · '+usd(portfolioBudget??settings.capital)+' each'
      const button = document.createElement('button')
      button.textContent = 'CSV'
      button.onclick = () => downloadReport(rows,'paper-' + run)
      line.append(info,button)
      sessions.append(line)
    }
  } catch {
    sessions.textContent = 'Browser storage unavailable. Use Export CSV for the current run.'
  }
}
$('closeHistory').onclick = () => {
  $('historyDialog').close()
  $('sessions').replaceChildren()
  $('allTrades').onclick = null
}

let offset=0
function filteredLog(){
  return desk.records.filter(row=>(!$('filterMethod').value || $('filterMethod').value===row.method) &&
    (!$('filterSymbol').value || $('filterSymbol').value===row.pair))
}
function renderLog(){
  const rows=filteredLog()
  const end=rows.length-offset*50
  $('download').disabled=!rows.length
  $('newer').disabled=offset===0
  $('older').disabled=end<=50
  $('pageNum').textContent=rows.length+' fills · Page '+(offset+1)+' of '+Math.max(1,Math.ceil(rows.length/50))
  $('rows').innerHTML=rows.slice(Math.max(0,end-50),end).reverse().map(({method,pair,order:o})=>
    '<tr><td>'+iso(o.time).slice(0,19).replace('T',' ')+'</td><td>'+method+'</td><td>'+ticker(pair)+'</td><td class="'+o.side.toLowerCase()+'">'+o.side+'</td><td>'+usd(o.price)+'</td><td>'+o.quantity.toFixed(7)+'</td><td>'+usd(o.fee)+'</td><td class="'+tone(o.profit)+'">'+(o.profit==null?'—':usd(o.profit))+'</td><td>'+escapeText(o.signal.reason)+'</td></tr>').join('')||'<tr><td colspan="9">No matching fills yet.</td></tr>'
}
$('newer').onclick=()=>{offset--;renderLog()}
$('older').onclick=()=>{offset++;renderLog()}
$('filterMethod').onchange=$('filterSymbol').onchange=()=>{offset=0;renderLog()}
$('log').onclick=()=>{
  pause()
  offset=0
  $('filterMethod').replaceChildren(new Option('All strategies',''),...plan.methods.map(m=>new Option(m.name,m.name)))
  $('filterSymbol').replaceChildren(new Option('All assets',''),...symbols.map(s=>new Option(ticker(s),s)))
  renderLog()
  $('ledger').showModal()
}
