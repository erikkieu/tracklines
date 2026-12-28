// Storage, live updates and song clips. Everything here runs inside PocketBase.
const GAME = require(`${__hooks}/lib/game.js`)
const NAME = "tracklines_rooms"

function ensure(app) {
  try { return app.findCollectionByNameOrId(NAME) } catch (_) { /* first run */ }
  // No API rules are set, so only this game's own routes and superusers can read rooms.
  const c = new Collection({
    type: "base", name: NAME,
    fields: [
      { name: "code", type: "text", required: true, max: 5 },
      { name: "data", type: "json", maxSize: 2000000 },
      { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
    ],
    indexes: ["CREATE UNIQUE INDEX idx_tracklines_code ON " + NAME + " (code)"],
  })
  app.save(c)
  return c
}
const find = (app, code) => {
  try { return app.findFirstRecordByFilter(NAME, "code = {:code}", { code }) } catch (_) { return null }
}
const load = rec => JSON.parse(rec.getString("data"))
const store = (app, rec, g) => { rec.set("data", g); app.save(rec) }

function online() {
  const out = {}, clients = $app.subscriptionsBroker().clients()
  for (const id in clients) for (const topic in clients[id].subscriptions()) if (topic.startsWith("tl/")) out[topic.slice(3)] = true
  return out
}
// Sends every phone in the room its own view.
function push(g, extra) {
  const on = online(), now = Date.now(), clients = $app.subscriptionsBroker().clients(), ready = {}
  for (const t of g.order.concat(extra || [])) ready["tl/" + t] = JSON.stringify(GAME.view(g, t, now, on))
  for (const id in clients) {
    const c = clients[id]
    for (const topic in ready) if (c.hasSubscription(topic)) c.send(new SubscriptionMessage({ name: topic, data: ready[topic] }))
  }
}
const split = tok => (/^[A-Z0-9]{5}\.[A-Za-z0-9]{24}$/.test(tok) ? tok.slice(0, 5) : null)

function state(tok) {
  const code = split(tok), rec = code && find($app, code)
  if (!rec) return { me: null, players: [] }
  let g = load(rec)
  // Remember now and then that this phone is still here, without telling everyone.
  if (g.players[tok] && Date.now() - g.players[tok].seen > 60000) {
    $app.runInTransaction(tx => {
      const r = find(tx, code)
      if (!r) return
      g = load(r)
      if (g.players[tok]) { g.players[tok].seen = Date.now(); store(tx, r, g) }
    })
  }
  return GAME.view(g, tok, Date.now(), online())
}

function enter(d) {
  const name = String(d.name || "").split(/\s+/).join(" ").trim().slice(0, 16), code = String(d.code || "").toUpperCase()
  if (!name) return { error: "Type a name first." }
  let out = null, g = null
  $app.runInTransaction(tx => {
    let rec
    if (d.do === "new") {
      const old = tx.findRecordsByFilter(NAME, "updated < {:t}", "", 100, 0, { t: new Date(Date.now() - 864e5).toISOString().replace("T", " ") })
      for (const r of old) tx.delete(r)
      if (tx.countRecords(NAME) >= 300) { out = { error: "Too many rooms are open. Try again later." }; return }
      let c
      do c = $security.randomStringWithAlphabet(5, "ABCDEFGHJKMNPQRSTUVWXYZ23456789"); while (find(tx, c))
      rec = new Record(tx.findCollectionByNameOrId(NAME))
      rec.set("code", c)
      g = GAME.create(c)
    } else {
      rec = /^[A-Z0-9]{5}$/.test(code) ? find(tx, code) : null
      if (!rec) { out = { error: "No room has that code. Check it with the host." }; return }
      g = load(rec)
      if (g.order.length >= GAME.MAX_PLAYERS) { out = { error: "That room is full." }; return }
    }
    const tok = g.code + "." + $security.randomString(24)
    GAME.recall(g, d.heard, d.sets)
    GAME.join(g, tok, $security.randomString(8), name, Date.now())
    store(tx, rec, g)
    out = { token: tok, state: GAME.view(g, tok, Date.now(), online()) }
  })
  if (out.token) push(g)
  return out
}

function change(code, fn) {
  let g = null, changed = false
  $app.runInTransaction(tx => {
    const rec = find(tx, code)
    if (!rec) return
    g = load(rec)
    changed = fn(g)
    if (!changed) return
    if (g.order.length) store(tx, rec, g)
    else tx.delete(rec)
  })
  return { g, changed }
}

function act(tok, d) {
  const code = split(tok), on = online()
  if (!code) return { state: { me: null, players: [] } }
  let gone = []
  let { g, changed } = change(code, g => {
    if (!g.players[tok]) return false
    const was = g.order, did = GAME.act(g, tok, d, Date.now(), on)
    gone = was.filter(t => !g.players[t])
    return did
  })
  if (!g) return { state: { me: null, players: [] } }
  if (changed) push(g, gone)
  if (changed && g.phase === "loading" && !g.note) g = findSong(code, g)
  return { state: GAME.view(g, tok, Date.now(), online()) }
}

// Looks up a 30-second clip outside the transaction, so a slow answer never blocks other rooms.
function findSong(code, g) {
  for (let i = 0; i < 8 && g && g.phase === "loading" && !g.note; i++) {
    const song = g.deck[g.deck.length - 1], gen = g.gen
    let found = i < 7 ? clip(song) : undefined
    g = change(code, x => { const v = x.v; GAME.supply(x, gen, song.title, found); return x.v !== v }).g
  }
  if (g) push(g)
  return g
}
function clip(song) {
  try {
    for (const country of ["SE", "US"]) {
      const q = encodeURIComponent(song.artist + " " + song.title)
      const r = $http.send({ url: `${$os.getenv("TL_CLIPS") || "https://itunes.apple.com"}/search?media=music&entity=song&limit=15&country=${country}&term=${q}`, timeout: 8 })
      if (r.statusCode !== 200) return undefined
      const hit = (r.json.results || []).find(x => /^https:\/\//.test(x.previewUrl || "") && GAME.matches(song, x.trackName || "", x.artistName || ""))
      if (hit) return hit.previewUrl
    }
    return null
  } catch (_) { return undefined }
}

// The page, stamped with a fingerprint of itself, so that a phone with an old copy can notice and reload.
function page() {
  const html = toString($os.readFile(`${__hooks}/../pb_public/index.html`)), build = $security.md5(html).slice(0, 10)
  return { html: html.replace("__BUILD__", build), build }
}

module.exports = { page, ensure, enter, act, state }
