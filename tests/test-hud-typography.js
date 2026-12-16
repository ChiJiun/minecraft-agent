// HUD_TYPOGRAPHY_V1: readable goal-card type scale on desktop/mobile.
const fs=require('fs'),path=require('path'),assert=require('assert')
const root=fs.existsSync(path.join(__dirname,'../src/frontend/js'))?'../src/frontend':'../src'
const css=fs.readFileSync(path.join(__dirname,root+'/styles/70-chip-fix.css.html'),'utf8')
const hud=fs.readFileSync(path.join(__dirname,root+'/js/30-hud.js.html'),'utf8')
const build=fs.readFileSync(path.join(__dirname,root==='../src'?'../build.py':root+'/build.py'),'utf8')
assert(css.includes('HUD_TYPOGRAPHY_V1')&&build.includes('HUD_TYPOGRAPHY_V1'),'marker + build guard')
for(const v of ['--goal-main:13.5px','--goal-stage:13px','--goal-current:clamp(16.5px','--goal-pending:12.5px','--goal-step:13.5px','--goal-meta-value:12.5px']) assert(css.includes(v),'desktop scale '+v)
assert(css.includes('--goal-current:16px')&&css.includes('--goal-step:13px'),'mobile scale')
assert(css.includes('-webkit-line-clamp:2')&&css.includes('text-overflow:ellipsis'),'clamp/ellipsis')
assert(css.includes('rgba(8,12,16,.78)')&&css.includes('backdrop-filter:blur(12px)'),'contrast glass')
assert((hud.match(/<b title=/g)||[]).length>=5,'full text in title attrs')
assert(css.includes('@media(max-height:520px)'),'short landscape compact')

assert(css.includes('HUD_I18N_V1')&&css.includes('#lang-btn'),'i18n marker/button style')
assert(hud.includes('HUD_I18N_V1')&&hud.includes("localStorage.getItem('muse-hud-lang')")&&hud.includes("localStorage.setItem('muse-hud-lang'"),'language remembered')
assert(hud.includes("zh: { main:'總目標'")&&hud.includes("stage:'階段'")&&hud.includes("current:'目前'")&&hud.includes("pending:'待處理'")&&hud.includes("step:'步驟'"),'zh labels')
assert(hud.includes('__duetHudText')&&hud.includes('__duetZh'),'task translation')
console.log('test-hud-typography PASS')
// HUD_I18N_V1 assertions appended by language-toggle batch
