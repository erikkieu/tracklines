// The rules of Tracklines. Plain data in, plain data out: a room is one JSON object kept in the database.
// Phases: lobby, loading, place (one player), steal (others in turn order), reveal, over.
const SONGS = require(`${typeof __hooks === "undefined" ? ".." : __hooks}/lib/songs.js`)
const COLORS = ["#d62839", "#1769d2", "#0b8457", "#8b3fc7", "#c4570c", "#0a7f91", "#c02a83", "#59616e", "#6b4a1f", "#2f3e9e"]
const MAX_TICKETS = 5, MAX_PLAYERS = 10, AWAY_MS = 5 * 60 * 1000, STEAL_MS = 15 * 1000

const GENRES = { pop: "Pop", rock: "Rock", poprock: "Pop rock", psych: "Psychedelic rock", hiphop: "Hip hop", rnb: "R&B and soul", dance: "Dance", kpop: "K-pop", swedish: "Swedish", game: "Video game music", film: "Movie soundtracks" }
const DECADES = { "60s": "60s and earlier", "70s": "70s", "80s": "80s", "90s": "90s", "00s": "2000s", "10s": "2010s", "20s": "2020s" }
const ALIAS = { poprock: "poprock", psykedeliskrock: "psych", psychedelic: "psych", spelmusik: "game", videogame: "game", game: "game", filmmusik: "film", film: "film", movie: "film", soundtrack: "film", svenskt: "swedish", svensk: "swedish", rnb: "rnb", soul: "rnb", rap: "hiphop" }
const NAMES = Object.assign({}, GENRES, DECADES), letters = s => s.toLowerCase().replace(/[^a-z]/g, "")

function parse(text) {
  const out = [], year = /^(1[89]|20)\d\d$/
  for (const line of text.split("\n")) {
    const p = line.trim().split(/\s*[|;]\s*|\s+[-\u2013]\s+/)
    const set = p.length === 5 && /^\d+$/.test(p[4]) && !year.test(p[4]) ? +p.pop() : 0
    const genre = p.length >= 4 && !year.test(p[p.length - 1]) ? p.pop() : ""
    if (p.length < 3 || !year.test(p[p.length - 1])) continue
    const full = ALIAS[letters(genre)] || Object.keys(GENRES).find(k => letters(GENRES[k]) === letters(genre))
    let tags = full ? [full] : genre.split(" ").filter(g => GENRES[g])
    if (!tags.length) tags = ["own"]
    out.push({ title: p.slice(0, -2).join(" - ").slice(0, 120), artist: p[p.length - 2].slice(0, 120), year: +p[p.length - 1], tags, set })
  }
  return out
}
const decade = y => (y < 1970 ? "60s" : String(Math.floor(y / 10) * 10 % 100).padStart(2, "0") + "s")
const fitsCat = (song, cat) => song.tags.includes(cat) || cat === decade(song.year)
const plain = s => s.normalize("NFKD").toLowerCase().replace(/[\u0300-\u036f']/g, "").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim()
const bare = s => plain(s.replace(/[(\[].*?[)\]]/g, " ")) || plain(s)
const matches = (song, title, artist) => plain(artist).includes(bare(song.artist)) && bare(title).startsWith(bare(song.title))
const shuffle = a => {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] }
  return a
}

