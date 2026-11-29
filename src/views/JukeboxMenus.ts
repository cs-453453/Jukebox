import jibo = require('jibo');
import { Album } from '../models/MusicLibrary';

/** Main-menu Jukebox tile colors. */
const COLORS: [string, string] = ['0x8A2BE2', '0x3B1266'];
// Keep local image URLs out of native MenuView.
const COVER_SIZE = 300;
const DEFAULT_ICON = 'jibo://resources/actionIcons/play.png';

export type AlbumPressHandler = (albumId: string) => void;
export type TrackPressHandler = (albumId: string, trackIndex: number) => void;
export type NowPlayingHandler = () => void;

/**
 * Album buttons use bounded DOM images. Track buttons use the native MenuView.
 */
export default class JukeboxMenus {

  private albumView: HTMLDivElement = null;
  private trackView: any = null;
  private onTrackPress: TrackPressHandler = null;
  private onNowPlaying: NowPlayingHandler = null;

  public showAlbums (albums: Album[], onPress: AlbumPressHandler): void {
    this.hideAlbums();
    this.clearListeners(this.trackView);
    const root = document.createElement('div');
    root.id = 'jukebox-albums';
    root.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;overflow:hidden;' +
      'box-sizing:border-box;z-index:80000;background:#1a1227;color:#fff;text-align:center;' +
      'font:28px sans-serif;padding:45px 24px;';
    if (!document.getElementById('face')) {
      root.style.position = 'fixed';
    }

    const title = document.createElement('h1');
    title.textContent = albums.length ? 'Albums' : 'No albums found';
    root.appendChild(title);

    const row = document.createElement('div');
    row.style.cssText = 'display:flex;justify-content:center;align-items:stretch;';
    root.appendChild(row);

    let page = 0;
    const pageSize = 3;
    const pages = Math.ceil(albums.length / pageSize);
    const previous = this.albumButton('Previous', () => { page--; render(); });
    const next = this.albumButton('Next', () => { page++; render(); });
    if (pages > 1) {
      root.appendChild(previous);
      root.appendChild(next);
    }

    const render = () => {
      row.textContent = '';
      const start = page * pageSize;
      albums.slice(start, start + pageSize).forEach(album => {
        const tile = this.albumButton('', () => onPress(album.id));
        tile.style.cssText += 'position:relative;width:28%;height:405px;overflow:hidden;';
        const art = document.createElement('span');
        art.style.cssText = 'display:block;position:absolute;top:12px;left:50%;transform:translateX(-50%);' +
          'width:' + COVER_SIZE + 'px;height:' + COVER_SIZE + 'px;max-width:calc(100% - 24px);' +
          'overflow:hidden;background:#39244e;line-height:' + COVER_SIZE + 'px;';
        const placeholder = document.createElement('span');
        placeholder.textContent = '♫';
        placeholder.setAttribute('aria-hidden', 'true');
        art.appendChild(placeholder);
        if (album.coverUrl) {
          const image = document.createElement('img');
          image.alt = '';
          image.width = COVER_SIZE;
          image.height = COVER_SIZE;
          image.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;' +
            'object-fit:contain;pointer-events:none;background:#39244e;';
          image.onerror = () => { image.style.display = 'none'; };
          image.src = album.coverUrl;
          art.appendChild(image);
        }
        tile.appendChild(art);
        const label = document.createElement('span');
        label.textContent = album.title;
        label.style.cssText = 'position:absolute;top:' + (COVER_SIZE + 24) + 'px;left:12px;right:12px;' +
          'height:60px;line-height:30px;overflow:hidden;word-wrap:break-word;color:#fff;';
        tile.setAttribute('aria-label', album.title);
        tile.appendChild(label);
        row.appendChild(tile);
      });
      previous.disabled = page === 0;
      next.disabled = page + 1 >= pages;
    };

    render();
    (document.getElementById('face') || document.body || document.documentElement).appendChild(root);
    this.albumView = root;
  }

  public hideAlbums (): void {
    if (this.albumView && this.albumView.parentNode) {
      this.albumView.parentNode.removeChild(this.albumView);
    }
    this.albumView = null;
  }

