/// Tracklines: routes for the game page in pb_public.
onBootstrap((e) => {
  e.next()
  require(`${__hooks}/lib/rooms.js`).ensure(e.app)
})

routerAdd("GET", "/{$}", (e) => {
  e.response.header().set("Cache-Control", "no-store")
  return e.html(200, require(`${__hooks}/lib/rooms.js`).page().html)
})

routerAdd("GET", "/api/tl/state", (e) => {
  e.response.header().set("Cache-Control", "no-store")
  const rooms = require(`${__hooks}/lib/rooms.js`)
  return e.json(200, Object.assign({ build: rooms.page().build }, rooms.state(e.request.header.get("X-Player"))))
})

routerAdd("POST", "/api/tl/act", (e) => {
  const rooms = require(`${__hooks}/lib/rooms.js`)
  const d = e.requestInfo().body
  const out = d.do === "new" || d.do === "join" ? rooms.enter(d) : rooms.act(e.request.header.get("X-Player"), d)
  if (out.state) out.state.build = rooms.page().build
  return e.json(200, out)
}, $apis.bodyLimit(100000))
