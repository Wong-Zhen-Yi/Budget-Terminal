const css=getComputedStyle(document.documentElement)
const ink=key=>css.getPropertyValue('--'+key).trim()
const palette={up:ink('up'),down:ink('down'),muted:ink('muted'),line:ink('line'),strong:ink('strong'),bg:ink('bg'),text:ink('text'),gold:ink('gold'),raised:ink('raised')}
const plots=new Map()
const zoom={}
const observer=new ResizeObserver(()=>drawAll())
const expandIcon='<svg viewBox="0 0 24 24"><path d="M4 10V4h6m4 0h6v6m0 4v6h-6m-4 0H4v-6"/></svg>'
const restoreIcon='<svg viewBox="0 0 24 24"><path d="M4 9h5V4m6 0v5h5m0 6h-5v5m-6 0v-5H4"/></svg>'

function makeWindows(){
  observer.disconnect()
  plots.clear()
  const root=$('windows')
  const list=expanded?[expanded]:symbols
  root.replaceChildren()
  root.style.setProperty('--cols',list.length===1?1:list.length>4?3:2)
  root.className=list.length===1?'single':list.length===3?'three':''
  for(const s of list){
    const panel=document.createElement('section')
    panel.className='window panel'
    panel.innerHTML='<div class="chartHead"><strong title="'+assets[s]+'">'+ticker(s)+'</strong><span class="quote"></span><span class="change"></span><span class="interval">'+(live?(cryptoAsset(s)?'1m':'5m'):'1D')+'</span><button aria-label="'+(expanded?'Restore charts':'Expand '+ticker(s))+'">'+(expanded?restoreIcon:expandIcon)+'</button></div><div class="ohlc"></div><div class="plot"><canvas role="img" aria-label="'+assets[s]+' candlestick chart"></canvas></div><div class="foot"></div>'
    const find=q=>panel.querySelector(q)
    const canvas=find('canvas')
    const view={s,canvas,hover:null,quote:find('.quote'),change:find('.change'),ohlc:find('.ohlc'),foot:find('.foot')}
    plots.set(s,view)
    const expand=()=>{expanded=expanded?null:s;makeWindows();drawAll()}
    find('button').onclick=expand
    canvas.ondblclick=expand
    canvas.onpointermove=e=>{view.hover={x:e.offsetX,y:e.offsetY};paint(view)}
    canvas.onpointerleave=()=>{view.hover=null;paint(view)}
    canvas.addEventListener('wheel',e=>{
      if(e.ctrlKey || window.innerWidth<980) return
      e.preventDefault()
      zoom[s]=Math.min(180,Math.max(12,(zoom[s]??view.limit)+Math.sign(e.deltaY)*8))
      paint(view)
    },{passive:false})
    root.append(panel)
    observer.observe(canvas)
  }
}
document.addEventListener('keydown',e=>{
  if(e.key==='Escape' && expanded && !document.querySelector('dialog[open]')){
    expanded=null
    makeWindows()
    drawAll()
  }
})
function drawAll(){
  for(const view of plots.values()) paint(view)
}
function paint(v) {
  const {canvas,s,hover}=v
  const w=canvas.clientWidth,h=canvas.clientHeight
  if(!w || !h) return
  const scale=devicePixelRatio||1
  if(canvas.width!==Math.round(w*scale)||canvas.height!==Math.round(h*scale)){
    canvas.width=Math.round(w*scale)
    canvas.height=Math.round(h*scale)
  }
  const ctx=canvas.getContext('2d')
  ctx.setTransform(scale,0,0,scale,0,0)
  ctx.clearRect(0,0,w,h)
  ctx.font='11px "Segoe UI", sans-serif'
  ctx.textBaseline='middle'
  const candles=desk.charts[s]
  const history=(contextBars[s]??[]).filter(b=>b.time<(candles[0]?.time??Infinity))
  const series=candles.length>=180 ? candles : history.concat(candles)
  const lane=selected().lanes[s]
  const p=lane.point
  const last=series.at(-1)
  const price=n=>n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})
  const label=(text,x,y,c,align='left')=>{ctx.fillStyle=c;ctx.textAlign=align;ctx.fillText(text,x,y)}
  const line=(x,y,x2,y2,c)=>{
    ctx.beginPath()
    ctx.strokeStyle=c
    ctx.moveTo(Math.round(x)+.5,Math.round(y)+.5)
    ctx.lineTo(Math.round(x2)+.5,Math.round(y2)+.5)
    ctx.stroke()
  }
  if(!last){
    v.foot.textContent=assets[s]+' · '+usd(base.capital/symbols.length)+' available'
    v.ohlc.textContent=cryptoAsset(s)?'Coinbase · USD':'Nasdaq · USD'
    label(statuses[s] || (running?'Waiting for a fresh trade':'Press Go to start live paper trading'),w/2,h/2,palette.muted,'center')
    return
  }
  const change=last.close/(series.at(-2)?.close??last.open)-1
  v.quote.textContent=usd(last.close)
  v.change.textContent=pct(change)
  v.change.className='change '+tone(change)
  if(!p){
    v.foot.textContent=statuses[s]||'Waiting for a fresh price'
    v.change.textContent='History'
    v.change.className='change muted'
  } else {
  const signal=p.signal
  const action=signal.target==null?'Observing':signal.target?(p.quantity?'Hold':'Buy next'):(p.quantity?'Sell next':'Flat')
  const bottomText=live && !running?'Stopped':statuses[s]||action
  const positionLabel=p.quantity?p.quantity.toLocaleString('en-US',{maximumFractionDigits:5})+' '+ticker(s):'Cash '+usd(p.cash)
  const pnl=p.value-base.capital/symbols.length
  v.foot.innerHTML='<b class="'+(bottomText==='Buy next'?'pos':bottomText==='Sell next'?'neg':'')+'">'+bottomText+'</b><span>'+positionLabel+'</span><span class="'+tone(pnl)+'">P&amp;L '+usd(pnl)+'</span>'
  v.foot.title=selected().method.name+' · '+(signal.reason??'Collecting samples')+' · '+positionLabel
  }
  const left=5,right=w-(w<350?61:70),top=10,bottom=h-23
  const useVolume=!live && h>140
  const baseline=bottom-(useVolume?Math.round(h*.15):0)
  v.limit=Math.max(20,Math.floor((right-left)/7.5))
  const bars=series.slice(-(zoom[s]??v.limit))
  const step=(right-left)/Math.max(10,bars.length)
  const width=Math.max(1,Math.floor(step*.7))
  const x=i=>left+(i+.5)*step
  const lowest=Math.min(...bars.map(b=>b.low)),highest=Math.max(...bars.map(b=>b.high))
  const pad=Math.max((highest-lowest)*.095,highest*.0001)
  const low=lowest-pad,high=highest+pad
  const y=value=>top+(high-value)/(high-low)*(baseline-top)
  const volume=Math.max(1,...bars.map(b=>b.volume??0))
  const steps=Math.max(2,Math.floor((baseline-top)/42))
  const axis=n=>n.toLocaleString('en-US',{minimumFractionDigits:high-low>250?0:2,maximumFractionDigits:high-low>250?0:2})
  for(let i=0;i<=steps;i++){
    const value=low+(high-low)*i/steps
    const py=y(value)
    line(left,py,right,py,palette.line)
    if(Math.abs(py-y(last.close))>15)label(axis(value),w-4,py,palette.muted,'right')
  }
  const ticks=Math.max(1,Math.floor((right-left)/85))
  const stamp=b=>live?clockTime(b.time).slice(0,5):dayLabel(b.time).slice(0,6)
  for(let i=0;i<ticks;i++){
    const index=Math.floor((i+.5)*bars.length/ticks)
    if(index>=bars.length || i>=bars.length) continue
    line(x(index),top,x(index),bottom,palette.line)
    label(stamp(bars[index]),Math.max(24,x(index)),h-10,palette.muted,'center')
  }
  const first=bars.findIndex(b=>b.time===candles[0]?.time)
  if(first>0){
    const boundary=x(first)-step/2
    ctx.setLineDash([3,3])
    line(boundary,top,boundary,bottom,palette.gold)
    ctx.setLineDash([])
    label('Start',boundary-4,12,palette.gold,'right')
  }
  const markStep=Math.max(1,Math.ceil(12/step))
  const lastMarkers={Buy:-Infinity,Sell:-Infinity}
  bars.forEach((bar,i)=>{
    const color=bar.close>=bar.open?palette.up:palette.down
    const px=Math.round(x(i)), py=y(bar.open), dy=y(bar.close)
    ctx.fillStyle=color
    line(px,y(bar.high),px,y(bar.low),color)
    ctx.fillRect(px-Math.floor(width/2),Math.min(py,dy),width,Math.max(1.4,Math.abs(py-dy)))
    if(useVolume){
      const height=(bottom-baseline-3)*bar.volume/volume
      ctx.fillStyle=color+'75'
      ctx.fillRect(px-Math.floor(width/2),bottom-height,width,height)
    }
    const orders=lane.markers.get(bar.time)
    if(!orders) return
    for(const side of new Set(orders.map(o=>o.side))){
      if(i-lastMarkers[side]<markStep && i!==bars.length-1) continue
      lastMarkers[side]=i
      const dir=side==='Buy'?1:-1, pos=dir===1?y(bar.low)+3:y(bar.high)-3
      ctx.beginPath()
      ctx.moveTo(px,pos)
      ctx.lineTo(px-5,pos+dir*7)
      ctx.lineTo(px+5,pos+dir*7)
      ctx.closePath()
      ctx.fillStyle=dir===1?palette.up:palette.down
      ctx.strokeStyle=palette.bg
      ctx.fill()
      ctx.stroke()
    }
  })
  const lastColor=last.close>=last.open?palette.up:palette.down
  const ly=y(last.close)
  ctx.setLineDash([3,4])
  line(left,ly,right,ly,lastColor+'99')
  ctx.setLineDash([])
  ctx.fillStyle=lastColor
  ctx.fillRect(right+2,ly-9,w-right-2,18)
  label(axis(last.close),w-4,ly,palette.bg,'right')
  const idx=hover?Math.min(bars.length-1,Math.max(0,Math.floor((hover.x-left)/step))):bars.length-1
  const b=bars[idx]
  v.ohlc.innerHTML=['open','high','low','close'].map(k=>'<span>'+k[0].toUpperCase()+' <b>'+price(b[k])+'</b></span>').join('')
  if(hover){
    ctx.setLineDash([3,3])
    line(x(idx),0,x(idx),bottom,palette.muted)
    line(left,hover.y,right,hover.y,palette.muted)
    ctx.setLineDash([])
    const events=lane.markers.get(b.time)??[]
    const event=events.at(-1)
    let msg=live?shortDate(b.time)+' '+clockTime(b.time).slice(0,5)+' UTC':dayLabel(b.time)
    if(event) msg+='  '+event.side+' '+usd(event.price)+(events.length>1?' · '+events.length+' fills':'')
    else if(!live) msg+='  Vol '+Math.round(b.volume).toLocaleString('en-US')
    const tw=ctx.measureText(msg).width+16
    const tx=Math.max(0,Math.min(right-tw,x(idx)-tw/2))
    ctx.fillStyle=palette.raised
    ctx.fillRect(tx,2,tw,22)
    label(msg,tx+8,13,palette.text)
  }
}
configure()