  private albumButton (label: string, onPress: () => void): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.style.cssText = 'margin:12px;padding:12px 20px;border:1px solid #9b70c4;border-radius:18px;' +
      'background:#3b1266;color:#fff;font:inherit;';
    button.addEventListener('click', onPress);
    return button;
  }

  public showTracks (
    album: Album,
    onPress: TrackPressHandler,
    opts?: { nowPlaying?: boolean; onNowPlaying?: NowPlayingHandler },
    done?: () => void
  ): void {
    this.hideAlbums();
    this.onTrackPress = onPress;
    this.onNowPlaying = opts && opts.onNowPlaying ? opts.onNowPlaying : null;
    this.clearListeners(this.trackView);

    const list: any[] = [];
    if (opts && opts.nowPlaying) {
      list.push({
        id: 'nowPlaying',
        label: 'Now playing',
        iconSrc: DEFAULT_ICON,
        colors: ['0xe8723a', '0x8a3a12'],
        action: {
          type: 'event',
          data: {
            event: 'pressed',
            intent: 'nowPlaying'
          }
        }
      });
    }

    for (let i = 0; i < album.tracks.length; i++) {
      const track = album.tracks[i];
      list.push({
        id: 'track_' + i,
        label: track.title,
        iconSrc: DEFAULT_ICON,
        action: {
          type: 'event',
          data: {
            event: 'pressed',
            intent: 'track|' + album.id + '|' + i,
            albumId: album.id,
            trackIndex: i
          }
        }
      });
    }

    const config = {
      viewConfig: {
        type: 'MenuView',
        id: 'jukeboxTracks',
        title: album.albumTitle || album.title,
        dynamic: true,
        ignoreSwipeDown: true,
        elementsPerPage: 3,
        listDefault: {
          menuButtonType: 'ActionBigButton',
          colors: COLORS
        },
        list
      }
    };

    this.replaceWith(config, (view) => {
      this.trackView = view;
      const handle = (e: any) => {
        if (!e) { return; }
        const intent = String(e.intent || (e.data && e.data.intent) || '');
        if (intent === 'nowPlaying') {
          if (this.onNowPlaying) { this.onNowPlaying(); }
          return;
        }
        if (!this.onTrackPress) { return; }
        const parsed = JukeboxMenus.trackFromEvent(e, album.id);
        if (!parsed) { return; }
        this.onTrackPress(parsed.albumId, parsed.trackIndex);
      };
      view.on('pressed', handle);
      view.on('press', handle);
      if (done) { done(); }
    });
  }

  public cleanup (done?: () => void): void {
    this.hideAlbums();
    this.clearListeners(this.trackView);
    this.trackView = null;
    this.onTrackPress = null;
    this.onNowPlaying = null;
    try {
      jibo.face.views.changeView(
        { removeAll: true, leaveEmpty: true },
        () => { if (done) { done(); } },
        () => { if (done) { done(); } }
      );
    } catch (err) {
      console.warn('[jukebox] menu cleanup failed', err);
      if (done) { done(); }
    }
  }

  private static trackFromEvent (
    e: any,
    fallbackAlbumId: string
  ): { albumId: string; trackIndex: number } {
    let albumId = e.albumId != null ? String(e.albumId)
      : (e.data && e.data.albumId != null ? String(e.data.albumId) : null);
    let trackIndex: any = e.trackIndex != null ? e.trackIndex
      : (e.data && e.data.trackIndex != null ? e.data.trackIndex : null);

    const intent = String(e.intent || (e.data && e.data.intent) || '');
    if (intent.indexOf('track|') === 0) {
      const parts = intent.split('|');
      // track|<albumId>|<index> — albumId may contain '/'
      if (parts.length >= 3) {
        trackIndex = parts[parts.length - 1];
        albumId = parts.slice(1, -1).join('|');
      }
    }

    if (albumId == null) { albumId = fallbackAlbumId; }
    const idx = typeof trackIndex === 'number' ? trackIndex : parseInt(String(trackIndex), 10);
    if (albumId == null || isNaN(idx)) { return null; }
    return { albumId, trackIndex: idx };
  }

  private replaceWith (config: any, onReady: (view: any) => void): void {
    const open = () => {
      try {
        const view = jibo.face.views.createView('MenuView', config, true);
        jibo.face.views.changeView(
          { addView: view },
          null,
          (err: any) => {
            console.error('[jukebox] changeView failed:', err);
          },
          (readyView: any) => {
            onReady(readyView || view);
          }
        );
      } catch (err) {
        console.error('[jukebox] createView MenuView failed:', err);
      }
    };

    try {
      if (jibo.face.views.currentView) {
        jibo.face.views.changeView(
          { removeAll: true, leaveEmpty: true },
          () => { open(); },
          () => { open(); }
        );
      } else {
        open();
      }
    } catch (err) {
      console.warn('[jukebox] replaceWith remove failed, opening anyway', err);
      open();
    }
  }

  private clearListeners (view: any): void {
    if (!view || typeof view.removeAllListeners !== 'function') { return; }
    try {
      view.removeAllListeners('pressed');
      view.removeAllListeners('press');
    } catch (e) { /* no-op */ }
  }
}