// Genres that should turn up less often, as a share of the normal mix. The rest of their songs go to the
// bottom of the deck, where they are still found when someone picks that category.
const RARE = { kpop: 1 / 15 }
function mix(songs, heard) {
  // Songs these players have already had come after all the new ones, longest ago first.
  const when = {}
  heard.forEach((k, i) => { when[k] = i })
  const old = songs.filter(x => key(x) in when).sort((a, b) => when[key(b)] - when[key(a)]).map(x => Object.assign({ old: true }, x))
  let top = shuffle(songs.filter(x => !(key(x) in when))), bottom = []
  for (const k in RARE) {
    const rare = top.filter(x => x.tags.includes(k)), others = top.filter(x => !x.tags.includes(k))
    const keep = Math.round(others.length * RARE[k] / (1 - RARE[k]))
    bottom = bottom.concat(rare.slice(keep))
    top = shuffle(others.concat(rare.slice(0, keep)))
  }
  return bottom.concat(old, top)
}
// The chosen set on top, with the host's own songs. Below it wait the sets nobody here has played, then the rest,
// so that a big group can go straight on into the next set. `part` says which set a song is dealt as.
function build(g, songs) {
  const n = g.settings.set
  if (!n) return mix(songs, g.heard)
  const order = [n]
  for (let i = 1; i < SETS; i++) { const m = (n - 1 + i) % SETS + 1; if (!g.sets.includes(m)) order.push(m) }
  for (let i = 1; i < SETS; i++) { const m = (n - 1 + i) % SETS + 1; if (g.sets.includes(m)) order.push(m) }
  return [].concat(...order.map((m, i) => mix(songs.filter(x => x.set === m || (!i && !x.set)), g.heard).map(x => Object.assign(x, { part: m }))).reverse())
}
const SETS = 10
function setPlayed(g, n) { if (n && !g.sets.includes(n)) g.sets.push(n) }
// Moves on to the first set nobody here has played; 0 is the mix of everything, once all sets are done.
function suggest(g) {
  g.settings.set = 0
  for (let n = SETS; n > 0; n--) if (!g.sets.includes(n)) g.settings.set = n
}
const tidy = x => { delete x.old; delete x.part; return x }
// What has been played: names of songs, oldest first. Phones remember it too and bring it along to new rooms.
const MAX_HEARD = 900, key = x => x.title + "|" + x.artist
function hear(g, x) { g.heard = g.heard.filter(k => k !== key(x)).concat(key(x)).slice(-MAX_HEARD) }
function recall(g, list, sets) {
  if (Array.isArray(sets)) for (let n = 1; n <= SETS; n++) if (sets.includes(n) && !g.sets.includes(n)) g.sets.push(n)
  if (g.phase === "lobby" && !g.chosen && g.sets.includes(g.settings.set)) suggest(g)
  if (!Array.isArray(list)) return
  const known = {}, have = {}
  parse(SONGS).forEach(x => { known[key(x)] = true })
  g.heard.forEach(k => { have[k] = true })
  g.heard = list.slice(-MAX_HEARD).filter(k => known[k] && !have[k] && (have[k] = true)).concat(g.heard).slice(-MAX_HEARD)
}

function create(code) {
  return clear({
    code, v: 0, gen: 0, round: 0, phase: "lobby", note: "", players: {}, order: [], host: null, turn: null,
    settings: { target: 10, source: "auto", set: 1, genres: Object.keys(GENRES), decades: Object.keys(DECADES), own: "", block: "" },
    deck: [], winners: [], cat: null, final: null, heard: [], sets: [], chosen: false, now: null, used: {}, last: null,
  })
}
function clear(g) {
  return Object.assign(g, { song: null, audio: null, slot: null, result: null, queue: [], steals: [], claimed: false })
}
const rota = g => g.order
// With "own" music someone has to see the title to play the song: the host, or the next player when it is the
// host's own turn. That person sits out the stealing for this song.
function runner(g) {
  if (g.settings.source !== "own" || !g.turn) return null
  return g.turn !== g.host ? g.host : g.order[(g.order.indexOf(g.turn) + 1) % g.order.length]
}

function join(g, tok, id, name, now) {
  const used = g.order.map(t => g.players[t].color)
  g.players[tok] = { id, name, color: COLORS.find(c => !used.includes(c)) || COLORS[0], cards: [], tickets: 0, seen: now }
  g.order.push(tok)
  g.host = g.host || tok
  if (g.phase !== "lobby" && g.phase !== "over") deal(g, g.players[tok])
  g.v++
}
function deal(g, p) { p.cards = g.deck.length ? [g.deck.pop()] : []; p.cards.forEach(c => { hear(g, tidy(c)) }); p.tickets = 2 }

// Every song the host's settings let in. The host's own songs always count.
function pool(s) {
  const blocked = s.block.split("\n").map(plain).filter(Boolean), seen = {}
  return parse(SONGS).filter(x => s.decades.includes(decade(x.year)) && x.tags.some(t => s.genres.includes(t)) && !blocked.includes(plain(x.artist)))
    .concat(parse(s.own))
    .filter(x => { const k = bare(x.title) + "|" + bare(x.artist); return seen[k] ? false : (seen[k] = true) })
}
// What the current player can still choose from.
const categories = g => {
  if (!g.deck.length) return []
  const from = current(g)
  return g.settings.genres.concat(g.settings.decades).filter(k => from.some(x => fitsCat(x, k)))
}
// Only songs from the set being played, so that a category never brings in a song from another set.
const current = g => { const top = g.deck[g.deck.length - 1]; return g.deck.filter(x => x.part === top.part) }

