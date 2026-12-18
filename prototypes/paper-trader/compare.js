$('compare').onclick=()=>{
  pause()
  $('annual').hidden=false
  $('compare').hidden=true
  const periods=Array.from($('period').options).slice(2)
  const cell=(value,dd)=>{
    const net=value/base.capital-1
    return '<td class="'+tone(net)+'">'+pct(net)+'<small>'+pct(dd)+'</small></td>'
  }
  const headers=plan.methods.map(m=>'<th>'+m.name+'</th>').join('')
  $('results').innerHTML='<thead><tr><th>Period</th>'+headers+'<th>Buy &amp; hold</th></tr></thead><tbody>'+periods.map(({value,text})=>{
    const data=splitSeries(historyData,symbols,value)
    const run=createDesk(plan,data.warm)
    let peak=base.capital,dd=0
    for(const frame of data.frames) {
      run.advance(frame.quotes)
      const hold=run.accounts[0].hold
      peak=Math.max(peak,hold)
      dd=Math.min(dd,hold/peak-1)
    }
    return '<tr><td><button data-year="'+value+'">'+text+'</button></td>'+
      run.accounts.map(a=>cell(a.value,a.drawdown)).join('')+cell(run.accounts[0].hold,dd)+'</tr>'
  }).join('')+'</tbody>'
  $('results').scrollIntoView({block:'start'})
}
$('results').onclick=e=>{
  const year=e.target.dataset.year
  if(!year) return
  $('comparison').close()
  $('period').value=year
  configure()
}

$('equity').onclick=()=>{pause();showPerformance()}
function showPerformance(){
  $('annual').hidden=true
  $('compare').hidden=live
  $('results').replaceChildren()
  $('chartCaption').textContent='Portfolio value in USD · '+usd(base.capital)+' per strategy · '+symbols.map(ticker).join(', ')+(live?' · Last 2,000 updates at most':' · Through '+$('stamp').textContent)
  const colors=['bright','gold','up','text','down','muted','blue','strong']
  const ordered=byRank()
  const curves=ordered.map(a=>a.curve).concat([desk.benchmark])
  const upper=Math.max(...curves.map(c=>Math.max(...c)))
  const lower=Math.min(...curves.map(c=>Math.min(...c)))
  const pad=Math.max(1,(upper-lower)*.07)
  const y=n=>14+178*(upper+pad-n)/(upper-lower+2*pad)
  let svg='<svg viewBox="0 0 920 220" role="img" aria-label="Strategy account values over time">'
  for(let i=0;i<=4;i++){
    const v=lower-pad+(upper-lower+2*pad)*i/4
    svg+='<path d="M10 '+y(v)+'H810" stroke="var(--line)"/><text x="819" y="'+(y(v)+4)+'">'+usd(v)+'</text>'
  }
  const last=desk.timeline.length-1
  for(let i=0;i<5 && last>=4;i++){
    const t=desk.timeline[Math.max(1,Math.round(last*i/4))]
    svg+='<text x="'+(10+200*i)+'" y="213" text-anchor="'+(i===0?'start':i===4?'end':'middle')+'">'+(live?clockTime(t):dayLabel(t))+'</text>'
  }
  curves.forEach((curve,i)=>{
    const isHold=i===ordered.length
    const coords=curve.map((n,j)=>(10+800*j/Math.max(last,1)).toFixed(2)+','+y(n).toFixed(2)).join(' ')
    svg+='<polyline points="'+coords+'" stroke="var(--'+(isHold?'muted':colors[i])+')" stroke-width="2" '+(isHold?'stroke-dasharray="5 5"':'')+'/>'
  })
  $('returns').innerHTML=svg+'</svg>'
  const stats=ordered.concat([{method:{name:'Buy & hold'},value:desk.benchmark.at(-1),drawdown:desk.benchmarkStats.drawdown}])
  $('score').innerHTML='<thead><tr><th>Strategy</th><th>Value</th><th>Net P&amp;L</th><th>Return</th><th>Max drawdown</th><th>Fees</th><th>Fills</th></tr></thead><tbody>'+stats.map((a,i)=>{
    const gain=a.value-base.capital
    return '<tr><td><i style="border-color:var(--'+(i===ordered.length?'muted':colors[i])+')"></i>'+a.method.name+'</td><td>'+usd(a.value)+'</td><td class="'+tone(gain)+'">'+usd(gain)+'</td><td class="'+tone(gain)+'">'+pct(gain/base.capital)+'</td><td>'+pct(a.drawdown)+'</td><td>'+(a.fees==null?'—':usd(a.fees))+'</td><td>'+(a.fills??'—')+'</td></tr>'
  }).join('')+'</tbody>'
  if(!$('comparison').open) {
    $('comparison').showModal()
    $('comparison').scrollTop=0
  }
}
