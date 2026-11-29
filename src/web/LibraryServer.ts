import { AUDIO_EXT, COVER_NAMES, ROBOT_MUSIC_DIR, WEB_MANAGED_MARKER } from '../models/MusicFormats';
import { PAGE, SCRIPT } from './LibraryPage';

const PORT = 4827;
const MAX_UPLOAD = 64 * 1024 * 1024;
const MAX_COVER = 8 * 1024 * 1024;
const MAX_COMMAND = 4096;

function fail (status: number, message: string): never {
  const error: any = new Error(message);
  error.status = status;
  throw error;
}

function segment (value: any): string {
  if (typeof value !== 'string' || !value.trim() || value.charAt(0) === '.' ||
      /[\/\\\x00-\x1f\x7f]/.test(value)) {
    fail(400, 'Use a name without slashes, leading dots, or control characters.');
  }
  return value;
}

function audioName (value: any): string {
  const name = segment(value);
  if (!AUDIO_EXT.test(name)) { fail(400, 'Choose an MP3, Opus, OGG, or OGA file.'); }
  return name;
}

function privateAddress (address: string): boolean {
  const parts = String(address).split('.').map(Number);
  return parts.length === 4 && (parts[0] === 127 || parts[0] === 10 ||
    (parts[0] === 192 && parts[1] === 168) ||
    (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31));
}

export default class LibraryServer {
  private fs: any;
  private path: any;
  private root: string;
  private isRobotLibrary: boolean;
  private server: any;
  private Buffer: any;
  private sockets: any[] = [];
  private uploadInProgress = false;

  constructor (req: any, directory: string) {
    this.fs = req('fs');
    this.Buffer = req('buffer').Buffer;
    this.path = req('path');
    if (!this.fs.lstatSync(directory).isDirectory()) {
      throw new Error('Music directory must be a real directory.');
    }
    this.root = this.fs.realpathSync(directory);
    this.isRobotLibrary = directory === ROBOT_MUSIC_DIR;
    this.server = req('http').createServer((request, response) => this.handle(request, response));
    this.server.maxConnections = 16;
    this.server.setTimeout(15000, socket => socket.destroy());
    this.server.on('connection', socket => {
      if (!privateAddress(socket.remoteAddress) || !privateAddress(socket.localAddress)) {
        socket.destroy();
        return;
      }
      this.sockets.push(socket);
      socket.once('close', () => {
        this.sockets = this.sockets.filter(item => item !== socket);
      });
    });
    this.server.on('error', error => console.warn('[jukebox] web manager:', error.message));
    this.server.listen(PORT, '0.0.0.0');
  }

  public close (): void {
    this.server.close(() => {});
    this.sockets.forEach(socket => socket.destroy());
  }

  private stat (file: string): any {
    try {
      return this.fs.lstatSync(file);
    } catch (error) {
      if (error.code !== 'ENOENT') { throw error; }
      return null;
    }
  }

  private available (file: string): void {
    if (this.stat(file)) { fail(409, 'That name is already in use.'); }
  }

  private requireDirectory (directory: string): string {
    const stat = this.stat(directory);
    if (!stat || !stat.isDirectory()) { fail(404, 'Album directory was not found.'); }
    return directory;
  }

  private albumParts (id: any): string[] {
    if (typeof id !== 'string') { fail(400, 'Choose an album.'); }
    const parts = id.split('/');
    if (parts.length > 2) { fail(400, 'Use Album or Artist/Album.'); }
    return parts.map(segment);
  }

  private albumPath (id: any): string {
    const parts = this.albumParts(id);
    let directory = this.root;
    for (const part of parts) {
      directory = this.requireDirectory(this.path.join(directory, part));
    }
    return directory;
  }

  private createAlbum (id: any): void {
    const parts = this.albumParts(id);
    const name = parts.pop();
    let parent = this.root;
    let madeArtist = false;
    if (parts.length) {
      parent = this.path.join(parent, parts[0]);
      if (this.stat(parent)) {
        this.requireDirectory(parent);
      } else {
        this.fs.mkdirSync(parent);
        madeArtist = true;
      }
    }
    try {
      const target = this.path.join(parent, name);
      this.available(target);
      this.fs.mkdirSync(target);
    } catch (error) {
      if (madeArtist) { this.fs.rmdirSync(parent); }
      throw error;
    }
  }

  private names (directory: string): string[] {
    return this.fs.readdirSync(directory).filter(name =>
      name.trim() && !/^[.]|[\\\x00-\x1f\x7f]/.test(name)
    ).sort((a, b) => a.localeCompare(b));
  }