function start(g) {
  const s = g.settings
  const songs = pool(s)
  g.note = s.source === "own" && g.order.length < 2 ? "Someone else has to play the song when it's your turn, so at least one more person has to join."
    : songs.length < g.order.length + 5 ? "Too few songs. Turn on more genres or decades, or add songs of your own." : ""
  if (g.note) { g.phase = "lobby"; return }
  Object.assign(g, { gen: g.gen + 1, deck: build(g, songs), now: null, used: {}, last: null, round: 0, winners: [], turn: null, final: null })
  for (const t of g.order) {
    Object.assign(g.players[t], { cards: [], tickets: 0 })
    deal(g, g.players[t])
  }
  nextTurn(g)
}
// Cards won this turn are "open": still at risk until the player locks them in.
// A wrong card loses them all; ending the turn any other way keeps them.
function settle(g) {
  const p = g.players[g.turn]
  if (!p) return
  if (g.phase === "reveal" && g.result && !g.result.ok) p.cards = p.cards.filter(c => !c.open)
  p.cards.forEach(c => { delete c.open })
}
function nextTurn(g) {
  settle(g)
  const r = rota(g)
  if (!r.length) return toLobby(g)
  const at = r.indexOf(g.turn)
  if (!g.final) {
    // Reaching the target with locked-in cards gives everybody else exactly one last turn.
    const first = r.find(t => g.players[t].cards.length >= g.settings.target)
    if (first) g.final = { by: g.players[first].id, left: r.slice(at + 1).concat(r.slice(0, at + 1)).filter(t => t !== first) }
  }
  if (g.final) {
    if (!g.final.left.length) return finish(g, "")
    g.turn = g.final.left.shift()
  } else g.turn = r[(at + 1) % r.length]
  g.cat = null
  newSong(g)
}
// Most cards wins, then most tickets. Anything still equal is shared.
function finish(g, note) {
  const score = p => p.cards.length * 100 + p.tickets, all = rota(g).map(t => g.players[t]), best = Math.max(...all.map(score))
  over(g, all.filter(p => score(p) === best).map(p => p.id), note)
}
function newSong(g) {
  if (g.song && g.phase === "reveal") g.last = { title: g.song.title, artist: g.song.artist, year: g.song.year, tags: g.song.tags, set: g.song.set }
  clear(g)
  if (!g.deck.length) {
    settle(g)
    return finish(g, "The song list ran out.")
  }
  g.note = ""
  if (g.cat) {
    // The player paid for a category, so bring one of its songs to the top.
    const from = current(g), last = f => { for (let n = g.deck.length - 1; n >= 0; n--) if (from.includes(g.deck[n]) && fitsCat(g.deck[n], g.cat) && f(g.deck[n])) return n; return -1 }
    let i = last(x => !x.old)
    if (i < 0) i = last(() => true)
    if (i >= 0) g.deck.push(g.deck.splice(i, 1)[0])
    else {
      g.cat = null
      g.players[g.turn].tickets++
      g.note = "No playable songs left in that category, so the ticket was returned."
    }
  }
  if (g.settings.source === "auto") g.phase = "loading"   // the route looks up a clip, then calls supply()
  else begin(g, null)
}
function begin(g, audio) { 
  g.song = g.deck.pop()
  const part = g.song.part || 0
  if (g.now && part !== g.now) g.note = "Set " + g.now + " is finished. Now comes set " + part + "."
  g.now = part
  g.used[part] = (g.used[part] || 0) + 1
  if (g.used[part] === 10) setPlayed(g, part)      // a game that stops early doesn't use up a set
  hear(g, tidy(g.song))
  g.audio = audio
  g.round++
  g.phase = "place"
}

// Result of a clip lookup for the top song: an address, null (no clip exists) or undefined (lookup failed).
function supply(g, gen, title, found) {
  const top = g.deck[g.deck.length - 1]
  if (g.phase !== "loading" || g.gen !== gen || !top || top.title !== title) return
  if (found) begin(g, found)
  else if (found === null) { g.deck.pop(); newSong(g) }
  else g.note = "Can't reach the song clips right now. The host can try again, or end the game and pick another music setting."
  g.v++
}

