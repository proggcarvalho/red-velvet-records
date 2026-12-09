const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

let currentAudio = new Audio();
if (!isIOS) currentAudio.crossOrigin = 'anonymous';
if ('audioSession' in navigator) navigator.audioSession.type = 'playback';

let isPlaying = false;
let isShuffle = false;
let appData = {};

let currentPlaylist = [];
let currentTrackIndex = 0;
let upNextQueue = []; // Fila manual adicionada pelo utilizador
let shuffledIndices = [];
let playHistory = [];

let catalogPlaylistGlobal = [];
let audioCtx = null;
let analyser = null;
let dataArray = null;
let visualizerInitialized = false;
let toastTimeout = null;

let currentLyrics = [];
let activeLyricIndex = -1;
let lyricsRequestId = 0;

const formatTime = (secs) => {
    if (!secs || isNaN(secs)) return '00:00';
    const m = Math.floor(secs / 60).toString().padStart(2, '0');
    const s = Math.floor(secs % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
};

const initApp = async () => {
    try {
        const res = await fetch('data.json');
        appData = await res.json();

        renderArtists(appData.artists);
        renderCatalog(appData.catalog);
        renderHome(appData.catalog);
        setupTabs();
        setupPlayer();
        initVisualizerCanvas();
    } catch (error) {
        console.error("Erro a carregar dados:", error);
    }
};

// --- GESTÃO DE ABAS ---
const setupTabs = () => {
    const btnHome = document.getElementById('tab-home');
    const btnArtists = document.getElementById('tab-artists');
    const btnCatalog = document.getElementById('tab-catalog');

    const viewHome = document.getElementById('view-home');
    const viewArtists = document.getElementById('view-artists');
    const viewCatalog = document.getElementById('view-catalog');
    const bgContainer = document.getElementById('artist-bg');

    const activateTab = (activeBtn, activeView, showBg) => {
        [btnHome, btnArtists, btnCatalog].forEach(b => b.classList.remove('active'));
        [viewHome, viewArtists, viewCatalog].forEach(v => v.classList.add('hidden'));

        activeBtn.classList.add('active');
        activeView.classList.remove('hidden');
        bgContainer.style.opacity = showBg ? '0.35' : '0';
    };

    btnHome.addEventListener('click', () => activateTab(btnHome, viewHome, false));
    btnArtists.addEventListener('click', () => activateTab(btnArtists, viewArtists, true));
    btnCatalog.addEventListener('click', () => activateTab(btnCatalog, viewCatalog, false));
};

// --- RENDERIZAR ARTISTAS (CREW) ---
const renderArtists = (artists) => {
    const listContainer = document.getElementById('artist-list');
    const bgContainer = document.getElementById('artist-bg');

    const featuredPlaylist = artists.map(a => ({
        title: a.featuredTrack.title,
        artist: a.name,
        file: a.featuredTrack.file,
        lyrics: a.featuredTrack.lyrics || null
    }));

    artists.forEach((artist, index) => {
        const item = document.createElement('div');
        item.classList.add('artist-item');
        if (index === 0) item.classList.add('active');
        item.innerText = artist.name;

        item.addEventListener('click', () => {
            document.querySelectorAll('.artist-item').forEach(el => el.classList.remove('active'));
            item.classList.add('active');
            bgContainer.style.backgroundImage = `url(${artist.image})`;
            playFromPlaylist(featuredPlaylist, index);
        });

        listContainer.appendChild(item);
    });

    if (artists.length > 0) {
        bgContainer.style.backgroundImage = `url(${artists[0].image})`;
        currentPlaylist = featuredPlaylist;
        currentTrackIndex = 0;
        updatePlayerInfo(featuredPlaylist[0]);
        loadTrack(featuredPlaylist[0].file, false);
        setupMediaSession(featuredPlaylist[0]);
        renderQueue();
    }
};

// --- RENDERIZAR CATÁLOGO ---
const renderCatalog = (catalogTracks) => {
    const catalogList = document.getElementById('catalog-list');

    const catalogPlaylist = catalogTracks.map(track => ({
        title: track.title,
        artist: track.credits,
        file: track.file,
        lyrics: track.lyrics || null
    }));
    catalogPlaylistGlobal = catalogPlaylist;

    catalogTracks.forEach((track, index) => {
        const li = document.createElement('li');
        li.classList.add('catalog-item');

        const formatTitle = track.title.replace(/(\(.*?\))/g, '<span class="feat-text">$1</span>');

        li.innerHTML = `
            <div class="cat-left">
                <span class="cat-title">${formatTitle}</span>
                <span class="cat-credits">${track.credits}</span>
            </div>
            <button class="btn-add-queue" title="Adicionar à fila">+ Q</button>
        `;

        li.addEventListener('click', () => {
            playFromPlaylist(catalogPlaylist, index);
        });

        const addBtn = li.querySelector('.btn-add-queue');
        addBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            addToQueue(catalogPlaylist[index], addBtn);
        });

        catalogList.appendChild(li);
    });

    const catCount = document.querySelector('.catalog-header p');
    if (catCount) catCount.innerText = `${catalogTracks.length} home-produced tracks.`;

    const homeCount = document.querySelector('.home-meta-strip span');
    if (homeCount) homeCount.innerText = `${catalogTracks.length} TRACKS // LEIRIA`;
};

