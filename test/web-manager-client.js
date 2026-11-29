const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { fork } = require('child_process');

module.exports = async function (entry) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'jukebox-test-'));
  const root = path.join(temp, 'music');
  fs.mkdirSync(root);
  const outside = path.join(temp, 'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'outside.mp3'), 'untouched');
  fs.symlinkSync(outside, path.join(root, 'Outside'));
  const mp3 = fs.readFileSync(path.join(__dirname, '../music/MIDI-96/PASSPORT/PASSPORT.mp3'));

  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jH0kAAAAASUVORK5CYII=', 'base64');
  const jpeg = fs.readFileSync(path.join(__dirname, '../music/MIDI-96/PASSPORT/cover.jpg'));

  const host = process.env.JUKEBOX_TEST_HOST || '127.0.0.1';
  const port = 4827;
  const message = child => new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error('Skill did not respond')), 5000);
    const onError = error => {
      clearTimeout(timeout);
      reject(error);
    };
    child.once('error', onError);
    child.once('message', data => {
      clearTimeout(timeout);
      child.removeListener('error', onError);
      resolve(data);
    });
  });
  const executable = process.env.JUKEBOX_NODE6 || process.execPath;
  const child = fork(entry, ['serve'], { cwd: temp, execPath: path.resolve(executable) });

  const request = (url, { method = 'GET', headers = {}, body } = {}) =>
    new Promise((resolve, reject) => {
      const req = http.request({ host, port, path: url, method, headers }, res => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', chunk => { text += chunk; });
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
        res.on('error', reject);
      });
      req.on('error', reject);
      req.setTimeout(5000, () => req.destroy(Error('HTTP timeout')));
      req.end(body);
    });

  const command = (action, album, data = {}, headers = {}) => {
    const body = JSON.stringify({ action, album, ...data });
    return request('/command', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body),
        'X-Jukebox-Request': '1', ...headers
      },
      body
    });
  };
  const album = 'Artist/Álbum & test';
  const uploadHeaders = (name, size, id = album) => ({
    'Content-Type': 'application/octet-stream', 'Content-Length': size,
    'X-Jukebox-Request': '1', 'X-Jukebox-Album': encodeURIComponent(id),
    'X-Jukebox-Filename': encodeURIComponent(name)
  });
  const upload = (name, data, id) => request('/upload', {
    method: 'POST', headers: uploadHeaders(name, data.length, id), body: data
  });

  const cover = (name, data, id) => request('/cover', {
    method: 'POST', headers: uploadHeaders(name, data.length, id), body: data
  });

  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  async function until (predicate) {
    for (let attempt = 0; attempt < 50; attempt++) {
      if (predicate()) { return; }
      await delay(20);
    }
    throw Error('Timed out waiting for upload state');
  }

  async function readyPage () {
    // The native menu can render before Node finishes binding the HTTP socket.
    for (let attempt = 0; ; attempt++) {
      try {
        return await request('/');
      } catch (error) {
        if (error.code !== 'ECONNREFUSED' || attempt === 49) { throw error; }
        await delay(20);
      }
    }
  }

  try {
    const { node } = await message(child);
    child.send('open');
    assert.deepStrictEqual((await message(child)).albums, []);
    const page = await readyPage();
    assert.strictEqual(page.status, 200);
    assert.match(page.text, /Jibo Jukebox/);
    assert.match(page.headers['content-security-policy'], /frame-ancestors 'none'/);
    assert.strictEqual((await request('/app.js')).status, 200);
    assert.deepStrictEqual(JSON.parse((await request('/library')).text), []);
    assert.strictEqual((await request('/library', { headers: { Host: 'elsewhere.example:4827' } })).status, 403);
    assert.strictEqual((await command('createAlbum', 'Reject', {}, { Origin: 'http://elsewhere.example' })).status, 403);
    assert.strictEqual((await command('createAlbum', 'Reject', {}, { 'X-Jukebox-Request': '0' })).status, 404);
    assert.strictEqual((await command('createAlbum', '../Escape')).status, 400);
    assert.strictEqual((await command('createAlbum', 'Outside/Escape')).status, 404);

    assert.strictEqual((await command('createAlbum', 'Reject', {}, { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
    assert.strictEqual((await command('createAlbum', album, {}, { Origin: 'http://' + host + ':' + port })).status, 200);
    assert.strictEqual((await command('createAlbum', album)).status, 409);
    assert.strictEqual((await upload('hello.mp3', Buffer.from('wrong file'))).status, 415);
    assert.strictEqual((await upload('../escape.mp3', mp3)).status, 400);
    assert.strictEqual((await upload('cover.jpg', mp3)).status, 400);
    assert.strictEqual((await upload('song.mp3', mp3, 'Outside')).status, 404);
    assert.strictEqual((await request('/upload', { method: 'POST', headers: uploadHeaders('huge.mp3', 67108865) })).status, 413);

    const partial = http.request({ host, port, path: '/upload', method: 'POST', headers: uploadHeaders('partial.mp3', 10000) });
    partial.on('error', () => {});
    partial.write(mp3.slice(0, 300));
    const hasPartial = () => fs.readdirSync(root).some(name => name.startsWith('.jukebox-upload-'));
    await until(hasPartial);
    assert.strictEqual((await command('deleteAlbum', album)).status, 409);
    partial.destroy();
    await until(() => !hasPartial());
    assert.strictEqual(fs.existsSync(path.join(root, album, 'partial.mp3')), false);

    assert.strictEqual((await upload('Track #1.mp3', mp3)).status, 201);
    assert.deepStrictEqual(fs.readFileSync(path.join(root, album, 'Track #1.mp3')), mp3);
    assert.strictEqual((await upload('Track #1.mp3', mp3)).status, 409);
    fs.symlinkSync(path.join(outside, 'outside.mp3'), path.join(root, album, 'link.mp3'));
    assert.strictEqual((await command('deleteSong', album, { song: 'link.mp3' })).status, 404);
    assert.strictEqual((await command('deleteAlbum', album)).status, 409);
    fs.unlinkSync(path.join(root, album, 'link.mp3'));
    assert.strictEqual((await command('renameSong', album, { song: 'Track #1.mp3', name: 'Renamed.mp3' })).status, 200);
    assert.strictEqual((await command('renameAlbum', album, { name: 'New' })).status, 200);
    assert.deepStrictEqual(JSON.parse((await request('/library')).text), [{ id: 'Artist/New', songs: ['Renamed.mp3'] }]);

    const renamed = 'Artist/New';
    const coverPath = name => path.join(root, renamed, name);
    assert.strictEqual((await cover('art.png', png, 'Outside')).status, 404);
    assert.strictEqual((await cover('../art.png', png, renamed)).status, 400);
    assert.strictEqual((await cover('art.svg', png, renamed)).status, 400);
    assert.strictEqual((await request('/cover', { method: 'POST', headers: uploadHeaders('art.png', 8388609, renamed) })).status, 413);
    assert.strictEqual((await cover('art.PNG', png, renamed)).status, 201);
    assert.deepStrictEqual(fs.readFileSync(coverPath('cover.png')), png);
    assert.strictEqual((await cover('fake.jpeg', png, renamed)).status, 415);
    assert.deepStrictEqual(fs.readFileSync(coverPath('cover.png')), png);
    fs.symlinkSync(path.join(outside, 'outside.mp3'), coverPath('cover.jpg'));
    assert.strictEqual((await cover('art.jpeg', jpeg, renamed)).status, 409);
    assert.deepStrictEqual(fs.readFileSync(coverPath('cover.png')), png);
    fs.unlinkSync(coverPath('cover.jpg'));
    assert.strictEqual((await cover('art.jpeg', jpeg, renamed)).status, 201);
    assert.strictEqual(fs.existsSync(coverPath('cover.png')), false);
    assert.deepStrictEqual(fs.readFileSync(coverPath('cover.jpg')), jpeg);

    child.send('close');
    assert.strictEqual((await message(child)).closed, true);
    await assert.rejects(request('/'), { code: 'ECONNREFUSED' });
    child.send('open');
    const reopened = await message(child);
    await readyPage();
    assert.deepStrictEqual(reopened.albums, ['Artist — New']);
    assert.match(reopened.titleStyle, /top:324px;.*height:60px;line-height:30px/);
    assert.match(reopened.thumbnail.src, /\/Artist\/New\/cover\.jpg$/);
    assert.strictEqual(reopened.thumbnail.width, 300);
    assert.strictEqual(reopened.thumbnail.height, 300);
    assert.match(reopened.thumbnail.style, /object-fit:contain/);
    child.send('selectAlbum');
    assert.strictEqual((await message(child)).trackMenu, 'jukeboxTracks');
    assert.strictEqual((await command('deleteSong', 'Artist/New', { song: 'Renamed.mp3' })).status, 200);
    assert.strictEqual((await command('deleteAlbum', 'Artist/New')).status, 200);
    assert.strictEqual(fs.existsSync(path.join(root, 'Artist/New')), false);
    assert.strictEqual(fs.readFileSync(path.join(outside, 'outside.mp3'), 'utf8'), 'untouched');
    assert.deepStrictEqual(fs.readdirSync(root).filter(name => name.startsWith('.jukebox-')), []);
    console.log('Web manager integration passed on ' + node + ' via ' + host + ':' + port);
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  } finally {
    child.kill();
    fs.rmSync(temp, { recursive: true, force: true });
  }
};