function lockIn(g, now) {
  const r = rota(g), i = r.indexOf(g.turn)
  // Whoever sits next after the player gets the first chance to steal.
  g.queue = r.slice(i + 1).concat(r.slice(0, i)).filter(t => g.players[t].tickets > 0 && t !== runner(g))
  g.phase = "steal"
  g.askedAt = now
  ask(g)
}
function ask(g) { if (g.phase === "steal" && (!g.queue.length || !freeSlots(g).length)) reveal(g) }
function freeSlots(g) {
  const used = [g.slot].concat(g.steals.map(s => s.slot)), out = []
  for (let i = 0; i <= g.players[g.turn].cards.length; i++) if (!used.includes(i)) out.push(i)
  return out
}
function reveal(g) {
  const cards = g.players[g.turn].cards, y = g.song.year
  const fits = i => (i === 0 || cards[i - 1].year <= y) && (i === cards.length || y <= cards[i].year)
  g.steals.forEach(s => { s.ok = fits(s.slot) })
  const ok = fits(g.slot), thief = g.steals.find(s => s.ok), win = ok ? g.turn : thief ? thief.tok : null
  g.result = { ok, winner: null, at: null }
  g.phase = "reveal"
  if (!win) return
  const p = g.players[win], at = ok ? g.slot : p.cards.filter(c => c.year <= y).length
  p.cards.splice(at, 0, ok ? Object.assign({ open: true }, g.song) : g.song)
  g.result.winner = p.id
  g.result.at = at
}
function over(g, winners, note) {
  g.phase = "over"
  g.winners = winners
  g.note = note
  setPlayed(g, g.settings.set)
  if (g.sets.includes(g.settings.set)) suggest(g)
  g.chosen = false
}
function toLobby(g) { if (g.sets.includes(g.settings.set)) { suggest(g); g.chosen = false } clear(g); Object.assign(g, { gen: g.gen + 1, phase: "lobby", note: "", turn: null, deck: [], final: null }) }

function remove(g, tok) {
  const r = rota(g), playing = g.phase !== "lobby" && g.phase !== "over", moved = tok === g.turn
  if (moved && r.length > 1) g.turn = r[(r.indexOf(tok) - 1 + r.length) % r.length]   // so the turn passes to the next seat
  delete g.players[tok]
  g.order = g.order.filter(t => t !== tok)
  g.queue = g.queue.filter(t => t !== tok)
  g.steals = g.steals.filter(s => s.tok !== tok)
  if (g.final) g.final.left = g.final.left.filter(t => t !== tok)
  if (g.host === tok) g.host = g.order[0] || null
  if (!g.order.length || (playing && g.settings.source === "own" && g.order.length < 2)) return toLobby(g)
  if (playing && moved) nextTurn(g)
  else ask(g)
}

function act(g, tok, d, now, online) {
  const p = g.players[tok], host = tok === g.host, mine = tok === g.turn
  const slot = Number.isInteger(d.slot) ? d.slot : null, before = JSON.stringify(g)
  p.seen = now
  const timed = ["pick", "place", "steal", "pass", "claim", "next", "more", "skip", "skipturn", "category"]
  if (timed.includes(d.do) && d.round !== g.round) return false     // a tap meant for an earlier song
  switch (d.do) {
    case "pick": case "place":
      if (g.phase === "place" && mine && slot !== null && slot >= 0 && slot <= p.cards.length) {
        g.slot = slot
        if (d.do === "place") lockIn(g, now)
      }
      break
    case "steal":
      if (g.phase === "steal" && g.queue[0] === tok && freeSlots(g).includes(slot)) {
        p.tickets--
        g.steals.push({ tok, slot, ok: null })
        g.queue.shift()
        g.askedAt = now
        ask(g)
      }
      break
    case "pass":
      if (g.phase === "steal" && g.players[g.queue[0]].id === d.id && (g.queue[0] === tok || host || (mine && now - g.askedAt >= STEAL_MS))) {
        g.queue.shift()
        g.askedAt = now
        ask(g)
      }
      break
    case "claim":
      if (g.phase === "reveal" && (mine || host)) {
        const q = g.players[g.turn]
        if (g.claimed) { q.tickets--; g.claimed = false }
        else if (q.tickets < MAX_TICKETS) { q.tickets++; g.claimed = true }
      }
      break
    case "category":
      if (g.phase === "place" && mine && p.tickets > 0 && !g.cat && categories(g).includes(d.cat)) { p.tickets--; g.cat = d.cat; newSong(g) }
      break
    case "more":
      if (g.phase === "reveal" && g.result.ok && (mine || host)) { g.cat = null; newSong(g) }
      break
    case "next": if (g.phase === "reveal" && (mine || host)) nextTurn(g); break
    case "takeover": if (away(g, g.host, now, online)) g.host = tok; break
    case "leave": remove(g, tok); break
    default: if (host) hostAct(g, tok, d)
  }
  if (JSON.stringify(g) === before) return false
  g.v++
  return true
}
function hostAct(g, tok, d) {
  const s = g.settings, idle = g.phase === "lobby" || g.phase === "over"
  if (d.do === "set" && idle) {
    const allowed = { target: [5, 8, 10, 15], source: ["own", "auto", "spotify"] }
    for (const k in allowed) if (allowed[k].includes(d[k])) s[k] = d[k]
    if (Array.isArray(d.genres)) s.genres = Object.keys(GENRES).filter(k => d.genres.includes(k))
    if (Array.isArray(d.decades)) s.decades = Object.keys(DECADES).filter(k => d.decades.includes(k))
    if (Number.isInteger(d.set) && d.set >= 0 && d.set <= SETS) { s.set = d.set; g.chosen = true }
    if (d.forget === true) { g.sets = []; g.chosen = false; suggest(g) }
    for (const k of ["own", "block"]) if (typeof d[k] === "string") s[k] = d[k].slice(0, 40000)
    g.note = ""
  } else if (d.do === "fix" && g.phase !== "lobby") {
    // The host puts right what went wrong at the table. Cards only while a song is being placed, when no answer is open.
    const t = g.order.find(t => g.players[t].id === d.id), p = g.players[t]
    if (!p) return
    if (d.tickets === 1 || d.tickets === -1) p.tickets = Math.max(0, Math.min(MAX_TICKETS, p.tickets + d.tickets))
    else if (g.phase !== "place") return
    else if (typeof d.card === "string" && p.cards.length > 1) p.cards = p.cards.filter(c => key(c) !== d.card)
    else if (d.last === true && g.last) {
      for (const o of g.order) if (o !== t && g.players[o].cards.length > 1) g.players[o].cards = g.players[o].cards.filter(c => key(c) !== key(g.last))
      if (!p.cards.some(c => key(c) === key(g.last))) p.cards.splice(p.cards.filter(c => c.year <= g.last.year).length, 0, Object.assign({}, g.last))
    }
    if (!d.tickets) g.slot = null
  } else if (d.do === "start" && idle) start(g)
  else if (d.do === "skip" && g.phase === "place") newSong(g)
  else if (d.do === "retry" && g.phase === "loading") g.note = ""
  else if (d.do === "skipturn" && g.phase === "place") nextTurn(g)
  else if (d.do === "lobby") toLobby(g)
  else if (d.do === "kick") {
    const t = g.order.find(t => g.players[t].id === d.id)
    if (t && t !== tok) remove(g, t)
  }
}
const away = (g, t, now, online) => !online[t] && now - g.players[t].seen > AWAY_MS