// --- RENDERIZAR HOME (RÁDIO + LATEST DROP) ---
const renderHome = (catalogTracks) => {
    if (!catalogTracks || catalogTracks.length === 0) return;

    const fullCatalog = catalogPlaylistGlobal.length > 0
        ? catalogPlaylistGlobal
        : catalogTracks.map(track => ({
            title: track.title,
            artist: track.credits,
            file: track.file,
            lyrics: track.lyrics || null
        }));

    // 1. Botão TUNE IN // SHUFFLE ALL
    const btnTuneIn = document.getElementById('btn-tune-in');
    if (btnTuneIn) {
        btnTuneIn.addEventListener('click', () => {
            isShuffle = true;
            const btnShuffle = document.getElementById('btn-shuffle');
            if (btnShuffle) btnShuffle.classList.add('active');

            const randomStart = Math.floor(Math.random() * fullCatalog.length);
            currentPlaylist = fullCatalog;
            currentTrackIndex = randomStart;
            buildShuffleOrder();
            playFromPlaylist(fullCatalog, randomStart);
        });
    }

    // 2. Latest Drop (usa uma faixa marcada com "latest": true ou a última do data.json)
    const latestIdx = catalogTracks.findIndex(t => t.latest === true);
    const dropIndex = latestIdx !== -1 ? latestIdx : fullCatalog.length - 1;
    const dropTrack = fullCatalog[dropIndex];

    const latestContainer = document.getElementById('latest-drop-card');
    if (latestContainer) {
        latestContainer.innerHTML = `
            <div class="latest-drop-meta">
                <h3>${dropTrack.title}</h3>
                <p>${dropTrack.artist}</p>
            </div>
            <div class="latest-drop-actions">
                <button id="btn-play-drop" class="btn-tune-in" style="box-shadow: 3px 3px 0px var(--ink-black); border-color: var(--ink-black);">► PLAY</button>
                <button id="btn-queue-drop" class="btn-add-queue">+ Q</button>
            </div>
        `;

        document.getElementById('btn-play-drop').addEventListener('click', () => {
            playFromPlaylist(fullCatalog, dropIndex);
        });

        const btnQueueDrop = document.getElementById('btn-queue-drop');
        btnQueueDrop.addEventListener('click', () => addToQueue(dropTrack, btnQueueDrop));
    }
};

// --- VISUALIZADOR DE ÁUDIO (REAL NO PC / FLUIDO NO iOS SEM CORTAR SOM EM BACKGROUND) ---
const setupAudioVisualizer = () => {
    if (isIOS) return;

    if (visualizerInitialized) {
        if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
        return;
    }

    try {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        audioCtx = new AudioContextClass();
        const source = audioCtx.createMediaElementSource(currentAudio);
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 64;

        source.connect(analyser);
        analyser.connect(audioCtx.destination);

        dataArray = new Uint8Array(analyser.frequencyBinCount);
        visualizerInitialized = true;
    } catch (err) {
        console.log("Visualizador indisponível:", err);
    }
};

