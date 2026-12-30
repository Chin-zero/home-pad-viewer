const assert=require('node:assert/strict'),fs=require('fs')
const s=fs.readFileSync('../app.js','utf8')
const {gridSnapshot,readGrid}=new Function(s.slice(s.indexOf('function gridSnapshot('))+';return {gridSnapshot,readGrid}')()
const sample=JSON.parse(fs.readFileSync(0,'utf8').replace(/^\uFEFF/,''))
const date='2025-01-04'
let a=gridSnapshot(sample,null,date)
assert.equal(a.amount,0)
assert.equal(a.daily['2025-01-01'][0],0)
assert.equal(a.daily['2025-01-02'],undefined)
assert.equal(a.daily['2025-01-03'][4],2.5)
assert.equal(a.bills['2024-12'][1],26)
assert.equal(a.balanceDate,'2025-01-03')
assert.throws(()=>gridSnapshot({...sample,source:'f'.repeat(32)},a,date))
assert.throws(()=>gridSnapshot(sample,a,'2025-01-02'))
assert.throws(()=>gridSnapshot({...sample,latest_daily_usage:{daily_history:[]}},a,date))
const newer=structuredClone(sample)
newer.account_balance={account_type:'postpaid',state:'unknown'}
newer.amount_due={state:'17.11'}
newer.latest_daily_usage.daily_history.push({day:date,usage:8.88})
const b=gridSnapshot(newer,a,date)
assert.equal(b.amount,null);assert.equal(b.due,17.11);assert.equal(b.last,date)
assert.throws(()=>gridSnapshot(sample,b,date))
global.location={origin:'https://example.org'}
const c={host:'https://feed.example',key:'a'.repeat(64)}
;(async()=>{
 global.fetch=async()=>{throw Error('offline')}
 await assert.rejects(readGrid(c,b,date))
 global.fetch=async()=>({status:403})
 await assert.rejects(readGrid(c,b,date),/授权失败/)
 global.fetch=async()=>({ok:true,json:async()=>newer})
 assert.deepEqual((await readGrid(c,b,date)).daily,b.daily)
 await assert.rejects(readGrid({...c,host:'http://feed.example'},b,date))
 console.log('PASS: sensor filtering, isolation, history, dates, billing, offline, recovery and authentication')
})()
