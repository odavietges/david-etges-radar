// Only scheduled events. No HTTP endpoint, arbitrary URL, branch or workflow input.
const repo = 'odavietges/david-etges-radar'
const publisher = 'publicar-codex.yml'
const monitor = 'monitorar-pontualidade.yml'
const slots = new Map([
  ['14:53', 'primary'], ['15:33', 'check'],
  ['15:38', 'recovery'], ['16:23', 'final']
])
const encode = s => new TextEncoder().encode(s)
const url64 = s => btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')

async function request(path, token, body) {
  const res = await fetch('https://api.github.com/' + path, {
    redirect: 'error',
    method: body ? 'POST' : 'GET',
    headers: {
      'User-Agent': 'pulse-sinop', Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json',
      Authorization: 'Bearer ' + token
    },
    body: body ? JSON.stringify(body) : undefined
  })
  if (!res.ok) throw Error('GitHub HTTP ' + res.status)
  return res.status === 204 ? null : res.json()
}

async function installation(env) {
  if (!/^[0-9]+$/.test(env.INSTALLATION_ID) || !/^[a-zA-Z0-9]+$/.test(env.CLIENT_ID || ''))
    throw Error('GitHub App configuration')
  const now = Math.floor(Date.now() / 1000)
  const message = url64('{"alg":"RS256","typ":"JWT"}') + '.' +
    url64(JSON.stringify({ iat: now - 60, exp: now + 300, iss: env.CLIENT_ID }))
  const bytes = Uint8Array.from(atob(env.PRIVATE_KEY_DER), c => c.charCodeAt(0))
  const key = await crypto.subtle.importKey('pkcs8', bytes,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, encode(message))
  const jwt = message + '.' + url64(String.fromCharCode(...new Uint8Array(signature)))
  const result = await request('app/installations/' + env.INSTALLATION_ID + '/access_tokens', jwt,
    { repositories: ['david-etges-radar'], permissions: { actions: 'write', contents: 'read' } })
  if (!result.token) throw Error('Missing installation token')
  return result.token
}

export function decide(slot, day, dates, list, primary) {
  if (!dates.length || dates.some((date, i) => !/^\d{4}-\d\d-\d\d$/.test(date)
      || (i > 0 && date >= dates[i - 1])) || dates[0] > day) throw Error('Invalid registry')
  if (dates[0] === day) return 'exists'
  if (slot === 'recovery' && primary && primary !== 'sent') return 'blocked'
  const runs = list.workflow_runs
  if (!Array.isArray(runs) || !runs.length || runs.length > 20) throw Error('Missing history')
  const midnight = Date.parse(day + 'T04:00:00Z')
  if (runs.some(r => !Number.isFinite(Date.parse(r.created_at)))) throw Error('Invalid time')
  if (runs.some(r => r.status !== 'completed')) return 'active'
  const today = runs.filter(r => Date.parse(r.created_at) >= midnight)
  if (today.length === 0) return 'send'
  if (slot === 'recovery' && today.length === 1 && today[0].conclusion === 'timed_out'
      && today[0].run_attempt === 1 && today[0].event === 'workflow_dispatch') return 'send'
  return 'blocked'
}

export async function tick(event, env, now = Date.now(), auth = installation, api = request) {
  const iso = new Date(event.scheduledTime).toISOString()
  const day = iso.slice(0, 10), slot = slots.get(iso.slice(11, 16)), mode = env.MODE
  if (!slot || !['test', 'live'].includes(mode) || now < event.scheduledTime ||
      now - event.scheduledTime >= 5 * 60000) throw Error('Unknown or expired slot')
  // Reserve before any HTTP call. Ambiguous errors leave a closed slot.
  const claim = await env.DB.prepare(
    "INSERT OR IGNORE INTO dispatch(mode,day,slot,state) VALUES(?,?,?,'claimed')"
  ).bind(mode, day, slot).run()
  if (claim.meta.changes !== 1) return 'duplicate'
  const token = await auth(env)
  const gh = (path, body) => api('repos/' + repo + '/' + path, token, body)
  const publishing = slot === 'primary' || slot === 'recovery'
  let state = 'send'
  if (mode === 'live' && publishing) {
    const primary = await env.DB.prepare(
      "SELECT state FROM dispatch WHERE mode=? AND day=? AND slot='primary'"
    ).bind(mode, day).first('state')
    const list = await gh('actions/workflows/' + publisher + '/runs?branch=main&per_page=20')
    const file = await gh('contents/arquivo/edicoes.json?ref=main')
    const dates = JSON.parse(atob(file.content)).editions.map(e => e.date)
    state = decide(slot, day, dates, list, primary)
  }
  if (state === 'send') {
    const workflow = mode === 'test' ? 'testar-publicacao.yml' : publishing ? publisher : monitor
    const body = {ref: mode === 'test' ? 'pulse/janelas-sinop' : 'main'}
    if (mode === 'live' && publishing) body.inputs = {pulse_date: day}
    await gh('actions/workflows/' + workflow + '/dispatches', body)
    state = 'sent'
  }
  await env.DB.prepare(
    'UPDATE dispatch SET state=? WHERE mode=? AND day=? AND slot=?'
  ).bind(state, mode, day, slot).run()
  return state
}

export default {
  async scheduled(event, env) {
    console.log(event.cron, await tick(event, env))
  }
}