const initVisualizerCanvas = () => {
    const canvas = document.getElementById('audio-visualizer');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const bars = 28;
    const simulatedBars = new Array(bars).fill(4);

    const draw = () => {
        requestAnimationFrame(draw);

        if (canvas.width !== canvas.clientWidth || canvas.height !== canvas.clientHeight) {
            canvas.width = canvas.clientWidth;
            canvas.height = canvas.clientHeight;
        }

        ctx.fillStyle = '#121212';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        const gap = 4;
        const barWidth = (canvas.width - gap * (bars - 1)) / bars;

        if (isPlaying && analyser) {
            analyser.getByteFrequencyData(dataArray);
            for (let i = 0; i < bars; i++) {
                const value = dataArray[i] || 0;
                const barHeight = Math.max(4, (value / 255) * (canvas.height - 16));
                const x = i * (barWidth + gap);
                const y = canvas.height - barHeight;

                ctx.fillStyle = value > 165 ? '#8a1315' : '#e3e1d9';
                ctx.fillRect(x, y, barWidth, barHeight);
            }
        } else if (isPlaying) {
            const t = performance.now() * 0.006;
            for (let i = 0; i < bars; i++) {
                const weight = Math.max(0.18, 1 - (i / bars) * 0.82);
                const wave = (Math.sin(t + i * 0.45) + 1) * 0.5;
                const target = (wave * 0.65 + Math.random() * 0.35) * 235 * weight;
                simulatedBars[i] += (target - simulatedBars[i]) * 0.25;

                const value = simulatedBars[i];
                const barHeight = Math.max(4, (value / 255) * (canvas.height - 16));
                const x = i * (barWidth + gap);
                const y = canvas.height - barHeight;

                ctx.fillStyle = value > 145 ? '#8a1315' : '#e3e1d9';
                ctx.fillRect(x, y, barWidth, barHeight);
            }
        } else {
            for (let i = 0; i < bars; i++) {
                const x = i * (barWidth + gap);
                ctx.fillStyle = 'rgba(227, 225, 217, 0.25)';
                ctx.fillRect(x, canvas.height - 6, barWidth, 4);
            }
        }
    };

    draw();
};

// --- QUEUE & PLAYLIST ---
const showQueueToast = (trackTitle) => {
    let toast = document.getElementById('queue-toast');
    if (!toast) {
        toast = document.createElement('div');
        toast.id = 'queue-toast';
        toast.className = 'queue-toast';
        document.body.appendChild(toast);
    }

    toast.innerText = `✓ NA QUEUE: ${trackTitle}`;
    toast.classList.add('show');

    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => toast.classList.remove('show'), 1500);
};

const addToQueue = (track, btnElement) => {
    upNextQueue.push(track);
    renderQueue();
    showQueueToast(track.title);

    if (btnElement) {
        btnElement.blur();
        btnElement.innerText = '✓';
        btnElement.classList.add('added');
        setTimeout(() => {
            btnElement.innerText = '+ Q';
            btnElement.classList.remove('added');
        }, 900);
    }
};

const moveInQueue = (index, direction) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= upNextQueue.length) return;

    const temp = upNextQueue[index];
    upNextQueue[index] = upNextQueue[targetIndex];
    upNextQueue[targetIndex] = temp;

    renderQueue();
};

