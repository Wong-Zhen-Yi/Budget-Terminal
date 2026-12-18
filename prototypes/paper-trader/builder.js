function updatePrompt() {
  $('prompt').value = promptText + ($('idea').value.trim() || 'Design a simple, testable trading method of your choice.')
  $('copied').textContent = ''
}
let editing = null
function openMaker(rule=null) {
  if (running) return
  pause()
  editing=rule
  $('makeTitle').textContent=rule?'Edit strategy':'Create a strategy'
  $('useRule').textContent=rule?'Save changes':'Save strategy'
  updatePrompt()
  $('json').value=JSON.stringify(rule ?? example,null,2)
  $('validation').textContent=''
  $('maker').showModal()
}
$('builder').onclick = () => openMaker()
$('idea').oninput = updatePrompt
$('closeMaker').onclick = () => $('maker').close()
$('example').onclick = () => {
  $('json').value = JSON.stringify(example,null,2)
  $('validation').textContent = 'Example loaded. Edit the tests or paste your own JSON.'
}
async function copyText(id, status) {
  try {
    await navigator.clipboard.writeText($(id).value)
    $(status).textContent = 'Copied'
  } catch {
    if (id === 'prompt') $('promptBox').open = true
    $(id).select()
    $(status).textContent = document.execCommand('copy') ? 'Copied' : 'Selected. Press Ctrl+C or ⌘C.'
  }
}
$('copy').onclick = () => copyText('prompt','copied')
$('copyRule').onclick = () => copyText('json','validation')
$('useRule').onclick = () => {
  let rule
  try {
    const source = $('json').value.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'')
    if (source.length > 8000) throw Error('Keep the rule under 8,000 characters.')
    rule = validateRules(JSON.parse(source))
    if (rule.name!==rule.name.trim() || choices().some(m=>m.rule!==editing && m.name.toLowerCase()===rule.name.toLowerCase())) {
      throw Error('Use a unique strategy name without surrounding spaces.')
    }
  } catch (error) {
    $('validation').textContent = error instanceof SyntaxError ? 'Invalid JSON. Paste only the JSON object.' : error.message
    return
  }
  const id='custom:'+rule.name
  if(editing){
    library[library.indexOf(editing)]=rule
    chosen=chosen.map(key=>key==='custom:'+editing.name?id:key)
  } else library.push(rule)
  if(!chosen.includes(id) && chosen.length<8) chosen.push(id)
  if(chosen.includes(id)) focus=id
  $('maker').close()
  remember()
  configure()
  if(!chosen.includes(id)) showChooser(true)
}


function showChooser(rules) {
  pause()
  $('chooseTitle').textContent=rules?'Strategy library':'Chart windows'
  $('chooseHelp').textContent=rules?'Select up to eight strategies to compare on the same budget.':'Open up to six markets. Every strategy divides its own budget evenly across them.'
  $('create').hidden=!rules
  $('choiceError').textContent=''
  $('choices').className=rules?'rules':''
  const list=rules?choices():Object.keys(assets).map(id=>({id,name:ticker(id)}))
  const active=rules?chosen:symbols
  const hints={cycle:'Alternate buys and sells on every fresh price',breakout:'New highs with risk-based sizing',classic:'Fast and slow averages'}
  $('choices').innerHTML=list.map(({id,name,rule},i)=>{
    const hint=rules?(rule?'Custom · '+rule.fast+' / '+rule.slow:hints[id]):assets[id]
    return '<div class="choice"><label><input type="checkbox" value="'+i+'" '+(active.includes(id)?'checked':'')+'><span>'+name+'<small>'+hint+'</small></span></label>'+
      (rule?'<div class="actions"><button data-edit="'+i+'">Edit</button><button data-delete="'+i+'">Delete</button></div>':'')+'</div>'
  }).join('')
  $('choices').onclick=e=>{
    const {edit,delete:remove}=e.target.dataset
    if(edit!=null){
      $('choose').close()
      openMaker(list[edit].rule)
    }
    if(remove!=null){
      const m=list[remove]
      if(!confirm('Delete the saved strategy “'+m.name+'”?')) return
      library=library.filter(r=>r!==m.rule)
      chosen=chosen.filter(id=>id!==m.id)
      if(!chosen.length) chosen=['cycle']
      remember()
      configure()
      showChooser(true)
    }
  }
  $('accept').onclick=()=>{
    const checked=[...$('choices').querySelectorAll(':checked')].map(el=>list[el.value].id)
    if(!checked.length || checked.length>(rules?8:6)){
      $('choiceError').textContent=rules?'Select one to eight strategies.':'Select one to six markets.'
      return
    }
    if(rules) chosen=checked
    else symbols=checked
    $('choose').close()
    configure()
    remember()
  }
  if(!$('choose').open) $('choose').showModal()
}
$('markets').onclick=()=>showChooser(false)
$('methods').onclick=()=>showChooser(true)
$('create').onclick=()=>{$('choose').close();openMaker()}