  private songs (directory: string, names: string[]): string[] {
    return names.filter(name => {
      const stat = AUDIO_EXT.test(name) && this.stat(this.path.join(directory, name));
      return stat && stat.isFile();
    });
  }

  private catalog (): any[] {
    const albums = [];
    for (const name of this.names(this.root)) {
      const directory = this.path.join(this.root, name);
      const stat = this.stat(directory);
      if (!stat || !stat.isDirectory()) { continue; }
      const entries = this.names(directory);
      const songs = this.songs(directory, entries);
      let nested = false;
      for (const child of entries) {
        const album = this.path.join(directory, child);
        const childStat = this.stat(album);
        if (childStat && childStat.isDirectory()) {
          nested = true;
          albums.push({ id: name + '/' + child, songs: this.songs(album, this.names(album)) });
        }
      }
      if (!nested || songs.length) { albums.push({ id: name, songs }); }
    }
    return albums.sort((a, b) => a.id.localeCompare(b.id));
  }

  private command (data: any): void {
    if (!data || typeof data !== 'object') { fail(400, 'Invalid library command.'); }
    if (this.uploadInProgress) { fail(409, 'Wait for the upload to finish.'); }
    if (data.action === 'createAlbum') {
      this.createAlbum(data.album);
      return;
    }
    const album = this.albumPath(data.album);
    if (data.action === 'renameAlbum') {
      if (this.fs.readdirSync(album).some(name => {
        const item = this.stat(this.path.join(album, name));
        return item && item.isDirectory();
      })) {
        fail(409, 'Rename the nested albums first or move them on Jibo.');
      }
      const target = this.path.join(this.path.dirname(album), segment(data.name));
      this.available(target);
      this.fs.renameSync(album, target);
      return;
    }
    if (data.action === 'deleteAlbum') {
      this.deleteAlbum(album);
      return;
    }
    const song = this.path.join(album, audioName(data.song));
    const stat = this.stat(song);
    if (!stat || !stat.isFile()) { fail(404, 'Song was not found.'); }
    if (data.action === 'deleteSong') {
      this.keepEmptyLibrary();
      this.fs.unlinkSync(song);
    } else if (data.action === 'renameSong') {
      const name = audioName(data.name);
      if (this.path.extname(song).toLowerCase() !== this.path.extname(name).toLowerCase()) {
        fail(400, 'Keep the original file extension.');
      }
      const target = this.path.join(album, name);
      this.available(target);
      this.fs.renameSync(song, target);
    } else {
      fail(400, 'Unknown library command.');
    }
  }

  private deleteAlbum (album: string): void {
    const names: string[] = this.fs.readdirSync(album);
    for (const name of names) {
      const stat = this.stat(this.path.join(album, name));
      if (!stat || !stat.isFile() ||
          (!AUDIO_EXT.test(name) && COVER_NAMES.indexOf(name.toLowerCase()) === -1)) {
        fail(409, 'This folder contains other files or albums. Remove them on Jibo first.');
      }
    }
    this.keepEmptyLibrary();
    const trash = this.fs.mkdtempSync(this.path.join(this.root, '.jukebox-delete-'));
    const moved = this.path.join(trash, 'album');
    try {
      this.fs.renameSync(album, moved);
    } catch (error) {
      this.fs.rmdirSync(trash);
      throw error;
    }
    try {
      names.forEach(name => this.fs.unlinkSync(this.path.join(moved, name)));
      this.fs.rmdirSync(moved);
      this.fs.rmdirSync(trash);
    } catch (error) {
      console.warn('[jukebox] could not clean up deleted album:', trash, error.message);
    }
  }

  // Keep a deliberately emptied Knowledge library from re-importing bundled music.
  private keepEmptyLibrary (): void {
    if (!this.isRobotLibrary) { return; }
    try {
      this.fs.writeFileSync(this.path.join(this.root, WEB_MANAGED_MARKER), '', { flag: 'wx' });
    } catch (error) {
      if (error.code !== 'EEXIST') { throw error; }
    }
  }

  private send (response: any, status: number, type: string, body: string): void {
    if (response.finished || response.destroyed) { return; }
    response.writeHead(status, {
      'Content-Type': type + '; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'no-referrer',
      'Connection': 'close'
    });
    response.end(body);
  }

  private json (response: any, status: number, body: any): void {
    this.send(response, status, 'application/json', JSON.stringify(body));
  }