const renderQueue = () => {
    const queueList = document.getElementById('queue-list');
    const counter = document.getElementById('queue-counter');
    const openQueueBtn = document.getElementById('btn-open-queue');
    if (!queueList || !counter) return;

    queueList.innerHTML = '';
    counter.innerText = `${currentTrackIndex + 1}/${currentPlaylist.length}`;

    if (openQueueBtn) {
        openQueueBtn.innerText = upNextQueue.length > 0 ? `QUEUE (${upNextQueue.length})` : 'QUEUE';
        openQueueBtn.classList.toggle('has-items', upNextQueue.length > 0);
    }

    if (upNextQueue.length === 0) {
        queueList.innerHTML = `
            <li class="queue-empty">
                A fila está vazia.<br>
                Usa o botão <strong>+ Q</strong> no catálogo para adicionar sons.
            </li>
        `;
        return;
    }

    upNextQueue.forEach((track, qIdx) => {
        const li = document.createElement('li');
        li.classList.add('queue-item');

        li.innerHTML = `
            <div>
                <div class="queue-item-title">${qIdx + 1}. ${track.title}</div>
                <div class="queue-item-artist">${track.artist}</div>
            </div>
            <div class="queue-actions">
                <button class="btn-queue-action btn-up" title="Subir" ${qIdx === 0 ? 'disabled' : ''}>▲</button>
                <button class="btn-queue-action btn-down" title="Descer" ${qIdx === upNextQueue.length - 1 ? 'disabled' : ''}>▼</button>
                <button class="btn-queue-action btn-remove" title="Remover da fila">✕</button>
            </div>
        `;

        li.addEventListener('click', () => {
            const chosen = upNextQueue.splice(qIdx, 1)[0];
            updatePlayerInfo(chosen);
            loadTrack(chosen.file, true);
            setupMediaSession(chosen);
            renderQueue();
        });

        li.querySelector('.btn-up').addEventListener('click', (e) => {
            e.stopPropagation();
            moveInQueue(qIdx, -1);
        });

        li.querySelector('.btn-down').addEventListener('click', (e) => {
            e.stopPropagation();
            moveInQueue(qIdx, 1);
        });

        li.querySelector('.btn-remove').addEventListener('click', (e) => {
            e.stopPropagation();
            upNextQueue.splice(qIdx, 1);
            renderQueue();
        });

        queueList.appendChild(li);
    });
};

const buildShuffleOrder = () => {
    shuffledIndices = currentPlaylist
        .map((_, idx) => idx)
        .filter(idx => idx !== currentTrackIndex);

    for (let i = shuffledIndices.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffledIndices[i], shuffledIndices[j]] = [shuffledIndices[j], shuffledIndices[i]];
    }
};

const playFromPlaylist = (playlist, index) => {
    const playlistChanged = currentPlaylist !== playlist;
    currentPlaylist = playlist;
    currentTrackIndex = index;

    if (isShuffle) {
        if (playlistChanged || shuffledIndices.length === 0) {
            buildShuffleOrder();
        } else {
            shuffledIndices = shuffledIndices.filter(i => i !== index);
        }
    }

    const track = playlist[index];
    updatePlayerInfo(track);
    loadTrack(track.file, true);
    setupMediaSession(track);
    renderQueue();
};

const playNextTrack = () => {
    if (upNextQueue.length > 0) {
        const nextQueuedTrack = upNextQueue.shift();
        updatePlayerInfo(nextQueuedTrack);
        loadTrack(nextQueuedTrack.file, true);
        setupMediaSession(nextQueuedTrack);
        renderQueue();
        return;
    }

    if (currentPlaylist.length === 0) return;

    playHistory.push(currentTrackIndex);

    if (isShuffle && currentPlaylist.length > 1) {
        if (shuffledIndices.length === 0) {
            buildShuffleOrder();
        }
        currentTrackIndex = shuffledIndices.shift();
    } else {
        currentTrackIndex = (currentTrackIndex + 1) % currentPlaylist.length;
    }

    playFromPlaylist(currentPlaylist, currentTrackIndex);
};

const playPrevTrack = () => {
    if (currentPlaylist.length === 0) return;

    if (isShuffle && playHistory.length > 0) {
        currentTrackIndex = playHistory.pop();
    } else {
        currentTrackIndex = (currentTrackIndex - 1 + currentPlaylist.length) % currentPlaylist.length;
    }

    playFromPlaylist(currentPlaylist, currentTrackIndex);
};

