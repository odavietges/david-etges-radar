import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {tick, decide} from '../agendador/worker.mjs'

const day = '2027-01-02'
const yesterday = ['2027-01-01']
const run = {status:'completed', conclusion:'success', created_at:'2027-01-01T18:59:36Z',
             event:'workflow_dispatch', run_attempt:1}
const today = {...run, created_at:day+'T14:53:02Z'}
const history = (...rows) => ({workflow_runs: [...rows, run]})
const can = (rows, state='sent') => decide('recovery', day, yesterday, history(...rows), state)
const file = path => readFileSync(new URL('../agendador/'+path, import.meta.url), 'utf8')
function mock(mode='live') {
  const db = new DatabaseSync(':memory:')
  db.exec(file('schema.sql'))
  const DB = {prepare(sql) {
    const statement = db.prepare(sql)
    return {bind(...params) {
      return {run: () => ({meta:statement.run(...params)}),
              first: field => statement.get(...params)?.[field] ?? null}
    }}
  }}
  const calls = []
  const api = async (path, token, body) => {
    if (body) {calls.push({path,body}); return null}
    if (path.includes('/runs?')) return history()
    if (path.includes('/contents/')) return {content:btoa(JSON.stringify({editions:[{date:yesterday[0]}]}))}
    throw Error('Unexpected endpoint')
  }
  const fire = (time, auth=async ()=>'dummy', delay=0) => {
    const scheduledTime = Date.parse(day+'T'+time+':00Z')
    return tick({scheduledTime},{MODE:mode,DB},scheduledTime+delay,auth,api)
  }
  return {calls, fire}
}

test('free test mode cannot publish', async () => {
  const {calls,fire} = mock('test')
  for (const time of ['14:53','15:33','15:38','16:23']) await fire(time)
  assert.equal(calls.length,4)
  for (const c of calls) {
    assert.match(c.path,/testar-publicacao.yml\/dispatches$/)
    assert.deepEqual(c.body,{ref:'pulse/janelas-sinop'})
  }
  assert.match(file('wrangler.toml'),/MODE = "test"/)
})
test('UTC slots', async () => {
  const {calls,fire} = mock()
  for (const time of ['14:53','15:33','15:38','16:23']) {
    const [h,m] = time.split(':')
    assert.ok(file('wrangler.toml').includes(m+' '+h+' * * *'))
    await fire(time)
  }
  for (const i of [0,2]) {
    assert.deepEqual(calls[i].body,{ref:'main',inputs:{pulse_date:day}})
    assert.ok(calls[i].path.endsWith('publicar-codex.yml/dispatches'))
  }
  for (const i of [1,3]) assert.ok(calls[i].path.endsWith('monitorar-pontualidade.yml/dispatches'))
})
test('same slot twice', async () => {
  const {calls,fire} = mock()
  assert.deepEqual(await Promise.all([fire('14:53'),fire('14:53')]),['sent','duplicate'])
  assert.equal(calls.length,1)
})
test('unknown delivery or auth failure prevents automatic retry', async () => {
  const {calls,fire} = mock()
  await assert.rejects(fire('14:53',async()=>{throw Error('auth')}))
  assert.equal(await fire('15:38'),'blocked')
  assert.equal(calls.length,0)
})
test('invalid time and stale event', async () => {
  const {fire} = mock()
  await assert.rejects(fire('15:00'))
  await assert.rejects(fire('14:53',undefined,300000))
})
test('no run or confirmed timeout', () => {
  assert.equal(can([]),'send')
  assert.equal(can([{...today,conclusion:'timed_out'}]),'send')
  assert.equal(can([{...today,conclusion:'timed_out',run_attempt:2}]),'blocked')
  assert.equal(can([today,today]),'blocked')
})
for (const conclusion of ['failure','skipped','cancelled','success','action_required',null]) {
  test('closed on '+conclusion, () => assert.equal(can([{...today,conclusion}]),'blocked'))
}
for (const status of ['queued','pending','in_progress','waiting']) {
  test('respect '+status, () => assert.equal(can([{...today,status}]),'active'))
}
test('invalid registry, ambiguous API and already committed', () => {
  assert.equal(decide('primary',day,[day],history(),null),'exists')
  assert.throws(()=>decide('primary',day,[day,day],history(),null))
  assert.throws(()=>decide('primary',day,yesterday,{},null))
  assert.throws(()=>decide('primary',day,yesterday,{workflow_runs:[]},null))
})
test('ephemeral app authentication and restricted scope with simulated HTTP', async t => {
  const {privateKey} = await crypto.subtle.generateKey({
    name:'RSASSA-PKCS1-v1_5',modulusLength:2048,
    publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify'])
  const der = await crypto.subtle.exportKey('pkcs8',privateKey)
  const env = {MODE:'test',INSTALLATION_ID:'123',CLIENT_ID:'Iv123',
    PRIVATE_KEY_DER:Buffer.from(der).toString('base64'),
    DB:{prepare:()=>({bind:()=>({run:()=>({meta:{changes:1}})})})}}
  let calls = 0
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    calls++
    assert.equal(options.redirect,'error')
    if(calls === 1){
      assert.equal(url,'https://api.github.com/app/installations/123/access_tokens')
      assert.deepEqual(JSON.parse(options.body),{repositories:['david-etges-radar'],
        permissions:{actions:'write',contents:'read'}})
      return Response.json({token:'dummy'})
    }
    assert.equal(options.headers.Authorization,'Bearer dummy')
    assert.ok(url.endsWith('/testar-publicacao.yml/dispatches'))
    return new Response(null,{status:204})
  })
  const scheduledTime = Date.parse(day+'T14:53:00Z')
  assert.equal(await tick({scheduledTime},env,scheduledTime),'sent')
  assert.equal(calls,2)
})
