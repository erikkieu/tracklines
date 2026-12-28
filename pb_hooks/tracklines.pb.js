/// Tracklines: routes for the game page in pb_public.
onBootstrap((e) => {
  e.next()
  require(`${__hooks}/lib/rooms.js`).ensure(e.app)
})

routerAdd("GET", "/api/tl/state", (e) => {
  e.response.header().set("Cache-Control", "no-store")
  return e.json(200, require(`${__hooks}/lib/rooms.js`).state(e.request.header.get("X-Player")))
})

routerAdd("POST", "/api/tl/act", (e) => {
  const rooms = require(`${__hooks}/lib/rooms.js`)
  const d = e.requestInfo().body
  const out = d.do === "new" || d.do === "join" ? rooms.enter(d) : rooms.act(e.request.header.get("X-Player"), d)
  return e.json(200, out)
}, $apis.bodyLimit(100000))