// --- MEDIA SESSION ---
const setupMediaSession = (track) => {
    if ('mediaSession' in navigator) {
        const logoUrl = new URL('assets/images/RVR_logo.jpg', window.location.href).href;

        navigator.mediaSession.metadata = new MediaMetadata({
            title: track.title,
            artist: track.artist,
            album: 'Red Velvet Records',
            artwork: [
                { src: logoUrl, sizes: '512x512', type: 'image/jpeg' }
            ]
        });

        navigator.mediaSession.setActionHandler('play', playTrack);
        navigator.mediaSession.setActionHandler('pause', pauseTrack);
        navigator.mediaSession.setActionHandler('previoustrack', playPrevTrack);
        navigator.mediaSession.setActionHandler('nexttrack', playNextTrack);
    }
};

// --- MOTOR DE LYRICS (.LRC) ---
const parseLRC = (text) => {
    const lines = text.split(/\r?\n/);
    const parsed = [];
    const timeRegex = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;
    const metaTagRegex = /^\[(ti|ar|al|au|by|offset|re|ve|length):.*\]$/i;

    lines.forEach((rawLine) => {
        const trimmed = rawLine.trim();
        if (!trimmed || metaTagRegex.test(trimmed)) return;

        const matches = [...trimmed.matchAll(timeRegex)];
        const lyricText = trimmed.replace(timeRegex, '').trim();
        if (!lyricText) return;

        if (matches.length > 0) {
            matches.forEach((m) => {
                const mins = parseInt(m[1], 10);
                const secs = parseInt(m[2], 10);
                const msRaw = m[3] ? m[3].padEnd(3, '0') : '000';
                const time = mins * 60 + secs + parseInt(msRaw, 10) / 1000;
                parsed.push({ time, text: lyricText });
            });
        } else {
            parsed.push({ time: null, text: lyricText });
        }
    });

    const hasTiming = parsed.some(l => l.time !== null);
    if (hasTiming) {
        const timed = parsed.filter(l => l.time !== null).sort((a, b) => a.time - b.time);
        if (timed.length > 0 && timed[0].time > 1.5) {
            timed.unshift({ time: 0, text: '• • •', isIntro: true });
        }
        return timed;
    }
    return parsed;
};

const renderLyricsUI = (lines, emptyMessage = null) => {
    const container = document.getElementById('lyrics-content');
    const wrapper = document.getElementById('view-lyrics');
    if (!container || !wrapper) return;

    container.innerHTML = '';
    activeLyricIndex = -1;
    wrapper.scrollTop = 0;

    if (emptyMessage || lines.length === 0) {
        container.style.padding = '0';
        container.style.height = '100%';
        container.innerHTML = `<div class="lyrics-empty">${emptyMessage || 'SEM LETRA DISPONÍVEL<br>PARA ESTA FAIXA.'}</div>`;
        return;
    }

    container.style.padding = '';
    container.style.height = '';

    lines.forEach((line, idx) => {
        const p = document.createElement('p');
        p.classList.add('lyric-line');
        p.dataset.index = idx;
        if (line.isIntro) {
            p.classList.add('lyric-intro');
            p.innerHTML = '<span class="intro-dot"></span><span class="intro-dot"></span><span class="intro-dot"></span>';
        } else {
            p.innerText = line.text;
        }

        if (line.time === null) {
            p.classList.add('static-line');
        } else {
            p.addEventListener('click', () => {
                currentAudio.currentTime = line.time;
                syncLyrics(line.time, true);
                if (!isPlaying) playTrack();
            });
        }

        container.appendChild(p);
    });
};

const loadLyrics = async (lyricsUrl) => {
    const reqId = ++lyricsRequestId;
    currentLyrics = [];
    activeLyricIndex = -1;

    if (!lyricsUrl) {
        renderLyricsUI([], 'SEM LETRA DISPONÍVEL<br>PARA ESTA FAIXA.');
        return;
    }

    renderLyricsUI([], 'A CARREGAR LETRA...');

    try {
        const res = await fetch(lyricsUrl);
        if (!res.ok) throw new Error('Ficheiro de letra não encontrado');
        const text = await res.text();

        if (reqId !== lyricsRequestId) return;

        currentLyrics = parseLRC(text);
        renderLyricsUI(currentLyrics);
        syncLyrics(currentAudio.currentTime, true);
    } catch (err) {
        if (reqId !== lyricsRequestId) return;
        renderLyricsUI([], 'SEM LETRA DISPONÍVEL<br>PARA ESTA FAIXA.');
    }
};

