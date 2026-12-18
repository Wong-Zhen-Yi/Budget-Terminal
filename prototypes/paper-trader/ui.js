const $ = id => document.getElementById(id)
const iso = t => new Date(t*1000).toISOString()
const shortDate = t => iso(t).slice(5,10)
const clockTime = t => iso(t).slice(11,19)
const dayLabel = t => new Date(t*1000).toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric',timeZone:'UTC'})
const dollars = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'})
const usd = n => dollars.format(Math.abs(n)<0.005?0:n)
const pct = n => (n>0?'+':'')+(100*n).toFixed(2)+'%'
const tone = n => n>0?'pos':n<0?'neg':''
const escapeText = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
const warn = text => {
  $('warning').hidden = !text
  $('warning').textContent = text
}
let library=[]
let symbols=['BTC-USD','AAPL','ETH-USD','NVDA']
let chosen=['cycle','breakout','classic']
let base={...defaults}
let plan,desk,sample,position=0,focus='breakout',expanded=null
let live=false,playing=null,running=false,runId=''
const choices = () => [...builtins,...library.map(rule=>({id:'custom:'+rule.name,name:rule.name,rule}))]
const selected = () => desk.accounts.find(a=>a.method.id===focus)
const byRank = () => [...desk.accounts].sort((a,b)=>b.value-a.value)
const strategyLabel = s => s.rule?.name ?? builtins.find(m=>m.id===s.strategy)?.name ?? s.strategy
try {
  library=restoreLibrary(localStorage.getItem('desk-rules'),localStorage.getItem('paper-rule'))
  const pref=JSON.parse(localStorage.getItem('desk-selection'))
  for(const r of library) if(builtins.some(b=>b.name.toLowerCase()===r.name.toLowerCase())) r.name='My '+r.name
  if(pref?.symbols?.length && pref.symbols.length<=6 && pref.symbols.every(s=>Object.hasOwn(assets,s))) symbols=[...new Set(pref.symbols)]
  const available=choices().map(m=>m.id)
  if(pref?.chosen?.some(id=>available.includes(id))) chosen=[...new Set(pref.chosen.filter(id=>available.includes(id)))].slice(0,8)
  if(Number.isFinite(pref?.capital) && pref.capital>=1 && pref.capital<=1e8) $('capital').value=pref.capital
} catch {warn('Browser storage unavailable. Export custom rules before closing.')}
function remember(){
  try {
    localStorage.setItem('desk-rules',JSON.stringify(library))
    localStorage.setItem('desk-selection',JSON.stringify({symbols,chosen,capital:base.capital}))
  } catch {warn('Changes are in this tab only. Copy your rules before leaving.')}
}
const lastDay = historyData['BTC-USD'].at(-1).time
for(let year=Number(iso(lastDay+day).slice(0,4))-1;year>=2018;year--) $('period').add(new Option(year,year))
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>b.closest('dialog').close())
function pause(){
  clearInterval(playing)
  playing=null
  $('play').textContent='▶'
  $('play').setAttribute('aria-label','Play')
  if(!live) $('go').textContent='▶ Go'
}
function configure(start=false) {
  if(running || !$('capital').reportValidity()) return false
  pause()
  base.capital=Number($('capital').value)
  plan=makePlan(base,symbols,choices().filter(m=>chosen.includes(m.id)))
  if(!plan.methods.some(m=>m.id===focus)) focus=plan.methods[0].id
  $('marketCount').textContent=symbols.length
  $('methodCount').textContent=plan.methods.length
  $('basis').textContent=usd(base.capital)+' each · '+usd(base.capital/symbols.length)+' per asset'
  $('transport').hidden=$('period').hidden=live
  $('forward').hidden=!live
  $('feed').textContent='Press Go to start. Use Launch Paper Trader.cmd for stock quotes.'
  $('live').setAttribute('aria-pressed',String(live))
  $('replay').setAttribute('aria-pressed',String(!live))
  $('go').textContent='▶ Go'
  expanded=null
  for(const key of Object.keys(statuses)) delete statuses[key]
  sample=live ? null : splitSeries(historyData,symbols,$('period').value)
  desk=createDesk(plan,sample?.warm,live)
  contextBars=sample?.warm??{}
  position=0
  makeWindows()
  if(!live){
    $('cursor').max=sample.frames.length
    seek(start?1:sample.frames.length)
  } else render()
  return true
}
function seek(n) {
  if(n<position){
    desk=createDesk(plan,sample.warm)
    position=0
  }
  while(position<n) desk.advance(sample.frames[position++].quotes)
  $('stamp').textContent=dayLabel(sample.frames[position-1].time)
  $('cursor').value=position
  $('finish').disabled=$('step').disabled=position===sample.frames.length
  if(position===sample.frames.length) pause()
  render()
}
function play(){
  if(position===sample.frames.length) seek(1)
  $('play').textContent='Ⅱ'
  $('play').setAttribute('aria-label','Pause')
  $('go').textContent='Pause'
  playing=setInterval(()=>seek(position+1),1000/Number($('speed').value))
}
$('go').onclick=()=>{
  if(running) return stopFeed()
  if(playing) return pause()
  if(!configure(true)) return
  remember()
  if(live) startFeed()
  else play()
}
$('capital').onchange=()=>{if(!running && $('capital').checkValidity()){configure();remember()}}
$('play').onclick=()=>playing?pause():play()
$('finish').onclick=()=>{pause();seek(sample.frames.length)}
$('step').onclick=()=>{pause();seek(position+1)}
$('cursor').oninput=()=>{pause();seek(Number($('cursor').value))}
$('speed').onchange=()=>{if(playing){pause();play()}}
$('period').onchange=()=>configure()
for(const id of ['live','replay']) $(id).onclick=()=>{
  if(running || live===(id==='live') || !$('capital').reportValidity()) return
  live=!live
  if(live && chosen.includes('cycle') && !focus.startsWith('custom:')) focus='cycle'
  configure()
}
$('help').onclick=()=>{pause();$('guide').showModal()}
function sparkline(curve) {
  const lo=Math.min(...curve), range=Math.max(...curve)-lo
  const pts=[]
  for(let i=0;i<68;i++){
    const v=curve[Math.round((curve.length-1)*i/67)]
    pts.push(i+','+(range?26-(v-lo)*23/range:14).toFixed(1))
  }
  return '<svg viewBox="0 0 68 28" aria-hidden="true" class="'+tone(curve.at(-1)-base.capital)+'"><polyline points="'+pts.join(' ')+'"/></svg>'
}
function render(){
  const a=selected()
  $('ranks').innerHTML=byRank().map((account,i)=>{
    const net=account.value/base.capital-1
    return '<button class="rank" data-index="'+desk.accounts.indexOf(account)+'" aria-pressed="'+(account===a)+'"><span class="muted">'+(i+1)+'</span><strong title="'+account.method.name+'">'+account.method.name+'<small>'+usd(account.value)+'</small></strong>'+sparkline(account.curve)+'<b class="'+tone(net)+'">'+pct(net)+'</b></button>'
  }).join('')
  const hold=a.hold/base.capital-1
  $('benchmark').innerHTML='<span>Buy &amp; hold</span><span>'+usd(a.hold)+'</span><b class="'+tone(hold)+'">'+pct(hold)+'</b>'
  $('current').textContent=a.method.name
  $('result').className=tone(a.value-base.capital)
  $('result').textContent=usd(a.value-base.capital)
  $('stats').innerHTML=[['Available cash',usd(a.cash)],['Max drawdown',pct(a.drawdown)],['Realized P&L',usd(a.realized)],['Open P&L',usd(a.value-base.capital-a.realized)],['Fees paid',usd(a.fees)],['Winning trades',a.wins+' / '+a.closed]].map(([k,v])=>'<div><dt>'+k+'</dt><dd>'+v+'</dd></div>').join('')
  $('count').textContent=a.fills
  const lines=[]
  for(let i=desk.records.length-1;i>=0 && lines.length<20;i--){
    const row=desk.records[i]
    if(row.method!==a.method.name) continue
    const o=row.order
    lines.push('<div class="fillLine"><span class="muted">'+(live?clockTime(o.time):shortDate(o.time))+'</span><b class="badge '+o.side.toLowerCase()+'">'+o.side+'</b><span>'+ticker(row.pair)+'</span><span>'+usd(o.price)+'</span></div>')
  }
  $('recent').innerHTML=lines.join('')||'<p class="muted">No fills yet for this strategy.</p>'
  drawAll()
  if($('ledger').open) renderLog()
  if(live && $('comparison').open) showPerformance()
}
$('ranks').onclick=e=>{
  const b=e.target.closest('button')
  if(b){focus=desk.accounts[Number(b.dataset.index)].method.id;render()}
}
function showConfig(){
  for(const id of ['allocation','fee','slip','risk','fast','slow']) $(id).value=base[id]
  $('fast').setCustomValidity('')
}
$('options').onclick=()=>{pause();showConfig();$('config').showModal()}
$('reset').onclick=()=>{
  for(const id of ['allocation','fee','slip','risk','fast','slow']) $(id).value=defaults[id]
  $('fast').setCustomValidity('')
}
$('settings').oninput=()=>$('fast').setCustomValidity(Number($('fast').value)>=Number($('slow').value)?'Fast must be shorter than slow.':'')
$('settings').onsubmit=e=>{
  e.preventDefault()
  for(const id of ['allocation','fee','slip','risk','fast','slow']) base[id]=Number($(id).value)
  $('config').close()
  configure()
}
