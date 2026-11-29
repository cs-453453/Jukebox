export const PAGE = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Jibo Jukebox</title>
<style>
  :root { color-scheme: dark; font: 16px system-ui, sans-serif; background: #17131e; color: #f6f0ff; }
  body { margin: 0 auto; max-width: 52rem; padding: 2rem 1rem; }
  h1 { margin: 0 0 .5rem; } p { line-height: 1.5; }
  form, .album { border: 1px solid #544766; background: #21182e; border-radius: .75rem; padding: 1rem; margin: 1rem 0; }
  label { display: inline-block; margin-bottom: .3rem; }
  input, button { font: inherit; padding: .45rem .65rem; border: 1px solid #857399; border-radius: .35rem; }
  input { box-sizing: border-box; max-width: 100%; background: #17131e; }
  button { background: #4a3069; color: #fff; cursor: pointer; }
  button:disabled { opacity: .55; cursor: wait; }
  .row, .actions { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
  .row { justify-content: space-between; }
  .row > :first-child { min-width: 0; overflow-wrap: anywhere; }
  h2 { font-size: 1.2rem; margin: 0; }
  ul { padding: 0; list-style: none; }
  .album > .actions { margin-top: .75rem; }
  li { border-top: 1px solid #544766; padding: .55rem 0; }
  #status { min-height: 1.5em; }
  .error { color: #ffb4bc; }
</style>
<main>
  <h1>Jibo Jukebox</h1>
  <p>Manage the music library while Jukebox is open on Jibo. Reopen the skill to refresh the robot’s menus.</p>
  <form id="create">
    <label for="album">New album</label>
    <div class="actions">
      <input id="album" required placeholder="Album or Artist/Album">
      <button>Add album</button>
    </div>
  </form>
  <p id="status" role="status" aria-live="polite"></p>
  <section id="library" aria-label="Albums"></section>
</main>
<script src="/app.js" defer></script>
</html>`;

export const SCRIPT = `'use strict';
const library = document.getElementById('library');
const statusLine = document.getElementById('status');
const albumInput = document.getElementById('album');
let busy = false;

function element(tag, content, className) {
  const item = document.createElement(tag);
  if (content) item.textContent = content;
  if (className) item.className = className;
  return item;
}

function button(label, handler) {
  const item = element('button', label);
  item.type = 'button';
  item.addEventListener('click', handler);
  return item;
}

async function request(url, options) {
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

function status(message, isError) {
  statusLine.textContent = message;
  statusLine.className = isError ? 'error' : '';
}

async function run(operation, pending, success) {
  if (busy) return;
  busy = true;
  const controls = Array.from(document.querySelectorAll('button, input'));
  controls.forEach(item => { item.disabled = true; });
  status(pending);
  try {
    render(await operation());
    status(success);
  } catch (error) {
    status(error.message, true);
  } finally {
    controls.forEach(item => { item.disabled = false; });
    busy = false;
  }
}

function command(data, success) {
  return run(() => request('/command', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Jukebox-Request': '1' },
    body: JSON.stringify(data)
  }), 'Saving…', success);
}

function upload(route, album, file) {
  return request(route, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/octet-stream',
      'X-Jukebox-Request': '1',
      'X-Jukebox-Album': encodeURIComponent(album),
      'X-Jukebox-Filename': encodeURIComponent(file.name)
    },
    body: file
  });
}

function albumCard(album) {
  const card = element('article', '', 'album');
  const heading = element('div', '', 'row');
  heading.appendChild(element('h2', album.id));
  const albumActions = element('div', '', 'actions');
  albumActions.appendChild(button('Rename album', () => {
    const oldName = album.id.split('/').pop();
    const name = prompt('Album name', oldName);
    if (name && name !== oldName) command({ action: 'renameAlbum', album: album.id, name }, 'Album renamed.');
  }));
  albumActions.appendChild(button('Delete album', () => {
    if (confirm('Delete “' + album.id + '” and all its songs and cover art?')) {
      command({ action: 'deleteAlbum', album: album.id }, 'Album deleted.');
    }
  }));
  heading.appendChild(albumActions);
  card.appendChild(heading);

  if (album.songs.length === 0) card.appendChild(element('p', 'No songs yet.'));
  const songs = element('ul');
  album.songs.forEach(song => {
    const row = element('li', '', 'row');
    row.appendChild(element('span', song));
    const actions = element('div', '', 'actions');
    actions.appendChild(button('Rename song', () => {
      const name = prompt('Song filename (keep its extension)', song);
      if (name && name !== song) command({ action: 'renameSong', album: album.id, song, name }, 'Song renamed.');
    }));
    actions.appendChild(button('Delete song', () => {
      if (confirm('Delete “' + song + '”?')) {
        command({ action: 'deleteSong', album: album.id, song }, 'Song deleted.');
      }
    }));
    row.appendChild(actions);
    songs.appendChild(row);
  });
  card.appendChild(songs);

  card.appendChild(uploadControl(album.id, '.mp3,.opus,.ogg,.oga', 'Upload song', '/upload', 'Song uploaded.'));
  card.appendChild(uploadControl(album.id, '.png,.jpg,.jpeg', 'Upload cover art', '/cover', 'Cover art saved.'));
  return card;
}

function uploadControl(album, formats, label, route, success) {
  const row = element('div', '', 'actions');
  const picker = element('input');
  picker.type = 'file';
  picker.accept = formats;
  picker.setAttribute('aria-label', label + ' for ' + album);
  row.appendChild(picker);
  row.appendChild(button(label, () => {
    const file = picker.files[0];
    if (!file) {
      status('Choose a file first.', true);
      return;
    }
    run(() => upload(route, album, file), 'Uploading ' + file.name + '…', success);
  }));
  return row;
}

function render(albums) {
  library.textContent = '';
  if (albums.length === 0) library.appendChild(element('p', 'Add an album to upload its first song.'));
  albums.forEach(album => library.appendChild(albumCard(album)));
}

document.getElementById('create').addEventListener('submit', event => {
  event.preventDefault();
  const album = albumInput.value;
  command({ action: 'createAlbum', album }, 'Album added.');
});

run(() => request('/library'), 'Loading library…', '');
`;