const scrollToActiveLyric = (instant = false) => {
    const wrapper = document.getElementById('view-lyrics');
    if (!wrapper || wrapper.classList.contains('hidden')) return;

    const activeEl = wrapper.querySelector('.lyric-line.active');
    if (!activeEl) return;

    const targetTop = activeEl.offsetTop - (wrapper.clientHeight / 2) + (activeEl.clientHeight / 2);
    wrapper.scrollTo({
        top: Math.max(0, targetTop),
        behavior: instant ? 'auto' : 'smooth'
    });
};

const syncLyrics = (currentTime, forceScroll = false) => {
    if (currentLyrics.length === 0 || currentLyrics[0].time === null) return;

    let newIndex = -1;
    for (let i = 0; i < currentLyrics.length; i++) {
        if (currentTime >= currentLyrics[i].time) {
            newIndex = i;
        } else {
            break;
        }
    }

    if (newIndex !== activeLyricIndex || forceScroll) {
        activeLyricIndex = newIndex;
        const lines = document.querySelectorAll('#lyrics-content .lyric-line');
        lines.forEach((el, idx) => el.classList.toggle('active', idx === activeLyricIndex));
        if (activeLyricIndex !== -1) scrollToActiveLyric();
    }
};

// --- MOTOR DO PLAYER ---
const updatePlayerInfo = (track) => {
    document.getElementById('track-name').innerText = track.title;
    document.getElementById('track-artist').innerText = track.artist;
    document.getElementById('full-track-name').innerText = track.title;
    document.getElementById('full-track-artist').innerText = track.artist;

    const radioNow = document.getElementById('radio-now-playing');
    if (radioNow) radioNow.innerText = `NOW PLAYING: ${track.title} — ${track.artist}`;

    loadLyrics(track.lyrics);
};

const loadTrack = (fileUrl, autoPlay = false) => {
    currentAudio.src = fileUrl;
    currentAudio.load();
    document.querySelector('.progress-bar:not(.full-progress-bar)').style.width = '0%';
    document.querySelector('.full-progress-bar').style.width = '0%';

    const timeCurrent = document.getElementById('time-current');
    const timeDuration = document.getElementById('time-duration');
    if (timeCurrent) timeCurrent.innerText = '00:00';
    if (timeDuration) timeDuration.innerText = '00:00';

    if (autoPlay) playTrack();
    else pauseTrack();
};

const playTrack = () => {
    setupAudioVisualizer();
    currentAudio.play().then(() => {
        isPlaying = true;
        document.getElementById('play-pause').innerHTML = '❚❚';
        document.getElementById('full-play-pause').innerHTML = '❚❚';
        document.getElementById('view-lyrics')?.classList.add('is-playing');

        if ('mediaSession' in navigator) {
            navigator.mediaSession.playbackState = 'playing';
        }

        const radioStatus = document.getElementById('radio-status');
        if (radioStatus) radioStatus.innerText = 'ON AIR';
    }).catch(err => console.log("AutoPlay bloqueado:", err));
};

const pauseTrack = () => {
    currentAudio.pause();
    isPlaying = false;
    document.getElementById('play-pause').innerHTML = '►\uFE0E';
    document.getElementById('full-play-pause').innerHTML = '►\uFE0E';
    document.getElementById('view-lyrics')?.classList.remove('is-playing');

    if ('mediaSession' in navigator) {
        navigator.mediaSession.playbackState = 'paused';
    }

    const radioStatus = document.getElementById('radio-status');
    if (radioStatus) radioStatus.innerText = 'PAUSED';
};

