# Tracklines

A music timeline party game for phones. Players join a room with a code, hear a song and place it on their line by year.

## Put it online with Render (free)

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/erikkieu/tracklines)

Sign in, check that the plan is Free and approve. The free server sleeps when nobody is playing, so the first visit can take about a minute, and open rooms disappear when it sleeps.

## Or put it online with PocketHost

Use a **new, empty** PocketHost instance. Each deploy makes the instance's code match this repository, so hooks or pages already on the instance would be deleted.

1. On pockethost.io, create an instance and copy its address, such as `https://my-tracklines.pockethost.io`.
2. In your PocketHost account, open API Tokens and create a token with write access.
3. In this GitHub repository, open Settings, then Secrets and variables, then Actions:
   - Under Secrets, add `POCKETHOST_TOKEN` with the token.
   - Under Variables, add `POCKETHOST_URL` with the instance address.
4. Open the Actions tab, pick "Deploy to PocketHost" and press "Run workflow".
5. Open the instance address on your phone and start a room.

## Files

- `pb_public/index.html`: the page everyone plays on
- `pb_hooks/lib/game.js`: the rules
- `pb_hooks/lib/rooms.js`: saving rooms and updating phones
- `pb_hooks/lib/songs.js`: the song list, one per line as title | artist | year | genre

Rooms are deleted a day after they were last used, the next time someone starts a room.
