# Jukebox

An unofficial skill that brings Jukebox back to 5x1 BEam.

## Manage music from a browser

1. Open **Jukebox** on Jibo.
2. On a computer or phone on the same private network, open `http://<Jibo’s IPv4 address>:4827/`. Use the numeric IPv4 address shown in your router’s connected devices.
3. Create, rename, or delete albums and rename, delete, or upload songs. Use `Artist/Album` for a nested album. Upload one MP3, Opus, OGG, or OGA file at a time, up to 64 MiB each.
4. Use **Upload cover art** to add or replace an album’s image with a PNG or JPEG up to 8 MiB.
5. Close and reopen Jukebox to load the new library and covers. Cover art appears on the album buttons and the now-playing screen. Closing the skill also stops the web manager.

The page uses plain HTTP and anyone who can reach it on the private network can edit the library. Use it on a trusted LAN and keep port 4827 out of router port forwarding and reverse proxies. The server checks the numeric host, blocks cross-origin browser requests, and keeps file operations inside the current music library.

See [the music folder guide](music/README.md) for disk layout and cover art.

## Test

Run `node test/web-manager.js` with a current Node.js version and port 4827 available. The integration test opens the packaged skill with mocked robot APIs and uses a temporary music library. Set `JUKEBOX_NODE6` to a Node 6 executable to run the skill side on the legacy runtime.
