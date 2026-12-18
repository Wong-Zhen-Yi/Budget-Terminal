import { readFileSync, writeFileSync } from 'node:fs'
import { promptText } from './rules.mjs'
const read = file => readFileSync(file,'utf8').replace(/^\uFEFF/,'')
const html = read('template.html')
  .replace('<!-- dialogs -->', () => read('dialogs.html'))
  .replace('/* styles */', () => read('style.css'))
  .replace('/* data */', () => JSON.stringify(JSON.parse(read('prices.json'))))
  .replace('/* engine */', () => ['markets','rules','engine','desk'].map(m=>read(m+'.mjs')).join('\n').replace(/^import .*$/gm,'').replace(/^export /gm,''))
  .replace('/* ui */', () => ['ui','reports','builder','feed','compare','chart'].map(m=>read(m+'.js')).join('\n'))
writeFileSync('Paper Trader.html',html)
writeFileSync('LLM prompt.txt',promptText+'[Describe your trading idea here]')
