# Sprite tester

A static site where artists drop in their sprites and see them in a battle scene. It draws with `../engine/battle-scene.js`, unchanged. Dropped
files stay in the artist's browser (IndexedDB); the server only hands out files.

    python3 sprite_tester/build.py      # needs ../assets and Pillow; writes sprite_tester/dist/, about 12 MB
    python3 -m http.server 8123 --bind 127.0.0.1 -d sprite_tester/dist      # to try it here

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
| `templates.py` | writes the Aseprite templates for the armies without art |
| `config.json` | the About page's handle, repository address (empty: no link) and note on sending sprites |
| `site/tester.js` | the tester page |
| `site/sprites.js` | the artist's files: checking, storing, zipping |
| `site/aseprite.js` | reads Aseprite files and makes PNG sheets of them |
| `site/theme.js` | the Theme menu (Auto, Light, Dark) on every page |

After a change to the engine or the art, the site has to be built and uploaded again.
