import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { defaults, readQuote, simulate } from './engine.mjs'

const settings = {capital:1000, allocation:100, fast:1, slow:2, fee:0, slip:0}
const bar = (time, open, close=open) => ({time,open,close})
const closeTo = (n, expected) => assert.ok(Math.abs(n - expected) < 1e-8, n + ' vs ' + expected)

test('signals wait for next open, including overnight gaps and a final unfilled signal', () => {
  const bars = [bar(1,10),bar(2,12),bar(3,20,11),bar(4,8,15)]
  const {points,orders} = simulate(bars,settings)
  assert.equal(points[1].quantity,0)
  assert.deepEqual(orders.map(o => [o.side,o.signal.time,o.time,o.price]), [['Buy',2,3,20],['Sell',3,4,8]])
  assert.equal(orders[1].profit,-600)
  assert.equal(points.at(-1).cash,400)
  assert.equal(points.at(-1).drawdown,-0.6)
  assert.equal(points.at(-1).hold,1500)
  assert.equal(points.at(-1).signal.target,true)
})
test('fees, allocation and adverse slippage apply to entries and exits', () => {
  const {points,orders} = simulate([bar(3,100,80),bar(4,110)],{...settings,fee:1,slip:2,allocation:50},[bar(1,50),bar(2,100)])
  const qty = 500 / 102 / 1.01
  closeTo(points[0].quantity,qty)
  closeTo(points[0].cash,500)
  closeTo(points[0].hold,qty*2*80)
  closeTo(orders[0].price,102)
  closeTo(orders[1].price,107.8)
  closeTo(orders[1].profit,qty*107.8*0.99-500)
  closeTo(points[1].fees,qty*(102+107.8)*0.01)
  closeTo(points[1].value,1000+orders[1].profit)
})
test('the bot stays flat at equality and never stacks positions', () => {
  const {orders,points} = simulate([10,10,11,12,13,13,13].map((v,i)=>bar(i,v)),settings)
  assert.deepEqual(orders.map(o=>o.time),[3,6])
  assert.equal(points.at(-1).quantity,0)
})
test('feed rejects repeats, older quotes, stale or future timestamps and invalid prices', () => {
  const now = Date.now()/1000
  const quote = (time,price='100') => ({time:new Date(time*1000).toISOString(),price})
  const last = readQuote(quote(now),now)
  assert.equal(last.close,100)
  for (const q of [quote(now),quote(now-1),quote(now+6),quote(now+1,'NaN'),quote(now+1,0),{}]) {
    assert.throws(()=>readQuote(q,now,last))
  }
  assert.throws(()=>readQuote(quote(now-20),now))
})
test('invalid periods, leverage and malformed bars fail explicitly', () => {
  for(const bad of [{fast:30},{allocation:101},{capital:0},{slip:-1},{fee:NaN}]) {
    assert.throws(()=>simulate([],{...defaults,...bad}))
  }
  assert.throws(()=>simulate([bar(1,9),bar(1,9)],defaults))
  assert.throws(()=>simulate([bar(1,0)],defaults))
})
test('daily sessions are ordered, causal and reconcile to realized and open P&L', () => {
  const history = JSON.parse(readFileSync('prices.json'))
  for(const [symbol,rows] of Object.entries(history)) {
    for(let i=1;i<rows.length;i++) {
      const gap = (rows[i].time-rows[i-1].time)/86400
      assert.ok(symbol.endsWith('-USD') ? gap===1 : gap>=1 && gap<=5)
    }
    const {points,orders} = simulate(rows,defaults)
    let realized = 0
    for (const p of points) {
      if (p.order) {
        assert.ok(p.order.signal.time < p.time)
        realized += p.order.profit || 0
      }
      assert.ok(p.cash >= 0 && p.quantity >= 0)
      closeTo(p.value,defaults.capital + realized + p.unrealized)
    }
    const prefix = simulate(rows.slice(0,500),defaults)
    assert.deepEqual(prefix.points,points.slice(0,500))
    assert.deepEqual(prefix.orders,orders.filter(o=>o.time<=rows[499].time))
  }
})

