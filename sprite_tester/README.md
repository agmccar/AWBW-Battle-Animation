# Sprite tester

A static site where artists drop in their sprites and see them in a battle scene. It draws with `../engine/battle-scene.js`, unchanged. Dropped
files stay in the artist's browser (IndexedDB); the server only hands out files.

It also hosts the art for both userscripts, battle and power animation. One address works as the Remote URL in each: `https://<site>/art/`
(the downloads page shows it). It has to be HTTPS, and the server has to send the `Access-Control-Allow-Origin` header, as in the nginx sample.

    python3 sprite_tester/build.py      # needs assets/, ../power_animation/assets/ and Pillow; writes sprite_tester/dist/, about 13 MB
    python3 -m http.server 8123 --bind 127.0.0.1 -d sprite_tester/dist      # to try it here (without the Remote URL: no such header)

To try it with nginx and the sample config, from the repository's root, at http://localhost:8080 (Ctrl+C stops it):

    docker run --rm -p 127.0.0.1:8080:80 \
      -v "$PWD/sprite_tester/dist:/var/www/sprite_tester:ro" \
      -v "$PWD/sprite_tester/nginx.conf.example:/etc/nginx/conf.d/default.conf:ro" \
      nginx:alpine

`build.py` makes a new `dist/`, so restart the container after a build.

`dist/` is the whole site: its contents go in the web server's folder. It holds game art, so it is gitignored. `nginx.conf.example` is a sample
for a site of its own or a subfolder.

| File | What |
|---|---|
| `build.py` | copies pages, engine and art, makes the zips, the downloads page and the art guide |
| `sheets.py` | what each cell of each image shows, and the names of armies and units. The build stops if an image isn't in it |
| `templates.py` | writes the Aseprite templates for the sheets an army does not have yet |
| `site/about.html` | the About page and art guide, with the handle, the note on sending sprites and a place for the repository's address |
| `site/tester.js` | the tester page |
| `site/sprites.js` | the artist's files: checking, storing, zipping |
| `site/armies.js` | the artist's settings for an army (effect positions, rocket): storing, reading and writing armies.json |
| `site/aseprite.js` | reads Aseprite files and makes PNG sheets of them |
| `site/gif.js` | writes the GIF for "Download GIF" |
| `site/address.js` | shows the Remote URL on the downloads page |
| `site/theme.js` | the Theme menu (Auto, Light, Dark) on every page |

An artist's `my_sprites.zip` can hold an `armies.json` with the effect positions and rockets they set. `python3 tools/merge_armies.py my_sprites.zip` adds them to
`engine/armies.json`, which the build copies to `art/`. The images in the zip still go into `assets/` by hand.

After a change to the engine or to the art of either script, the site has to be built and uploaded again.