const setupPlayer = () => {
    const miniPlayBtn = document.getElementById('play-pause');
    const miniProgressContainer = document.querySelector('.progress-container:not(.full-progress-container)');
    const miniProgressBar = document.querySelector('.progress-bar:not(.full-progress-bar)');

    const fullPlayBtn = document.getElementById('full-play-pause');
    const fullPrevBtn = document.getElementById('full-prev');
    const fullNextBtn = document.getElementById('full-next');
    const fullProgressContainer = document.querySelector('.full-progress-container');
    const fullProgressBar = document.querySelector('.full-progress-bar');

    const miniPlayerInfo = document.querySelector('.player-info');
    const fullPlayer = document.getElementById('full-player');
    const closePlayerBtn = document.getElementById('close-player');

    // Alternar Cover / Lyrics
    const btnCover = document.getElementById('btn-mode-cover');
    const btnLyrics = document.getElementById('btn-mode-lyrics');
    const viewCover = document.getElementById('view-cover-art');
    const viewLyrics = document.getElementById('view-lyrics');

    const setPlayerMode = (mode) => {
        if (!btnCover || !btnLyrics || !viewCover || !viewLyrics) return;

        btnCover.classList.toggle('active', mode === 'cover');
        btnLyrics.classList.toggle('active', mode === 'lyrics');
        viewCover.classList.toggle('hidden', mode !== 'cover');
        viewLyrics.classList.toggle('hidden', mode !== 'lyrics');

        if (mode === 'lyrics') {
            scrollToActiveLyric(true);
        }
    };

    if (btnCover) btnCover.addEventListener('click', () => setPlayerMode('cover'));
    if (btnLyrics) btnLyrics.addEventListener('click', () => setPlayerMode('lyrics'));

    // Shuffle
    const btnShuffle = document.getElementById('btn-shuffle');
    btnShuffle.addEventListener('click', () => {
        isShuffle = !isShuffle;
        btnShuffle.classList.toggle('active', isShuffle);
        if (isShuffle) {
            buildShuffleOrder();
        }
    });

    // Queue Drawer
    const queueDrawer = document.getElementById('queue-drawer');
    document.getElementById('btn-open-queue').addEventListener('click', () => {
        renderQueue();
        queueDrawer.classList.add('open');
    });
    document.getElementById('btn-close-queue').addEventListener('click', () => {
        queueDrawer.classList.remove('open');
    });

    // Abrir / fechar player gigante
    miniPlayerInfo.addEventListener('click', () => {
        fullPlayer.classList.add('open');
        setTimeout(() => scrollToActiveLyric(true), 50);
    });
    closePlayerBtn.addEventListener('click', () => {
        queueDrawer.classList.remove('open');
        fullPlayer.classList.remove('open');
    });

    const togglePlay = () => isPlaying ? pauseTrack() : playTrack();
    miniPlayBtn.addEventListener('click', togglePlay);
    fullPlayBtn.addEventListener('click', togglePlay);
    fullPrevBtn.addEventListener('click', playPrevTrack);
    fullNextBtn.addEventListener('click', playNextTrack);

    currentAudio.addEventListener('loadedmetadata', () => {
        const timeDuration = document.getElementById('time-duration');
        if (timeDuration) timeDuration.innerText = formatTime(currentAudio.duration);
    });

    currentAudio.addEventListener('timeupdate', () => {
        if (currentAudio.duration) {
            const progressPercent = (currentAudio.currentTime / currentAudio.duration) * 100;
            miniProgressBar.style.width = `${progressPercent}%`;
            fullProgressBar.style.width = `${progressPercent}%`;

            const timeCurrent = document.getElementById('time-current');
            if (timeCurrent) timeCurrent.innerText = formatTime(currentAudio.currentTime);

            syncLyrics(currentAudio.currentTime);
        }
    });

    const seekTrack = (e, container) => {
        if (currentAudio.duration) {
            currentAudio.currentTime = (e.offsetX / container.clientWidth) * currentAudio.duration;
            syncLyrics(currentAudio.currentTime, true);
        }
    };
    miniProgressContainer.addEventListener('click', (e) => seekTrack(e, miniProgressContainer));
    fullProgressContainer.addEventListener('click', (e) => seekTrack(e, fullProgressContainer));

    currentAudio.addEventListener('ended', playNextTrack);
};

document.addEventListener('DOMContentLoaded', initApp);