import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createDesk,splitSeries,makePlan,builtins,restoreLibrary} from './desk.mjs'
import {defaults,simulate} from './engine.mjs'
import {example} from './rules.mjs'
import {assets,validateCandle} from './markets.mjs'

const data=JSON.parse(readFileSync('prices.json'))
const closeTo=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,a+' vs '+b)
const bar=(time,close)=>({time,open:close,low:close,high:close,close,volume:1})
const custom=(name,n)=>({id:'custom:'+name,name,rule:{name,fast:1,slow:3,buy:{all:[['close','>',0]]},sell:{any:[['held','>=',n]]}}})
const methods=[custom('One',1),custom('Three',3)]
test('all ten instruments have real ordered OHLC candles',()=>{
  assert.deepEqual(Object.keys(data),Object.keys(assets))
  for(const series of Object.values(data)){
    assert.ok(series.length>2000)
    series.forEach((b,i)=>validateCandle(b,series[i-1]))
    assert.ok(series.some(b=>b.high>Math.max(b.close,b.open) && b.low<Math.min(b.close,b.open)))
  }
})
test('legacy rule import and multiple rule persistence',()=>{
  assert.deepEqual(restoreLibrary(null,JSON.stringify(example)),[example])
  const list=methods.map(m=>m.rule)
  assert.deepEqual(restoreLibrary(JSON.stringify(list),null),list)
})
test('independent capital, mixed markets and no artificial fills on weekends',()=>{
  const plan=makePlan({...defaults,fee:0,slip:0,capital:1000},['BTC-USD','AAPL'],[builtins[0],...methods])
  const d=createDesk(plan)
  d.accounts.forEach(a=>assert.equal(a.value,1000))
  d.advance({'BTC-USD':bar(1,100),AAPL:bar(1,20)})
  d.advance({'BTC-USD':bar(2,80)})
  d.advance({'BTC-USD':bar(3,70)})
  assert.equal(d.accounts[0].value,900)
  assert.equal(d.accounts[0].lanes.AAPL.point.count,1)
  assert.equal(d.accounts[0].lanes.AAPL.point.quantity,25)
  assert.equal(d.accounts[1].lanes.AAPL.point.cash,500)
  assert.ok(d.accounts[1].lanes['BTC-USD'].point.quantity===0)
  assert.ok(d.accounts[2].lanes['BTC-USD'].point.quantity>0)
  const fills=d.advance({'BTC-USD':bar(4,75),AAPL:bar(4,25)})
  assert.equal(fills.filter(r=>r.pair==='AAPL').length,3)
  assert.equal(new Set(d.records.map(r=>r.sequence)).size,d.records.length)
  assert.equal(d.advance({AAPL:bar(4,99)}).length,0)
})
test('simultaneous strategies match independent simulations and aggregate drawdown on the common clock',()=>{
  const plan=makePlan({...defaults,capital:1234.56},['AAPL','ETH-USD','NVDA'],[...builtins,...methods])
  const {frames,warm}=splitSeries(data,plan.symbols,'2024')
  assert.equal(frames.length,366)
  const desk=createDesk(plan,warm)
  for(const f of frames) desk.advance(f.quotes)
  for(const a of desk.accounts){
    let value=0,fees=0
    for(const s of plan.symbols){
      const priceBars=frames.map(f=>f.quotes[s]).filter(Boolean)
      const p=simulate(priceBars,a.settings,warm[s]).points.at(-1)
      closeTo(p.value,a.lanes[s].point.value)
      value+=p.value
      fees+=p.fees
    }
    closeTo(a.value,value)
    closeTo(a.fees,fees)
    closeTo(a.settings.capital*3,plan.base.capital)
    let peak=plan.base.capital,dd=0
    for(const v of a.curve){peak=Math.max(peak,v);dd=Math.min(dd,v/peak-1)}
    closeTo(a.drawdown,dd)
  }
})
test('live candles aggregate prices without dropping fills or mixing accounts',()=>{
  const plan=makePlan(defaults,['AAPL','BTC-USD'],[builtins[0],...methods])
  const desk=createDesk(plan,{},true)
  for(const [i,v] of [100,120,80,110].entries()) desk.advance({AAPL:bar(600+i*60,v),'BTC-USD':bar(600+i*5,v)})
  for(const s of plan.symbols){
    assert.deepEqual(desk.charts[s],[{time:600,open:100,high:120,low:80,close:110,volume:0}])
    assert.equal(desk.accounts[0].lanes[s].markers.get(600).length,4)
  }
  assert.throws(()=>makePlan(defaults,['AAPL','AAPL'],methods))
  assert.throws(()=>makePlan(defaults,['BTC-USD'],[methods[0],methods[0]]))
})