  private error (response: any, error: any): void {
    if (!error.status) { console.warn('[jukebox] web manager:', error.message); }
    const diskFull = error.code === 'ENOSPC';
    const longName = error.code === 'ENAMETOOLONG';
    this.json(response, error.status || (diskFull ? 507 : longName ? 400 : 500), {
      error: error.status ? error.message : diskFull ? 'Jibo is out of disk space.' :
        longName ? 'The file or folder name is too long.' : 'The library operation failed.'
    });
  }

  private handle (request: any, response: any): void {
    try {
      const socket = request.socket;
      const host = socket.localAddress + ':' + PORT;
      const origin = 'http://' + host;
      const isPage = request.method === 'GET' && request.url === '/';
      if (request.headers.host !== host ||
          (request.headers.origin && request.headers.origin !== origin) ||
          (!isPage && request.headers['sec-fetch-site'] && ['same-origin', 'none'].indexOf(request.headers['sec-fetch-site']) === -1)) {
        fail(403, 'Open the manager using Jibo’s private IPv4 address.');
      }
      if (isPage) {
        this.send(response, 200, 'text/html', PAGE);
      } else if (request.method === 'GET' && request.url === '/app.js') {
        this.send(response, 200, 'application/javascript', SCRIPT);
      } else if (request.method === 'GET' && request.url === '/library') {
        this.checkRoot();
        this.json(response, 200, this.catalog());
      } else if (request.method === 'POST' && request.headers['x-jukebox-request'] === '1') {
        if (request.url === '/command' && request.headers['content-type'] === 'application/json') {
          this.readCommand(request, response);
        } else if ((request.url === '/upload' || request.url === '/cover') &&
            request.headers['content-type'] === 'application/octet-stream') {
          this.upload(request, response, request.url === '/cover');
        } else {
          fail(404, 'Page was not found.');
        }
      } else {
        fail(404, 'Page was not found.');
      }
    } catch (error) {
      this.error(response, error);
    }
  }

  private checkRoot (): void {
    this.requireDirectory(this.root);
    if (this.fs.realpathSync(this.root) !== this.root) { fail(409, 'Music directory changed.'); }
  }

  private length (request: any, limit: number): number {
    const header = request.headers['content-length'];
    const size = Number(header);
    if (!header || !/^\d+$/.test(header) || !size || request.headers['transfer-encoding']) {
      fail(411, 'A nonempty body with a content length is required.');
    }
    if (size > limit) { fail(413, 'The request exceeds the size limit.'); }
    return size;
  }

  private readCommand (request: any, response: any): void {
    this.length(request, MAX_COMMAND);
    let body = '';
    request.on('error', () => response.destroy());
    request.setEncoding('utf8');
    request.on('data', chunk => { body += chunk; });
    request.on('end', () => {
      try {
        let data: any;
        try { data = JSON.parse(body); } catch (error) { fail(400, 'Invalid JSON.'); }
        this.checkRoot();
        this.command(data);
        this.json(response, 200, this.catalog());
      } catch (error) {
        this.error(response, error);
      }
    });
  }

  private upload (request: any, response: any, cover: boolean): void {
    const size = this.length(request, cover ? MAX_COVER : MAX_UPLOAD);
    this.checkRoot();
    if (this.uploadInProgress) { fail(409, 'Another upload is in progress.'); }
    let id: string;
    let name: string;
    try {
      id = decodeURIComponent(request.headers['x-jukebox-album'] || '');
      name = decodeURIComponent(request.headers['x-jukebox-filename'] || '');
    } catch (error) {
      fail(400, 'Invalid upload name.');
    }
    const album = this.albumPath(id);
    const filename = cover ? this.coverName(name) : audioName(name);
    const target = this.path.join(album, filename);
    if (!cover) { this.available(target); }
    const temp = this.fs.mkdtempSync(this.path.join(this.root, '.jukebox-upload-'));
    const file = this.path.join(temp, 'upload');
    let fd: number;
    try {
      fd = this.fs.openSync(file, 'wx+', 0o644);
    } catch (error) {
      this.fs.rmdirSync(temp);
      throw error;
    }
    this.uploadInProgress = true;
    let received = 0;
    let active = true;
    const timer = setTimeout(() => request.socket.destroy(), 180000);
    const cleanup = () => {
      if (!active) { return; }
      active = false;
      clearTimeout(timer);
      this.uploadInProgress = false;
      try {
        this.fs.closeSync(fd);
        if (this.stat(file)) { this.fs.unlinkSync(file); }
        this.fs.rmdirSync(temp);
      } catch (error) {
        console.warn('[jukebox] could not clean up upload:', error.message);
      }
    };
    request.on('aborted', cleanup);
    request.on('error', cleanup);
    response.on('close', cleanup);
    request.on('data', chunk => {
      if (!active) { return; }
      try {
        received += chunk.length;
        if (received > size) { fail(400, 'Upload length changed.'); }
        let offset = 0;
        while (offset < chunk.length) {
          const written = this.fs.writeSync(fd, chunk, offset, chunk.length - offset, null);
          if (!written) { throw new Error('Could not write upload.'); }
          offset += written;
        }
      } catch (error) {
        cleanup();
        this.error(response, error);
      }
    });
    request.on('end', () => {
      if (!active) { return; }
      try {
        const valid = cover ? this.coverHeader(fd, filename, size) : this.audioHeader(fd, name);
        if (received !== size || !valid) {
          fail(415, cover ? 'Choose a valid PNG or JPEG image.' : 'The file does not look like supported audio.');
        }
        this.checkRoot();
        this.albumPath(id);
        if (cover) {
          this.publishCover(album, filename, temp, file);
        } else {
          this.available(target);
          this.fs.linkSync(file, target);
        }
        this.json(response, 201, this.catalog());
      } catch (error) {
        this.error(response, error);
      } finally {
        cleanup();
      }
    });
  }

