const metrics = ['close', 'fast', 'slow', 'high', 'low', 'changePct', 'profitPct', 'held']
const operators = ['>', '>=', '<', '<=', '==']

export const example = {
  name: 'Trend with timed exit', fast: 4, slow: 12,
  buy: {all: [['fast', '>', 'slow'], ['close', '>', 'fast']]},
  sell: {any: [['fast', '<=', 'slow'], ['profitPct', '<=', -2], ['held', '>=', 20]]}
}

export const promptText = `Create a strategy for my local Paper Trader simulator. Return exactly one JSON object with no markdown, comments, scripts, or extra keys. No account access or real orders. Translate my idea into these supported rules. If the idea cannot be expressed, explain the limitation instead of inventing fields.

Use these five keys: name (1–40 characters, start with an English letter, then English letters, digits, spaces or hyphens), fast and slow (integers 1 through 60, fast < slow), buy and sell. Each side is an object with exactly one key, "all" or "any", containing 1 to 8 tests. A test is [metric, operator, otherMetricOrNumber]. Operators: >, >=, <, <=, ==. Numbers must be between -1000000000 and 1000000000.

Available metrics: close = last price, fast and slow = simple moving averages including this close, high = highest of the prior slow closes, low = lowest of the prior fast closes, changePct = percent change since previous close. Sell tests can also use profitPct = current percent return after estimated exit costs and held = observations held (1 on entry). Use 2 for two percent. Only reference metrics listed here.

Long only. Evaluate buy when flat and sell when invested, once required prices exist. Fill on the following observation. Entry size and trading costs are set in the app. A step is one day in replay or about five seconds in live paper. Never require future data. Example format:
${JSON.stringify(example)}

My trading idea: `

export function validateRules(rule) {
  const object = v => v && typeof v === 'object' && !Array.isArray(v)
  if (!object(rule) || Object.keys(rule).sort().join(',') !== 'buy,fast,name,sell,slow') {
    throw Error('Use exactly name, fast, slow, buy and sell.')
  }
  if (typeof rule.name !== 'string' || !/^[A-Za-z][A-Za-z0-9 -]{0,39}$/.test(rule.name)) {
    throw Error('Start the name with a letter. Use up to 40 letters, digits, spaces or hyphens.')
  }
  if (!Number.isInteger(rule.fast) || !Number.isInteger(rule.slow) ||
      rule.fast < 1 || rule.slow > 60 || rule.fast >= rule.slow) throw Error('Use whole windows with 1 ≤ fast < slow ≤ 60.')
  for (const side of ['buy','sell']) {
    const group = rule[side]
    const keys = object(group) ? Object.keys(group) : []
    const tests = group?.[keys[0]]
    if (keys.length !== 1 || !['all','any'].includes(keys[0]) || !Array.isArray(tests) || !tests.length || tests.length > 8) {
      throw Error(side + ' requires either all or any with 1 to 8 tests.')
    }
    const supported = key => metrics.includes(key) && (side === 'sell' || !['held','profitPct'].includes(key))
    for (const [index, test] of tests.entries()) {
      if (!Array.isArray(test) || test.length !== 3 || !supported(test[0]) || !operators.includes(test[1]) ||
          !(supported(test[2]) || (Number.isFinite(test[2]) && Math.abs(test[2]) <= 1e9))) {
        throw Error('Invalid ' + side + ' test ' + (index + 1) + '. Check the metrics, operator and number range.')
      }
    }
  }
  return rule
}

export function customDecision(rule, values) {
  const side = values.held ? 'sell' : 'buy'
  const group = rule[side]
  const tests = group.all ?? group.any
  const resolve = v => typeof v === 'number' ? v : values[v]
  const results = tests.map(([left, op, right]) => {
    const a = resolve(left), b = resolve(right)
    if (a == null || b == null) return null
    switch (op) {
      case '>': return a > b
      case '>=': return a >= b
      case '<': return a < b
      case '<=': return a <= b
      case '==': return a === b
    }
  })
  if (results.includes(null)) return {target:null, reason:'Waiting for prices'}
  const match = group.all ? results.every(Boolean) : results.some(Boolean)
  const count = results.filter(Boolean).length
  return {target:match === (side === 'buy'), reason:count + '/' + tests.length + ' ' + side + ' tests'}
}