// What one player is allowed to see. The song stays hidden until the reveal, except for whoever runs the music.
function view(g, tok, now, online) {
  const me = g.players[tok]
  if (!me) return { me: null, players: [] }
  const id = t => (g.players[t] ? g.players[t].id : null), src = g.settings.source
  const live = ["place", "steal", "reveal"].includes(g.phase), shown = g.phase === "reveal" || g.phase === "over"
  const out = {
    v: g.v, gen: g.gen, code: g.code, phase: g.phase, round: g.round, note: g.note, target: g.settings.target, source: src, set: g.now !== null && !["lobby", "over"].includes(g.phase) ? g.now : g.settings.set, sets: g.sets,
    me: me.id, turn: id(g.turn), asking: g.phase === "steal" ? id(g.queue[0]) : null, slot: g.slot,
    steals: g.steals.map(s => ({ id: id(s.tok), slot: s.slot, ok: s.ok })), cat: g.cat, names: NAMES, claimed: g.claimed,
    result: g.result, final: g.final && { by: g.final.by, left: g.final.left.length }, winners: g.winners, song: shown ? g.song : null,
    url: live && src === "auto" ? g.audio : null, remote: live && src === "spotify",
    players: g.order.map(t => {
      const p = g.players[t]
      return { id: p.id, name: p.name, color: p.color, cards: p.cards, tickets: p.tickets, on: !away(g, t, now, online), host: t === g.host }
    }),
  }
  if (tok === g.turn && g.phase === "place" && !g.cat) out.cats = categories(g)
  // The player can move on when someone takes too long to decide.
  if (tok === g.turn && g.phase === "steal") out.canSkip = now - g.askedAt >= STEAL_MS
  if (tok === g.host) {
    out.isHost = true
    out.last = g.last && { title: g.last.title, artist: g.last.artist, year: g.last.year }
    out.settings = Object.assign({ ownCount: parse(g.settings.own).length, poolCount: pool(g.settings).filter(x => !g.settings.set || !x.set || x.set === g.settings.set).length, allGenres: Object.keys(GENRES), allDecades: Object.keys(DECADES) }, g.settings)
  }
  if (live && tok === (src === "own" ? runner(g) : src === "spotify" ? g.host : null)) out.cue = { title: g.song.title, artist: g.song.artist }
  if (live) out.runner = id(runner(g))
  return out
}

module.exports = { create, recall, join, act, view, supply, matches, parse, MAX_PLAYERS }
