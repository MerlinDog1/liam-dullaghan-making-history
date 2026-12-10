/* Native media playback is intentional: do not connect this audio element to Web Audio.
   On iOS that can break background/lock-screen playback. Web Audio is clicker-only. */
(() => {
  'use strict';
  const $ = (selector, root = document) => root.querySelector(selector);
  const ipod = $('#ipod'), audio = $('#audio'), screen = $('#screen'), views = $('#views');
  const wheel = $('#wheel'), announcement = $('#announcement');
  const LIBRARY_URL = new URL('../music/library.json', location.href);
  const STORAGE_KEY = 'making-history-player-v1';
  const VERSION = '1.0';
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const compare = (a, b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
  const time = value => { const n = Math.max(0, Math.floor(Number(value) || 0)); return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`; };
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {}; } catch { /* Private browsing may disable storage. */ }
  const state = {
    library: null, tracks: [], albums: new Map(), byId: new Map(), queue: [], queueIndex: 0,
    track: null, view: { kind: 'root', title: 'iPod', selected: 0, offset: 0 }, history: [],
    nowMode: 'art', shuffle: false, repeat: 'Off', backlight: '30 seconds',
    finish: ['white', 'black', 'silver'].includes(saved.theme?.finish) ? saved.theme.finish : 'white',
    display: saved.theme?.display === 'og' ? 'og' : 'color', clicker: saved.clicker !== false,
    photo: 0, slideshow: false, asleep: false, pendingSeek: null, lyrics: new Map()
  };
  let items = [], currentPage = views.firstElementChild, idleTimer, toastTimer, scrollTimer, volumeTimer, slideshowTimer;
  let tickContext, tickBuffer, lastTick = 0, lastSaved = 0, lastPositionUpdate = 0, lyricsRequest = 0;
  let gesture = null, rotationFrame = 0, pendingRotation = 0, pendingFast = false;
  let holdTimer = 0, seekTimer = 0, suppressClickUntil = 0;
  applyTheme();

  function albumFor(track = state.track) { return state.albums.get(track?.album); }
  function asset(path, type) {
    if (!path) return '';
    const base = state.library?.[`${type}Base`];
    const root = base ? new URL(base.endsWith('/') ? base : `${base}/`, LIBRARY_URL) : LIBRARY_URL;
    return new URL(path, root).href;
  }
  function cover(track = state.track, large = false) {
    const album = albumFor(track) || state.library?.albums?.[0];
    return asset(large ? album?.art : (album?.artSmall || album?.art), 'art') || new URL('../assets/album-square.jpg', location.href).href;
  }
  function persist() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        theme: { finish: state.finish, display: state.display }, clicker: state.clicker,
        lastTrack: state.track?.id || null, position: Number.isFinite(audio.currentTime) ? audio.currentTime : 0
      }));
    } catch { /* Playback also works with storage blocked. */ }
  }
  function emitState() {
    window.dispatchEvent(new CustomEvent('ipod:state', { detail: {
      playing: !!state.track && !audio.paused && !audio.ended,
      track: state.track ? { ...state.track } : null, position: audio.currentTime || 0
    } }));
  }
  function applyTheme() { ipod.dataset.finish = state.finish; ipod.dataset.screen = state.display; }
  function wake() {
    const wasAsleep = state.asleep;
    state.asleep = false;
    ipod.classList.remove('is-asleep', 'is-dim');
    clearTimeout(idleTimer);
    if (state.backlight !== 'Always on') idleTimer = setTimeout(() => ipod.classList.add('is-dim'), 30000);
    return wasAsleep;
  }
  function sleep() {
    audio.pause();
    $('#demo-video')?.pause();
    state.asleep = true;
    clearTimeout(idleTimer);
    ipod.classList.add('is-asleep');
    persist();
  }
  function unlock() {
    if (!state.clicker) return;
    try {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return;
      if (!tickContext) {
        tickContext = new AudioContext();
        tickBuffer = tickContext.createBuffer(1, Math.floor(tickContext.sampleRate * .012), tickContext.sampleRate);
        const data = tickBuffer.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (tickContext.sampleRate * .0016));
      }
      if (tickContext.state === 'suspended') tickContext.resume().catch(() => {});
    } catch { /* Sound feedback is optional. */ }
  }
  function feedback(button = false) {
    if (navigator.vibrate) navigator.vibrate(button ? 8 : 4);
    if (!state.clicker || !tickContext || !tickBuffer || tickContext.state !== 'running') return;
    const now = tickContext.currentTime;
    if (now - lastTick < .018) return;
    lastTick = now;
    const source = tickContext.createBufferSource(), filter = tickContext.createBiquadFilter(), gain = tickContext.createGain();
    source.buffer = tickBuffer;
    filter.type = 'highpass'; filter.frequency.value = 1800;
    gain.gain.value = button ? .13 : .09;
    source.connect(filter).connect(gain).connect(tickContext.destination);
    source.start();
    source.onended = () => { source.disconnect(); filter.disconnect(); gain.disconnect(); };
  }
  function interact() { unlock(); $('#gesture-hint').classList.add('dismissed'); return wake(); }
  function toast(message, duration = 2400) {
    const el = $('#toast'); el.textContent = message; el.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, duration);
    announcement.textContent = message;
  }
  function hideOverlays() { $('#volume-overlay').hidden = true; $('#scroll-overlay').hidden = true; $('#toast').hidden = true; }

  const menu = (label, kind, title = label, props = {}) => ({ label, chevron: true, run: () => open({ kind, title, ...props }) });
  const command = (label, run, value) => ({ label, run, value });
  // The JSON array is the collection's listening order, including early versions first.
  function albumTracks(id) { return state.tracks.filter(t => t.album === id); }
  function trackCredit(track) {
    if (track?.cover) return track.coverOf ? `${track.coverOf} cover` : 'Cover version';
    return track?.versionOf ? `Early version of ${track.versionOf}` : '';
  }
  function trackRows(tracks) { return tracks.map(track => ({ label: track.title, track, run: () => { startQueue(tracks, track.id); openNow(); } })); }
  function musicGroups(field) { return [...new Set(state.tracks.map(track => track[field] || 'Unknown'))].sort(compare); }
  function buildItems(view) {
    switch (view.kind) {
      case 'root': return [
        menu('Music', 'music'), menu('Photos', 'photos'), menu('Videos', 'videos'), menu('Extras', 'extras'), menu('Settings', 'settings'),
        command('Shuffle Songs', () => { if (!state.tracks.length) return toast('No songs have been added yet.'); state.shuffle = true; startQueue(state.tracks, state.tracks[Math.floor(Math.random() * state.tracks.length)].id); openNow(); }),
        ...(state.track ? [{ label: 'Now Playing', chevron: true, run: openNow }] : []),
        command('Back to the album', () => { persist(); location.href = new URL('../', location.href).href; })
      ];
      case 'music': return [menu('Playlists', 'playlists'), menu('Artists', 'artists'), menu('Albums', 'albums'), menu('Songs', 'songs'), menu('Genres', 'genres')];
      case 'playlists': return [menu('All Songs', 'songs'), ...(state.library?.playlists || []).map(p => menu(p.title, 'playlist', p.title, { id: p.id }))];
      case 'playlist': { const playlist = state.library.playlists.find(p => p.id === view.id); return trackRows((playlist?.tracks || []).map(id => state.byId.get(id)).filter(Boolean)); }
      case 'artists': return musicGroups('artist').map(name => menu(name, 'artist', name, { name }));
      case 'artist': return [menu('All Songs', 'artistSongs', 'Songs', { name: view.name }), ...[...state.albums.values()].filter(a => state.tracks.some(t => t.album === a.id && t.artist === view.name)).map(a => menu(a.title, 'album', a.title, { id: a.id }))];
      case 'artistSongs': return trackRows(state.tracks.filter(t => (t.artist || 'Unknown') === view.name));
      case 'albums': return [...state.albums.values()].filter(a => state.tracks.some(t => t.album === a.id)).sort((a,b) => compare(a.title,b.title)).map(a => menu(a.title, 'album', a.title, { id: a.id }));
      case 'album': return trackRows(albumTracks(view.id));
      case 'songs': return trackRows(state.tracks);
      case 'genres': return musicGroups('genre').map(name => menu(name, 'genre', name, { name }));
      case 'genre': return trackRows(state.tracks.filter(t => (t.genre || 'Unknown') === view.name));
      case 'photos': return [menu('Studio photographs', 'slideshow', 'Photos'), command('Start slideshow', () => { open({ kind: 'slideshow', title: 'Photos' }); startSlideshow(); })];
      case 'videos': return [menu('A Light on Shakespeare Road', 'video', 'Pat Fish’s original demo')];
      case 'extras': return [menu('Clock', 'clock')];
      case 'settings': return [
        menu('About', 'about'), command('Clicker', () => { state.clicker = !state.clicker; persist(); refresh(); }, state.clicker ? 'On' : 'Off'),
        command('Backlight', () => { state.backlight = state.backlight === 'Always on' ? '30 seconds' : 'Always on'; wake(); refresh(); }, state.backlight),
        command('Shuffle', () => { toggleShuffle(); refresh(); }, state.shuffle ? 'Songs' : 'Off'),
        command('Repeat', () => { state.repeat = ['Off', 'All', 'One'][(['Off', 'All', 'One'].indexOf(state.repeat) + 1) % 3]; refresh(); }, state.repeat),
        menu('Finish / Theme', 'appearance')
      ];
      case 'appearance': return [
        ...[['white', 'White · 5th generation'], ['black', 'Black · 5th generation'], ['silver', 'Silver · Classic']].map(([finish,label]) => command(label, () => { state.finish = finish; applyTheme(); persist(); refresh(); }, state.finish === finish ? '✓' : '')),
        command('Colour screen', () => { state.display = 'color'; applyTheme(); persist(); refresh(); }, state.display === 'color' ? '✓' : ''),
        command('OG monochrome', () => { state.display = 'og'; applyTheme(); persist(); refresh(); }, state.display === 'og' ? '✓' : '')
      ];
      case 'error': return [command('Try again', loadLibrary), command('Back to the album', () => { location.href = '../'; })];
      default: return [];
    }
  }
  const specialViews = new Set(['now', 'slideshow', 'video', 'clock', 'about']);
  function open(view) {
    leaveView(); hideOverlays(); state.history.push(state.view);
    state.view = { selected: 0, offset: 0, ...view }; render('forward');
  }
  function openNow() {
    if (!state.track) return toast('Choose a song from Music.');
    state.nowMode = 'art';
    if (state.view.kind === 'now') refresh(); else open({ kind: 'now', title: 'Now Playing' });
  }
  function leaveView() { stopSlideshow(); $('#demo-video')?.pause(); }
  function back() {
    if (state.view.kind === 'now' && state.nowMode !== 'art') { state.nowMode = 'art'; refresh(); return; }
    if (state.history.length) { leaveView(); hideOverlays(); state.view = state.history.pop(); render('back'); }
    else if (state.track) openNow();
  }
  function refresh() { render(); }
  function render(direction) {
    items = buildItems(state.view);
    state.view.selected = clamp(state.view.selected, 0, Math.max(0, items.length - 1));
    $('#screen-title').textContent = state.view.title;
    const previous = currentPage;
    currentPage = document.createElement('section'); currentPage.className = 'screen-page';
    currentPage.dataset.view = state.view.kind;
    if (specialViews.has(state.view.kind)) renderSpecial(currentPage);
    else renderMenu(currentPage);
    if (previous) {
      if (direction) { previous.classList.add(`exit-${direction}`); previous.setAttribute('aria-hidden', 'true'); previous.inert = true; setTimeout(() => previous.remove(), 240); }
      else previous.remove();
    }
    if (direction) currentPage.classList.add(`enter-${direction}`);
    views.append(currentPage);
    if (state.view.kind === 'now' && state.nowMode === 'lyrics') loadLyrics();
    if (state.view.kind === 'clock') updateClock();
    updateStatus(); updateProgress();
  }
  function renderMenu(page) {
    const split = ['root', 'music'].includes(state.view.kind);
    page.innerHTML = `<div class="menu-layout${split ? ' split' : ''}"><div class="menu-list" role="listbox" aria-label="${esc(state.view.title)}" tabindex="-1"><div class="menu-items">${items.length ? items.map((item,index) => `<div class="menu-row" id="menu-option-${index}" role="option" aria-selected="false" data-index="${index}"><span class="row-label">${esc(item.label)}</span>${item.value !== undefined ? `<span class="row-value">${esc(item.value)}</span>` : ''}${item.chevron ? '<span class="row-chevron" aria-hidden="true">›</span>' : ''}</div>`).join('') : '<div class="menu-row row-empty">No songs yet</div>'}</div>${items.length > 7 ? '<div class="scroll-track"><div class="scroll-thumb"></div></div>' : ''}</div>${split ? `<div class="menu-art" aria-hidden="true"><img src="${esc(cover())}" alt=""><div class="art-caption">${esc(state.library?.albums?.[0]?.title || 'Demos & Outtakes')}<small>${esc(state.library?.albums?.[0]?.artist || 'Liam Dullaghan')}</small></div></div>` : ''}</div>`;
    page.addEventListener('click', event => {
      const row = event.target.closest('[data-index]'); if (!row || page !== currentPage) return;
      if (interact()) return;
      state.view.selected = Number(row.dataset.index); feedback(true); select();
    });
    paintSelection(page);
  }
  function paintSelection(page = currentPage) {
    if (!page) return;
    const list = $('.menu-list', page); if (!list) return;
    const visibleRows = 7;
    state.view.offset = clamp(state.view.offset || 0, 0, Math.max(0, items.length - visibleRows));
    if (state.view.selected < state.view.offset) state.view.offset = state.view.selected;
    if (state.view.selected >= state.view.offset + visibleRows) state.view.offset = state.view.selected - visibleRows + 1;
    for (const row of page.querySelectorAll('.menu-row[data-index]')) {
      const selected = Number(row.dataset.index) === state.view.selected;
      row.classList.toggle('selected', selected); row.setAttribute('aria-selected', String(selected));
    }
    $('.menu-items', page).style.transform = `translateY(calc(var(--u) * ${-state.view.offset * 7.75}))`;
    list.setAttribute('aria-activedescendant', `menu-option-${state.view.selected}`);
    const thumb = $('.scroll-thumb', page);
    if (thumb) { thumb.style.height = `${visibleRows / items.length * 100}%`; thumb.style.top = `${state.view.offset / items.length * 100}%`; }
  }
  function renderSpecial(page) {
    const view = state.view;
    if (view.kind === 'now') {
      if (state.nowMode === 'lyrics') {
        page.innerHTML = '<div class="lyrics-view" tabindex="-1"><h2></h2><p class="lyrics-note" hidden></p><p class="lyrics-text">Loading lyrics…</p></div>';
        $('h2', page).textContent = state.track?.title || '';
        const note = $('.lyrics-note', page);
        note.textContent = state.track?.lyricsNote || ''; note.hidden = !note.textContent;
        return;
      }
      const track = state.track, album = albumFor(), credit = trackCredit(track);
      page.innerHTML = `<div class="now-playing${credit ? ' has-credit' : ''}"><div class="track-count"><span>${state.queueIndex + 1} of ${state.queue.length || 1}</span><span class="queue-icons" aria-label="${state.shuffle ? 'Shuffle on' : ''} ${state.repeat !== 'Off' ? `Repeat ${state.repeat}` : ''}">${state.shuffle ? '⤨' : ''}${state.repeat !== 'Off' ? (state.repeat === 'One' ? '↻¹' : '↻') : ''}</span></div><div class="now-top"><div class="art-stack"><img class="now-art" src="${esc(cover())}" alt="${esc(album?.title || '')} album cover"><div class="art-reflection" aria-hidden="true"><img src="${esc(cover())}" alt=""></div></div><div class="track-meta"><h1 class="track-title">${esc(track?.title)}</h1><p class="track-artist">${esc(track?.artist)}</p><p class="track-album">${esc(album?.title || '')}</p></div></div>${credit ? `<p class="track-credit">${esc(credit)}</p>` : ''}<div class="playback-progress"><div class="progress-track${state.nowMode === 'scrub' ? ' scrubbing' : ''}" role="progressbar" aria-label="Song progress" aria-valuemin="0"><span class="progress-fill"></span></div><div class="time-labels"><span class="elapsed">0:00</span><span class="remaining">−${time(track?.duration)}</span></div></div>${state.nowMode === 'scrub' ? '<div class="scrub-label">Turn the wheel to seek</div>' : ''}</div>`;
    } else if (view.kind === 'about') {
      page.innerHTML = `<div class="about-view"><h2>Demos &amp; Outtakes</h2><p>Liam Dullaghan</p><dl><div><dt>Songs</dt><dd>${state.tracks.length}</dd></div><div><dt>Albums</dt><dd>${[...state.albums.keys()].filter(id => state.tracks.some(track => track.album === id)).length}</dd></div><div><dt>Version</dt><dd>${VERSION}</dd></div></dl><p>A little time machine.</p></div>`;
    } else if (view.kind === 'slideshow') {
      page.innerHTML = `<div class="photo-view"><img src="../assets/album-studio-${state.photo + 1}.jpg" alt="Making History studio photograph ${state.photo + 1}"><span class="photo-counter">${state.photo + 1} of 8${state.slideshow ? ' · ▸' : ''}</span></div>`;
    } else if (view.kind === 'video') {
      audio.pause();
      page.innerHTML = '<div class="video-view"><video id="demo-video" playsinline preload="metadata" poster="../assets/pat-fish-demo-poster.jpg" src="../assets/pat-fish-original-demo.mp4" aria-label="A Light on Shakespeare Road — Pat Fish’s original demo"></video><div class="video-hint" aria-hidden="true">▶</div></div>';
      const video = $('video', page);
      video.addEventListener('play', () => { $('.video-hint', page).hidden = true; });
      video.addEventListener('pause', () => { $('.video-hint', page).hidden = false; });
      video.addEventListener('ended', () => { $('.video-hint', page).hidden = false; });
      video.addEventListener('error', () => toast('This video could not be loaded.'));
      page.addEventListener('click', () => { interact(); toggleVideo(); });
    } else if (view.kind === 'clock') {
      page.innerHTML = '<div class="clock-view"><div class="clock-face" aria-hidden="true"><span class="clock-hand hour"></span><span class="clock-hand minute"></span><span class="clock-hand second"></span></div><div class="clock-time"></div><div class="clock-date"></div></div>';
    }
  }
  function select() {
    switch (state.view.kind) {
      case 'now': state.nowMode = ['art', 'scrub', 'lyrics'][(['art', 'scrub', 'lyrics'].indexOf(state.nowMode) + 1) % 3]; hideOverlays(); refresh(); break;
      case 'slideshow': state.slideshow = !state.slideshow; if (state.slideshow) startSlideshow(); else stopSlideshow(); refresh(); break;
      case 'video': toggleVideo(); break;
      case 'about': case 'clock': break;
      default: items[state.view.selected]?.run();
    }
  }
  function rotate(steps, fast = false) {
    if (!steps) return;
    if (state.view.kind === 'now') {
      if (state.nowMode === 'scrub') seek(steps * 2);
      else if (state.nowMode === 'lyrics') { const lyrics = $('.lyrics-view', currentPage); if (lyrics) lyrics.scrollTop += steps * ipod.clientWidth * .065; }
      else adjustVolume(steps);
    } else if (state.view.kind === 'slideshow') { changePhoto(steps); }
    else if (state.view.kind === 'video') { const video = $('#demo-video'); if (video && Number.isFinite(video.duration)) video.currentTime = clamp(video.currentTime + steps * 3, 0, video.duration); }
    else if (items.length) {
      const before = state.view.selected;
      state.view.selected = clamp(before + steps, 0, items.length - 1);
      if (before !== state.view.selected) {
        paintSelection();
        announcement.textContent = items[state.view.selected].label;
        if (fast && items.length > 25 && (items[state.view.selected].track || ['artists','albums','genres'].includes(state.view.kind))) {
          const position = $('#scroll-overlay'); position.textContent = `${state.view.selected + 1} / ${items.length}`; position.hidden = false;
          clearTimeout(scrollTimer); scrollTimer = setTimeout(() => { position.hidden = true; }, 650);
        }
      }
    }
    feedback();
  }
  function enqueueRotation(steps, fast) {
    pendingRotation += steps; pendingFast ||= fast;
    if (rotationFrame) return;
    rotationFrame = requestAnimationFrame(() => { rotationFrame = 0; const amount = pendingRotation, accelerated = pendingFast; pendingRotation = 0; pendingFast = false; rotate(amount, accelerated); });
  }
  function shuffle(list) {
    const result = [...list];
    for (let i = result.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [result[i], result[j]] = [result[j], result[i]]; }
    return result;
  }
  let originalQueue = [];
  function startQueue(tracks, id) {
    originalQueue = tracks.map(t => t.id);
    state.queue = state.shuffle ? [id, ...shuffle(originalQueue.filter(candidate => candidate !== id))] : [...originalQueue];
    state.queueIndex = Math.max(0, state.queue.indexOf(id)); loadTrack(id, true);
  }
  function toggleShuffle() {
    state.shuffle = !state.shuffle;
    if (!state.track) return;
    state.queue = state.shuffle ? [state.track.id, ...shuffle(originalQueue.filter(id => id !== state.track.id))] : [...originalQueue];
    state.queueIndex = Math.max(0, state.queue.indexOf(state.track.id));
  }
  function loadTrack(id, autoplay = false, position = 0) {
    const track = state.byId.get(id); if (!track) return;
    state.track = track; state.pendingSeek = position > 0 ? position : null;
    state.nowMode = 'art';
    audio.src = asset(track.src, 'audio'); audio.load();
    updateMediaMetadata(); updateStatus(); emitState();
    if (autoplay) playAudio();
    if (state.view.kind === 'now') refresh();
    else if (state.view.kind === 'root') refresh();
  }
  function playAudio() {
    if (!state.track) return;
    $('#demo-video')?.pause();
    if (audio.error) audio.load();
    if (audio.ended) audio.currentTime = 0;
    const promise = audio.play();
    if (promise) promise.catch(error => {
      if (error.name === 'AbortError') return;
      toast(error.name === 'NotAllowedError' ? 'Press play to start the music.' : 'This song could not play. Press play to try again.', 3500);
      updateStatus();
    });
  }
  function playPause() {
    if (state.view.kind === 'video') return toggleVideo();
    if (state.view.kind === 'slideshow') return select();
    const selectedTrack = items[state.view.selected]?.track;
    if (selectedTrack && selectedTrack.id !== state.track?.id) { startQueue(items.filter(item => item.track).map(item => item.track), selectedTrack.id); openNow(); return; }
    if (!state.track && state.tracks.length) { startQueue(state.tracks, selectedTrack?.id || state.tracks[0].id); openNow(); }
    else if (audio.paused) playAudio(); else audio.pause();
  }
  function skip(direction, automatic = false, forceAudio = false) {
    if (state.view.kind === 'slideshow' && !automatic && !forceAudio) return changePhoto(direction);
    if (state.view.kind === 'video' && !automatic && !forceAudio) { const video = $('#demo-video'); if (video && Number.isFinite(video.duration)) video.currentTime = clamp(video.currentTime + direction * 10, 0, video.duration); return; }
    if (!state.track || !state.queue.length) return;
    if (direction < 0 && audio.currentTime > 3) { audio.currentTime = 0; updateProgress(); return; }
    if (automatic && state.repeat === 'One') { audio.currentTime = 0; playAudio(); return; }
    let next = state.queueIndex + direction;
    if (next >= state.queue.length && automatic && state.repeat === 'Off') { audio.pause(); updateStatus(); emitState(); persist(); return; }
    next = (next + state.queue.length) % state.queue.length;
    const playing = automatic || !audio.paused;
    state.queueIndex = next; loadTrack(state.queue[next], playing);
  }
  function seek(delta) {
    if (!state.track) return;
    const duration = Number.isFinite(audio.duration) ? audio.duration : state.track.duration;
    if (!duration) return;
    audio.currentTime = clamp(audio.currentTime + delta, 0, Math.max(0, duration - .05));
    updateProgress(); updateMediaPosition();
  }
  function adjustVolume(steps) {
    const overlay = $('#volume-overlay'), meter = $('.volume-meter', overlay);
    overlay.hidden = false; meter.hidden = isIOS;
    if (isIOS) $('#volume-title').textContent = 'Use the volume buttons';
    else { audio.volume = clamp(audio.volume + steps * .035, 0, 1); $('#volume-title').textContent = 'Volume'; $('#volume-fill').style.width = `${audio.volume * 100}%`; }
    clearTimeout(volumeTimer); volumeTimer = setTimeout(() => { overlay.hidden = true; }, 1700);
  }
  function updateStatus() {
    const playing = state.track && !audio.paused && !audio.ended;
    $('#play-status').innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${playing ? 'M4 2l10 6-10 6z' : 'M4 3h3v10H4zm5 0h3v10H9z'}"/></svg>`;
    $('#play-status').setAttribute('aria-label', playing ? 'Playing' : 'Paused');
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
  }
  function updateProgress() {
    if (!state.track || !currentPage) return;
    const progress = $('.progress-track', currentPage); if (!progress) return;
    const duration = Number.isFinite(audio.duration) ? audio.duration : state.track.duration || 0;
    const position = audio.currentTime || 0, percentage = duration ? clamp(position / duration * 100, 0, 100) : 0;
    $('.progress-fill', progress).style.width = `${percentage}%`;
    progress.style.setProperty('--progress', `${percentage}%`);
    progress.setAttribute('aria-valuemax', String(Math.round(duration)));
    progress.setAttribute('aria-valuenow', String(Math.round(position)));
    progress.setAttribute('aria-valuetext', `${time(position)} of ${time(duration)}`);
    $('.elapsed', currentPage).textContent = time(position);
    $('.remaining', currentPage).textContent = `−${time(duration - position)}`;
  }
  function updateMediaMetadata() {
    if (!('mediaSession' in navigator) || !window.MediaMetadata) return;
    const track = state.track, album = albumFor();
    try {
      navigator.mediaSession.metadata = new MediaMetadata({ title: track.title, artist: track.artist, album: album?.title || '', artwork: [
        { src: cover(track), sizes: '300x300', type: 'image/jpeg' }, { src: cover(track, true), sizes: '600x600', type: 'image/jpeg' }
      ] });
    } catch { /* Older engines have partial Media Session implementations. */ }
  }
  function updateMediaPosition() {
    if (!navigator.mediaSession?.setPositionState || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
    try { navigator.mediaSession.setPositionState({ duration: audio.duration, playbackRate: audio.playbackRate, position: clamp(audio.currentTime, 0, audio.duration) }); } catch { /* Optional API. */ }
  }
  if ('mediaSession' in navigator) {
    const actions = { play: playAudio, pause: () => audio.pause(), stop: () => { audio.pause(); audio.currentTime = 0; }, previoustrack: () => skip(-1, false, true), nexttrack: () => skip(1, false, true), seekbackward: detail => seek(-(detail.seekOffset || 10)), seekforward: detail => seek(detail.seekOffset || 10), seekto: detail => { if (typeof detail.seekTime === 'number') { audio.currentTime = detail.seekTime; updateProgress(); updateMediaPosition(); } } };
    for (const [action, handler] of Object.entries(actions)) { try { navigator.mediaSession.setActionHandler(action, handler); } catch { /* This action is not available on this browser. */ } }
  }
  audio.addEventListener('loadedmetadata', () => {
    if (state.pendingSeek !== null) { audio.currentTime = clamp(state.pendingSeek, 0, Math.max(0, audio.duration - .1)); state.pendingSeek = null; }
    updateProgress(); updateMediaPosition();
  });
  for (const event of ['play', 'pause']) audio.addEventListener(event, () => { updateStatus(); emitState(); persist(); updateMediaPosition(); });
  audio.addEventListener('ended', () => skip(1, true));
  audio.addEventListener('timeupdate', () => {
    updateProgress();
    const now = Date.now();
    if (now - lastSaved > 5000) { lastSaved = now; persist(); }
    if (now - lastPositionUpdate > 1000) { lastPositionUpdate = now; updateMediaPosition(); }
  });
  audio.addEventListener('error', () => { if (state.track) toast('Couldn’t load this song. Check your connection, then press play.', 4500); });
  audio.addEventListener('waiting', () => { if (!audio.paused) announcement.textContent = 'Loading music'; });
  audio.addEventListener('playing', () => { announcement.textContent = `Playing ${state.track?.title || 'music'}`; });
  audio.addEventListener('seeked', () => { updateProgress(); updateMediaPosition(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) persist(); else { wake(); updateProgress(); updateStatus(); } });
  window.addEventListener('pagehide', persist);

  async function loadLyrics() {
    const track = state.track, request = ++lyricsRequest;
    if (!track || !currentPage) return;
    let lyrics = state.lyrics.get(track.id);
    // Cover credits are welcome here; cover lyrics are never fetched or displayed.
    if (track.cover) lyrics = `${trackCredit(track)}. Lyrics are not included for covers.`;
    else if (!track.lyrics) lyrics = 'No lyrics for this song yet.';
    else if (!lyrics) {
      try { const response = await fetch(asset(track.lyrics, 'lyrics')); if (!response.ok) throw new Error('Lyrics unavailable'); lyrics = await response.text(); state.lyrics.set(track.id, lyrics); }
      catch { lyrics = 'Lyrics couldn’t be loaded. Press the centre to return to the music.'; }
    }
    if (request !== lyricsRequest || state.track?.id !== track.id || state.view.kind !== 'now' || state.nowMode !== 'lyrics') return;
    const content = $('.lyrics-text', currentPage); if (content) content.textContent = lyrics;
  }
  function changePhoto(direction) { state.photo = (state.photo + direction % 8 + 8) % 8; refresh(); }
  function startSlideshow() { state.slideshow = true; clearInterval(slideshowTimer); const counter = $('.photo-counter', currentPage); if (counter) counter.textContent = `${state.photo + 1} of 8 · ▸`; slideshowTimer = setInterval(() => { if (state.view.kind === 'slideshow') changePhoto(1); }, 5000); }
  function stopSlideshow() { clearInterval(slideshowTimer); state.slideshow = false; }
  function toggleVideo() { const video = $('#demo-video'); if (!video) return; if (video.paused) video.play().catch(() => toast('Press play to start the video.')); else video.pause(); }
  function updateClock() {
    if (state.view.kind !== 'clock' || !currentPage) return;
    const now = new Date(), second = now.getSeconds(), minute = now.getMinutes(), hour = now.getHours();
    $('.clock-hand.hour', currentPage).style.transform = `rotate(${hour * 30 + minute / 2}deg)`;
    $('.clock-hand.minute', currentPage).style.transform = `rotate(${minute * 6}deg)`;
    $('.clock-hand.second', currentPage).style.transform = `rotate(${second * 6}deg)`;
    $('.clock-time', currentPage).textContent = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    $('.clock-date', currentPage).textContent = now.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'long' });
  }
  setInterval(updateClock, 1000);
  if (navigator.getBattery) navigator.getBattery().then(battery => {
    const update = () => { $('.battery-fill').style.width = `${battery.level * 100}%`; $('#battery').setAttribute('aria-label', `Battery ${Math.round(battery.level * 100)} percent${battery.charging ? ', charging' : ''}`); $('.battery-bolt').hidden = !battery.charging; };
    update(); battery.addEventListener('levelchange', update); battery.addEventListener('chargingchange', update);
  }).catch(() => {});

  function activate(action) {
    if (interact()) return;
    feedback(true);
    if (action === 'menu') back();
    else if (action === 'select') select();
    else if (action === 'play') playPause();
    else if (action === 'previous') skip(-1);
    else if (action === 'next') skip(1);
  }
  function clearHold() { clearTimeout(holdTimer); clearInterval(seekTimer); holdTimer = 0; seekTimer = 0; }
  function buttonAt(event, rect) {
    const direct = event.target.closest('[data-action]'); if (direct) return direct.dataset.action;
    const x = event.clientX - rect.left - rect.width / 2, y = event.clientY - rect.top - rect.height / 2;
    if (Math.hypot(x, y) < rect.width * .18) return 'select';
    return Math.abs(x) > Math.abs(y) ? (x > 0 ? 'next' : 'previous') : (y > 0 ? 'play' : 'menu');
  }
  wheel.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button > 0) return;
    event.preventDefault();
    const wasAsleep = interact(), rect = wheel.getBoundingClientRect();
    const action = buttonAt(event, rect), angle = Math.atan2(event.clientY - rect.top - rect.height / 2, event.clientX - rect.left - rect.width / 2);
    gesture = { pointerId: event.pointerId, rect, action, lastAngle: angle, accumulated: 0, distance: 0, moved: false, held: false, wakeOnly: wasAsleep, started: performance.now() };
    wheel.setPointerCapture(event.pointerId);
    $(`[data-action="${action}"]`, wheel)?.classList.add('is-pressed');
    if (wasAsleep) return;
    if (action === 'play') holdTimer = setTimeout(() => { if (!gesture || gesture.moved) return; gesture.held = true; feedback(true); sleep(); }, 2000);
    else if (['next', 'previous'].includes(action)) holdTimer = setTimeout(() => {
      if (!gesture || gesture.moved) return;
      gesture.held = true; const direction = action === 'next' ? 1 : -1;
      const scrub = () => {
        const amount = direction * (performance.now() - gesture.started > 3000 ? 5 : 1.5);
        if (state.view.kind === 'video') { const video = $('#demo-video'); if (video && Number.isFinite(video.duration)) video.currentTime = clamp(video.currentTime + amount, 0, video.duration); }
        else seek(amount);
      };
      scrub(); seekTimer = setInterval(scrub, 150);
    }, 500);
  });
  wheel.addEventListener('pointermove', event => {
    if (!gesture || event.pointerId !== gesture.pointerId || gesture.wakeOnly || gesture.action === 'select') return;
    event.preventDefault();
    const { rect } = gesture, x = event.clientX - rect.left - rect.width / 2, y = event.clientY - rect.top - rect.height / 2;
    if (Math.hypot(x, y) < rect.width * .23) return;
    const angle = Math.atan2(y, x); let delta = angle - gesture.lastAngle;
    if (delta > Math.PI) delta -= Math.PI * 2; if (delta < -Math.PI) delta += Math.PI * 2;
    gesture.lastAngle = angle; gesture.accumulated += delta; gesture.distance += Math.abs(delta);
    if (gesture.distance > Math.PI / 36) {
      gesture.moved = true; clearHold(); wheel.classList.add('rotating');
      wheel.querySelectorAll('.is-pressed').forEach(button => button.classList.remove('is-pressed'));
    }
    const threshold = Math.PI / 12, steps = Math.trunc(gesture.accumulated / threshold);
    if (steps) {
      gesture.accumulated -= steps * threshold;
      const acceleration = items.length > 30 ? Math.min(6, 1 + Math.floor(gesture.distance / (Math.PI * 1.5))) : 1;
      enqueueRotation(steps * acceleration, gesture.distance > Math.PI || acceleration > 1);
    }
  });
  function endGesture(event, cancelled = false) {
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    const ended = gesture; gesture = null; clearHold();
    wheel.classList.remove('rotating'); wheel.querySelectorAll('.is-pressed').forEach(button => button.classList.remove('is-pressed'));
    if (wheel.hasPointerCapture(event.pointerId)) wheel.releasePointerCapture(event.pointerId);
    suppressClickUntil = performance.now() + 400;
    if (!cancelled && !ended.moved && !ended.held && !ended.wakeOnly) activate(ended.action);
  }
  wheel.addEventListener('pointerup', event => endGesture(event));
  wheel.addEventListener('pointercancel', event => endGesture(event, true));
  wheel.addEventListener('lostpointercapture', event => { if (gesture) endGesture(event, true); });
  wheel.addEventListener('click', event => { const button = event.target.closest('[data-action]'); if (button && event.detail === 0 && performance.now() > suppressClickUntil) activate(button.dataset.action); });
  let wheelDelta = 0;
  wheel.addEventListener('wheel', event => {
    event.preventDefault(); if (interact()) return;
    wheelDelta += (event.deltaY || event.deltaX) * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 100 : 1);
    const steps = Math.trunc(wheelDelta / 28);
    if (steps) { wheelDelta -= steps * 28; enqueueRotation(clamp(steps, -8, 8), Math.abs(steps) >= 3); }
  }, { passive: false });
  document.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.target && event.target.closest && event.target.closest('a[href]')) return; // let links (Back to the homepage) work
    const actions = { Enter: 'select', Escape: 'menu', Backspace: 'menu', ' ': 'play' };
    if (['ArrowDown', 'ArrowRight', 'ArrowUp', 'ArrowLeft'].includes(event.key)) {
      event.preventDefault(); if (interact()) return; rotate(['ArrowDown', 'ArrowRight'].includes(event.key) ? 1 : -1, event.repeat);
    } else if (actions[event.key]) { event.preventDefault(); if (!event.repeat) activate(actions[event.key]); }
  });
  screen.addEventListener('pointerdown', () => { unlock(); wake(); });
  document.addEventListener('contextmenu', event => event.preventDefault());
  document.addEventListener('gesturestart', event => event.preventDefault(), { passive: false });
  window.addEventListener('blur', () => { if (gesture) endGesture({ pointerId: gesture.pointerId }, true); });

  async function loadLibrary() {
    try {
      const response = await fetch(LIBRARY_URL, { cache: 'no-cache' });
      if (!response.ok) throw new Error('Library unavailable');
      const data = await response.json();
      if (data.schema !== 1 || !Array.isArray(data.tracks) || !Array.isArray(data.albums)) throw new Error('Unrecognised library');
      state.library = data;
      state.tracks = data.tracks.filter(track => track.id && track.title && track.src);
      state.byId = new Map(state.tracks.map(track => [track.id, track]));
      state.albums = new Map(data.albums.map(album => [album.id, album]));
      state.view = { kind: 'root', title: 'iPod', selected: 0, offset: 0 }; state.history = [];
      if (saved.lastTrack && state.byId.has(saved.lastTrack)) {
        originalQueue = state.tracks.map(track => track.id); state.queue = [...originalQueue]; state.queueIndex = state.queue.indexOf(saved.lastTrack);
        loadTrack(saved.lastTrack, false, Number(saved.position) || 0);
      }
      render(); wake(); emitState();
    } catch {
      state.view = { kind: 'error', title: 'Music unavailable', selected: 0, offset: 0 }; render(); toast('The music library couldn’t be loaded. Please try again.', 4500);
    }
  }
  loadLibrary();
})();