  private coverName (value: string): string {
    const name = segment(value);
    if (/\.png$/i.test(name)) { return 'cover.png'; }
    if (/\.jpe?g$/i.test(name)) { return 'cover.jpg'; }
    return fail(400, 'Choose a PNG or JPEG cover image.');
  }

  private coverHeader (fd: number, name: string, size: number): boolean {
    const head = this.Buffer.alloc(24);
    if (this.fs.readSync(fd, head, 0, head.length, 0) !== head.length) { return false; }
    if (name === 'cover.png') {
      const tail = this.Buffer.alloc(12);
      return head.toString('hex', 0, 16) === '89504e470d0a1a0a0000000d49484452' &&
        head.readUInt32BE(16) > 0 && head.readUInt32BE(20) > 0 &&
        this.fs.readSync(fd, tail, 0, tail.length, size - tail.length) === tail.length &&
        tail.toString('hex') === '0000000049454e44ae426082';
    }
    const tail = this.Buffer.alloc(2);
    return head.toString('hex', 0, 3) === 'ffd8ff' &&
      this.fs.readSync(fd, tail, 0, tail.length, size - tail.length) === tail.length &&
      tail.toString('hex') === 'ffd9';
  }

  private publishCover (album: string, filename: string, temp: string, file: string): void {
    const priority = COVER_NAMES.indexOf(filename);
    const backups: { source: string; backup: string }[] = [];
    // Matching names can differ in case on existing albums.
    const names: string[] = this.fs.readdirSync(album);
    const matching = names.filter(name => COVER_NAMES.indexOf(name.toLowerCase()) === priority);
    const target = this.path.join(album, matching[0] || filename);
    const superseded = names.filter(name => {
      const rank = COVER_NAMES.indexOf(name.toLowerCase());
      return rank >= 0 && (rank < priority || (rank === priority && name !== matching[0]));
    });
    const current = this.stat(target);
    if (current && !current.isFile()) { fail(409, 'The cover path is not a regular file.'); }
    for (const name of superseded) {
      const stat = this.stat(this.path.join(album, name));
      if (!stat || !stat.isFile()) { fail(409, 'The cover path is not a regular file.'); }
    }
    try {
      for (const name of superseded) {
        const source = this.path.join(album, name);
        const backup = this.path.join(temp, 'previous-' + backups.length);
        this.fs.renameSync(source, backup);
        backups.push({ source, backup });
      }
      this.fs.renameSync(file, target);
    } catch (error) {
      backups.reverse().forEach(item => this.fs.renameSync(item.backup, item.source));
      throw error;
    }
    backups.forEach(item => this.fs.unlinkSync(item.backup));
  }

  private audioHeader (fd: number, name: string): boolean {
    const buffer = this.Buffer.alloc(10);
    const bytes = this.fs.readSync(fd, buffer, 0, buffer.length, 0);
    if (/\.mp3$/i.test(name)) {
      return (bytes === 10 && buffer.toString('ascii', 0, 3) === 'ID3') ||
        (bytes >= 4 && buffer[0] === 255 && (buffer[1] & 0xe6) === 0xe2 &&
          (buffer[2] & 0xf0) !== 0xf0 && (buffer[2] & 0x0c) !== 0x0c);
    }
    return bytes === 10 && buffer.toString('ascii', 0, 4) === 'OggS' && buffer[4] === 0;
  }

}