const channel = {...settings, strategy:'breakout', risk:5, fast:2, slow:3}
test('breakout excludes current close, waits through ties and fills on later observations', () => {
  const prices = [100,102,101,102,105,106,105,100,92]
  const {points,orders} = simulate(prices.map((v,i)=>bar(i,v)),channel)
  assert.equal(points[2].signal.target,null)
  assert.equal(points[3].signal.target,false)
  assert.equal(points[4].signal.long,102)
  assert.equal(points[4].signal.short,101)
  assert.equal(points[6].signal.target,true)
  assert.deepEqual(orders.map(o=>[o.side,o.signal.time,o.time,o.price]),[
    ['Buy',4,5,106],['Sell',7,8,92]
  ])
  assert.ok(orders[1].profit < -50, 'Gaps can exceed the risk target')
})
test('breakout size accounts for both sides of costs and honors the allocation ceiling', () => {
  const warm = [90,95,100,110].map((v,i)=>bar(i,v))
  const config = {...channel, fee:1, slip:2}
  const {points:[p]} = simulate([bar(4,120,135)],config,warm)
  closeTo(p.quantity * (120 * 1.02 * 1.01 - 95 * 0.98 * 0.99), 50)
  closeTo(p.cash + p.quantity * 120 * 1.02 * 1.01,1000)
  const limited = simulate([bar(4,120,75)],{...config,allocation:10},warm)
  closeTo(limited.points[0].cash,900)
  assert.equal(limited.orders.length,1)
  const changedClose = simulate([bar(4,120,80)],config,warm)
  closeTo(changedClose.orders[0].quantity,p.quantity)
})
test('breakout skips narrow moves and cancels entries that gap through the exit', () => {
  const narrow = [100,100,100,100.01,100.02].map((v,i)=>bar(i,v))
  const noTrade = simulate(narrow,{...channel,fee:0.1,slip:0.05})
  assert.equal(noTrade.points[3].signal.reason,'Costs')
  assert.equal(noTrade.orders.length,0)
  const warm = [90,95,100,110].map((v,i)=>bar(i,v))
  const {points,orders} = simulate([bar(4,95)],channel,warm)
  assert.equal(points[0].cancelled,true)
  assert.equal(orders.length,0)
  for (const risk of [0,-1,101,Infinity,NaN]) assert.throws(()=>simulate([],{...channel,risk}))
  assert.throws(()=>simulate([],{...channel,strategy:'unknown'}))
})
test('original defaults still reproduce the previous full 2024 BTC result', () => {
  const btc = JSON.parse(readFileSync('prices.json'))['BTC-USD']
  const start = btc.findIndex(b=>b.time===Date.UTC(2024,0)/1000)
  const replay = simulate(btc.slice(start,start+366),{...defaults,strategy:'classic'},btc.slice(start-61,start))
  closeTo(replay.points.at(-1).value,15201.132155945552)
})

import { createTrader } from './engine.mjs'
import { validateRules, example } from './rules.mjs'

test('every quote compounds losses, starts on Go and reconciles all balances', () => {
  const prices = Array.from({length:401},(_,i)=>bar(i,1000-i))
  const config = {...defaults, strategy:'cycle', capital:250.25}
  const {orders,points} = simulate(prices,config,[bar(-1,9999)])
  assert.equal(orders.length,401)
  assert.equal(orders[0].signal.time,null)
  let remaining = config.capital
  for (const [i,o] of orders.entries()) {
    const p = points[i]
    assert.equal(o.id,i+1)
    assert.equal(o.side,i%2 ? 'Sell' : 'Buy')
    if (i%2) {
      assert.ok(o.profit < 0)
      remaining += o.profit
      closeTo(o.cash,remaining)
    } else {
      closeTo(o.quantity * o.price + o.fee,remaining)
      closeTo(o.cash,0)
    }
    closeTo(o.position * o.mark + o.cash,o.account)
    closeTo(p.realized + config.capital + p.unrealized,p.value)
    assert.ok(o.account>0 && o.cash>=0)
  }
})
test('live processing is equivalent to replay with no six-hour cutoff', () => {
  const config = {...defaults,strategy:'cycle',allocation:10}
  const bars = Array.from({length:4322},(_,i)=>bar(i,100))
  const advance = createTrader(config)
  const replay = simulate(bars,config)
  for (const [i,b] of bars.entries()) assert.deepEqual(advance(b),replay.points[i])
  assert.equal(replay.orders.at(-1).id,4322)
})
test('custom tests respect indicators, entry fills, time held and net exit costs', () => {
  const rule = {name:'Test',fast:1,slow:2,buy:{all:[['close','>','high'],['changePct','>',1]]},
    sell:{any:[['profitPct','<',0],['held','>=',3]]}}
  const config = {...defaults,strategy:'custom',rule,fast:1,slow:2}
  const {points,orders} = simulate([100,101,103,104,110].map((p,i)=>bar(i,p)),config)
  assert.equal(points[1].signal.target,null)
  assert.deepEqual(orders.map(o=>[o.signal.time,o.time]),[[2,3],[3,4]])
  const timed = simulate([100,101,103,104,104,104,104].map((p,i)=>bar(i,p)),{...config,fee:0,slip:0})
  assert.deepEqual(timed.orders.map(o=>o.time),[3,6])
})
test('custom JSON allows only supported keys, metrics, limits and comparisons', () => {
  assert.equal(validateRules(example),example)
  for(const bad of [{script:'alert(1)'},{name:'=BAD'}, {fast:60}, {buy:{any:[]}},
      {buy:{all:[['held','>',0]]}}, {sell:{any:[['profitPct','>',Infinity]]}},
      {sell:{any:[['close','eval','high']]}},{buy:{all:[['future','>',1]]}}]) {
    assert.throws(()=>validateRules({...example,...bad}))
  }
})
