(() => {
  const tg = window.Telegram?.WebApp;
  if (tg) {
    tg.ready();
    tg.expand();
  }

  // Elements
  const video = document.getElementById('videoPlayer');
  const emptyOverlay = document.getElementById('emptyOverlay');
  const roomCodeDisplay = document.getElementById('roomCodeDisplay');
  const copyRoomBtn = document.getElementById('copyRoomBtn');
  const roomInput = document.getElementById('roomInput');
  const joinRoomBtn = document.getElementById('joinRoomBtn');
  const peersStatus = document.getElementById('peersStatus');
  const btnPlayPause = document.getElementById('btnPlayPause');
  const btnBack10 = document.getElementById('btnBack10');
  const btnFwd10 = document.getElementById('btnFwd10');
  const playerWrap = document.getElementById('playerWrap');
  const btnFullscreen = document.getElementById('btnFullscreen');
  const playerOverlay = document.getElementById('playerOverlay');
  const fsTapZone = document.getElementById('fsTapZone');
  const syncToast = document.getElementById('syncToast');
  const reactionLayer = document.getElementById('reactionLayer');

  const tabBtns = document.querySelectorAll('.tab-btn');
  const panelUrl = document.getElementById('panel-url');
  const panelYoutube = document.getElementById('panel-youtube');
  const panelP2p = document.getElementById('panel-p2p');
  const youtubeUrlInput = document.getElementById('youtubeUrlInput');
  const loadYoutubeBtn = document.getElementById('loadYoutubeBtn');
  const ytWrap = document.getElementById('ytWrap');
  const ytError = document.getElementById('ytError');
  const ytSeekRow = document.getElementById('ytSeekRow');
  const ytSeekRange = document.getElementById('ytSeekRange');
  const ytCurTime = document.getElementById('ytCurTime');
  const ytDurTime = document.getElementById('ytDurTime');
  const videoUrlInput = document.getElementById('videoUrlInput');
  const loadUrlBtn = document.getElementById('loadUrlBtn');
  const r2UploadBox = document.getElementById('r2UploadBox');
  const r2FileInput = document.getElementById('r2FileInput');
  const r2DisabledHint = document.getElementById('r2DisabledHint');
  const uploadProgressWrap = document.getElementById('uploadProgressWrap');
  const uploadProgressBar = document.getElementById('uploadProgressBar');
  const uploadProgressText = document.getElementById('uploadProgressText');
  const p2pFileInput = document.getElementById('p2pFileInput');
  const p2pStatus = document.getElementById('p2pStatus');
  const btnVoiceToggle = document.getElementById('btnVoiceToggle');
  const btnMicMute = document.getElementById('btnMicMute');
  const voiceVolumeBar = document.getElementById('voiceVolumeBar');
  const movieVolume = document.getElementById('movieVolume');
  const voiceVolume = document.getElementById('voiceVolume');
  const voiceAudio = document.getElementById('voiceAudio');

  // State
  let ws = null;
  let myPeerId = null;
  let roomId = resolveInitialRoom();
  let currentMode = 'url'; // 'url' | 'youtube' | 'p2p'
  let isP2PHost = false;
  let p2pHostId = null;
  let suppressSync = false;
  let localStream = null;
  let iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];
  const peerConnections = new Map(); // remotePeerId -> RTCPeerConnection
  const voiceConnections = new Map(); // remotePeerId -> RTCPeerConnection
  let voiceStream = null;
  let voiceEnabled = false;
  let micMuted = false;
  let ytPlayer = null;
  let ytReady = false;
  let ytPlaying = false;
  let ytVideoId = '';
  let ytLoadToken = 0;
  let ytTarget = { playing: false, time: 0, at: Date.now() };
  let ytApiPromise = null;
  let ytSeeking = false;
  let ytNudgeCount = 0;

  const userName =
    tg?.initDataUnsafe?.user?.first_name ||
    `Viewer-${Math.floor(100 + Math.random() * 900)}`;

  function resolveInitialRoom() {
    const params = new URLSearchParams(window.location.search);
    const fromQuery = params.get('room');
    const fromStart = tg?.initDataUnsafe?.start_param?.replace(/^room_/i, '');
    const raw = (fromQuery || fromStart || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (raw) return raw.slice(0, 16);
    return Math.random().toString(36).slice(2, 8).toUpperCase();
  }

  function showToast(msg) {
    syncToast.textContent = msg;
  }

  // ----------------------------- YouTube (synced) -----------------------------
  function parseYouTubeId(input) {
    const raw = String(input || '').trim();
    if (!raw) return null;
    let s = raw;
    if (!/^https?:\/\//i.test(s)) {
      if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
      if (/^(www\.|m\.)?(youtube\.com|youtu\.be|youtube-nocookie\.com)\//i.test(s)) s = `https://${s}`;
      else return null;
    }
    let u;
    try {
      u = new URL(s);
    } catch {
      return null;
    }
    const host = u.hostname.toLowerCase().replace(/^www\.|^m\.|^music\./, '');
    if (host !== 'youtube.com' && host !== 'youtu.be' && host !== 'youtube-nocookie.com') return null;
    let id = '';
    if (host === 'youtu.be') {
      id = u.pathname.split('/').filter(Boolean)[0] || '';
    } else if (u.pathname === '/watch') {
      id = u.searchParams.get('v') || '';
    } else {
      const m = u.pathname.match(/^\/(?:embed|shorts|live|v|e)\/([^/?#]+)/);
      if (m) id = m[1];
    }
    return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
  }

  function ytEmbedErrorText(code) {
    switch (Number(code)) {
      case 2: return 'That link is not a playable video. Try another YouTube link.';
      case 5: return 'This video can’t play inside Telegram. Try another link.';
      case 100: return 'Video not found. It may be private or deleted — try another link.';
      case 101:
      case 150: return 'This video blocks embedding, so it can’t be played here. Try another link.';
      case 152:
      case 153: return 'YouTube refused to play this video here. Try another link.';
      default: return 'This video can’t be played here. Try another link.';
    }
  }

  function loadYouTubeApi(timeoutMs = 10000) {
    if (window.YT && window.YT.Player) return Promise.resolve(window.YT);
    if (ytApiPromise) return ytApiPromise;
    ytApiPromise = new Promise((resolve, reject) => {
      let done = false;
      const finish = (fn) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        fn();
      };
      const timer = setTimeout(() => {
        finish(() => {
          ytApiPromise = null;
          reject(new Error('youtube-timeout'));
        });
      }, timeoutMs);
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        try { prev?.(); } catch { /* ignore */ }
        finish(() => {
          if (window.YT && window.YT.Player) resolve(window.YT);
          else {
            ytApiPromise = null;
            reject(new Error('youtube-missing'));
          }
        });
      };
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      tag.async = true;
      tag.onerror = () => {
        finish(() => {
          ytApiPromise = null;
          reject(new Error('youtube-load-failed'));
        });
      };
      document.head.appendChild(tag);
    });
    return ytApiPromise;
  }

  function getExpectedYtTime() {
    if (!ytTarget.playing) return ytTarget.time;
    return ytTarget.time + Math.max(0, (Date.now() - ytTarget.at) / 1000);
  }

  function setYtTarget(playing, time, at = Date.now()) {
    ytTarget = {
      playing: Boolean(playing),
      time: Math.max(0, Number.isFinite(Number(time)) ? Number(time) : 0),
      at,
    };
    ytNudgeCount = 0;
  }

  function formatTime(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    if (m >= 60) return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
    return `${m}:${String(r).padStart(2, '0')}`;
  }

  function updateYtSeekUI() {
    const show = currentMode === 'youtube' && ytReady && ytError.classList.contains('hidden');
    ytSeekRow.classList.toggle('hidden', !show);
    if (!show) return;
    let dur = 0;
    try {
      dur = Number(ytPlayer?.getDuration?.() ?? 0);
    } catch { /* ignore */ }
    if (!Number.isFinite(dur) || dur < 0) dur = 0;
    const cur = Math.min(getYtPosition(), dur || getYtPosition());
    ytDurTime.textContent = formatTime(dur);
    if (!ytSeeking) {
      ytSeekRange.max = String(dur || 0);
      ytSeekRange.value = String(cur);
      ytCurTime.textContent = formatTime(cur);
    }
  }

  function getYtPosition() {
    // While the room expects playback but this phone hasn't started yet
    // (cued / waiting on autoplay), report the room's expected position.
    if (ytTarget.playing && !ytPlaying) return getExpectedYtTime();
    try {
      if (ytPlayer && ytReady) {
        const t = Number(ytPlayer.getCurrentTime?.() ?? 0);
        if (Number.isFinite(t)) return Math.max(0, t);
      }
    } catch { /* ignore */ }
    return getExpectedYtTime();
  }

  function showYtError(msg) {
    ytError.textContent = msg;
    ytError.classList.remove('hidden');
  }

  function hideYtError() {
    ytError.textContent = '';
    ytError.classList.add('hidden');
  }

  function destroyYouTubePlayer() {
    ytLoadToken++;
    try { ytPlayer?.destroy?.(); } catch { /* ignore */ }
    ytPlayer = null;
    ytReady = false;
    ytPlaying = false;
    ytVideoId = '';
    ytWrap.innerHTML = '';
    ytWrap.classList.add('hidden');
    ytSeeking = false;
    hideYtError();
    updateYtSeekUI();
    updatePlayButton();
  }

  function applyYouTubeTarget(seekThreshold = 0.5) {
    if (currentMode !== 'youtube' || !ytReady || !ytPlayer) return;
    const expected = getExpectedYtTime();
    let pos = 0;
    let st = -1;
    try {
      pos = Number(ytPlayer.getCurrentTime?.() ?? 0);
      st = Number(ytPlayer.getPlayerState?.() ?? -1);
    } catch {
      return;
    }
    try {
      if (Math.abs(pos - expected) > seekThreshold) {
        ytPlayer.seekTo?.(expected, true);
      }
      if (ytTarget.playing) {
        if (st !== 1) ytPlayer.playVideo?.();
      } else if (st === 1) {
        ytPlayer.pauseVideo?.();
      }
    } catch { /* ignore */ }
    ytPlaying = ytTarget.playing;
    updatePlayButton();
  }

  function loadYouTube(videoUrl, shouldPlay = false, startTime = 0) {
    const videoId = parseYouTubeId(videoUrl);
    if (!videoId) {
      showToast('That doesn’t look like a YouTube link. Paste a watch, youtu.be, shorts or live link.');
      return;
    }
    destroyYouTubePlayer();
    const token = ytLoadToken;
    currentMode = 'youtube';
    ytVideoId = videoId;
    ytPlaying = Boolean(shouldPlay);
    setYtTarget(shouldPlay, startTime);
    updatePlayButton();
    youtubeUrlInput.value = videoUrl;
    emptyOverlay.classList.add('hidden');
    ytWrap.classList.remove('hidden');

    // Stop any HTML5 video/audio so it can't overlap the YouTube player.
    try {
      video.pause();
      video.srcObject = null;
      video.removeAttribute('src');
      video.load();
    } catch { /* ignore */ }

    const host = document.createElement('div');
    host.style.width = '100%';
    host.style.height = '100%';
    ytWrap.appendChild(host);

    let player = null;
    loadYouTubeApi()
      .then((YT) => {
        if (token !== ytLoadToken || !host.isConnected) return;
        player = new YT.Player(host, {
          width: '100%',
          height: '100%',
          videoId,
          playerVars: {
            playsinline: 1,
            controls: 0,
            disablekb: 1,
            modestbranding: 1,
            rel: 0,
            fs: 0,
            iv_load_policy: 3,
            enablejsapi: 1,
            autoplay: 0,
            origin: location.origin,
          },
          events: {
            onReady: () => {
              if (token !== ytLoadToken) return;
              ytPlayer = player;
              ytReady = true;
              hideYtError();
              applyYouTubeTarget();
              updateYtSeekUI();
            },
            onStateChange: (ev) => {
              if (token !== ytLoadToken) return;
              const st = Number(ev?.data);
              if (st === 1) {
                ytPlaying = true;
                ytNudgeCount = 0;
                updatePlayButton();
                updateYtSeekUI();
              } else if (st === 2 || st === 5) {
                ytPlaying = false;
                updatePlayButton();
                updateYtSeekUI();
              } else if (st === 3) {
                updateYtSeekUI();
              } else if (st === 0) {
                // Reached the end — park both phones paused at the start.
                ytPlaying = false;
                setYtTarget(false, 0);
                updatePlayButton();
                wsSend({ type: 'sync', action: 'pause', currentTime: 0 });
              }
            },
            onError: (ev) => {
              if (token !== ytLoadToken) return;
              ytPlaying = false;
              updatePlayButton();
              showYtError(ytEmbedErrorText(ev?.data));
              ytSeekRow.classList.add('hidden');
              showFsUi(false);
              try { player?.pauseVideo?.(); } catch { /* ignore */ }
            },
          },
        });
        if (token !== ytLoadToken) {
          try { player.destroy?.(); } catch { /* ignore */ }
          return;
        }
        ytPlayer = player;
      })
      .catch((err) => {
        if (token !== ytLoadToken) return;
        const m = String(err?.message || err || '');
        showYtError(
          m === 'youtube-timeout' || m === 'youtube-load-failed' || m === 'youtube-missing'
            ? 'YouTube could not load. Check your internet and try again.'
            : 'Could not start the YouTube player. Try another link.'
        );
      });
  }

  function applyYouTubeSync(action, targetTime, playing, byName) {
    const time = Number.isFinite(Number(targetTime)) ? Math.max(0, Number(targetTime)) : getExpectedYtTime();
    const wantPlay =
      typeof playing === 'boolean'
        ? playing
        : action === 'play'
          ? true
          : action === 'pause'
            ? false
            : ytTarget.playing;
    setYtTarget(wantPlay, time);
    ytPlaying = wantPlay;
    updatePlayButton();
    if (ytReady && ytPlayer) {
      try {
        const local = Number(ytPlayer.getCurrentTime?.() ?? 0);
        if (action === 'seek' || Math.abs(local - time) > 1.2) {
          ytPlayer.seekTo?.(time, true);
        }
        if (wantPlay) ytPlayer.playVideo?.();
        else ytPlayer.pauseVideo?.();
      } catch { /* ignore */ }
    }
    if (byName) {
      const verb = action === 'seek' ? 'seeked' : action === 'play' ? 'played' : action === 'pause' ? 'paused' : 'synced';
      showToast(`${byName} ${verb}`);
    }
  }

  function updatePlayButton() {
    const playing = currentMode === 'youtube' ? ytPlaying : !video.paused;
    btnPlayPause.textContent = playing ? '⏸ Pause' : '▶ Play';
  }

  function updatePeersUI(peers) {
    if (!peers || peers.length === 0) {
      peersStatus.textContent = 'Waiting for partner...';
      return;
    }
    const names = peers.map((p) => (p.id === myPeerId ? `${p.name} (you)` : p.name));
    peersStatus.textContent = `Online (${peers.length}): ${names.join(', ')}`;
  }

  function switchTab(mode) {
    tabBtns.forEach((b) => b.classList.toggle('active', b.dataset.tab === mode));
    panelUrl.classList.toggle('active', mode === 'url');
    panelYoutube.classList.toggle('active', mode === 'youtube');
    panelP2p.classList.toggle('active', mode === 'p2p');
    refreshFsModeClass();
  }

  tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Load server config (R2 & ICE servers)
  fetch('/api/config')
    .then((r) => r.json())
    .then((cfg) => {
      if (Array.isArray(cfg.iceServers) && cfg.iceServers.length) {
        iceServers = cfg.iceServers;
      }
      if (cfg.r2Enabled) {
        r2UploadBox.classList.remove('hidden');
      } else {
        r2DisabledHint.classList.remove('hidden');
      }
    })
    .catch(() => {
      r2DisabledHint.classList.remove('hidden');
    });

  // WebSocket Connection
  function connectWS() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${proto}//${location.host}/ws`);

    ws.addEventListener('open', () => {
      roomCodeDisplay.textContent = roomId;
      roomInput.value = roomId;
      ws.send(JSON.stringify({ type: 'join', roomId, name: userName }));
      showToast(`Joined room ${roomId}`);
    });

    ws.addEventListener('message', async (ev) => {
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }

      switch (msg.type) {
        case 'welcome': {
          myPeerId = msg.peerId;
          const st = msg.state;
          currentMode = st.mode;
          p2pHostId = st.p2pHostId;
          updatePeersUI(st.peers);
          switchTab(currentMode);

          if (currentMode !== 'youtube' && (ytPlayer || ytVideoId)) {
            destroyYouTubePlayer();
          }
          if (currentMode === 'url' && st.videoUrl) {
            loadVideoUrl(st.videoUrl, st.playing, st.currentTime);
          } else if (currentMode === 'youtube' && st.videoUrl) {
            loadYouTube(st.videoUrl, st.playing, st.currentTime);
          } else if (currentMode === 'p2p' && p2pHostId && p2pHostId !== myPeerId) {
            p2pStatus.textContent = 'Host is streaming P2P. Connecting...';
            wsSend({ type: 'p2p-request-offer', targetId: p2pHostId });
          }
          break;
        }

        case 'peer-joined':
          updatePeersUI(msg.peers);
          showToast(`${msg.peer.name} joined`);
          if (isP2PHost && localStream) {
            await createOfferForPeer(msg.peer.id);
          }
          if (voiceEnabled && voiceStream) {
            await createVoiceOffer(msg.peer.id);
          }
          break;

        case 'peer-left':
          updatePeersUI(msg.peers);
          closePeerConnection(msg.peerId);
          closeVoiceConnection(msg.peerId);
          showToast(`${msg.name} left`);
          if (msg.p2pHostId === null && currentMode === 'p2p' && !isP2PHost) {
            p2pStatus.textContent = 'P2P host disconnected.';
          }
          break;

        case 'url-changed':
          cleanupP2P();
          if (ytPlayer || ytVideoId) destroyYouTubePlayer();
          currentMode = 'url';
          switchTab('url');
          loadVideoUrl(msg.videoUrl, false, 0);
          showToast(`${msg.by} loaded a video`);
          break;

        case 'youtube-changed':
          cleanupP2P();
          currentMode = 'youtube';
          switchTab('youtube');
          loadYouTube(msg.videoUrl, false, 0);
          showToast(`${msg.by} loaded a YouTube video`);
          break;

        case 'sync': {
          if (currentMode === 'youtube') {
            applyYouTubeSync(msg.action, msg.currentTime, msg.playing, msg.by);
            return;
          }
          // If P2P viewer receives a sync command or host receives viewer's control request
          if (currentMode === 'p2p' && !isP2PHost) {
            // Viewer's MediaStream follows host's stream automatically; just update toast
            showToast(`${msg.by}: ${msg.action}`);
            return;
          }

          applySyncToPlayer(msg.action, msg.currentTime, msg.by);
          break;
        }

        case 'p2p-host-ready':
          if (ytPlayer || ytVideoId) destroyYouTubePlayer();
          try { video.pause(); } catch { /* ignore */ }
          currentMode = 'p2p';
          isP2PHost = false;
          p2pHostId = msg.hostId;
          switchTab('p2p');
          p2pStatus.textContent = `${msg.hostName} started P2P stream. Connecting...`;
          wsSend({ type: 'p2p-request-offer', targetId: msg.hostId });
          break;

        case 'p2p-request-offer':
          if (isP2PHost && localStream) {
            await createOfferForPeer(msg.requesterId);
          }
          break;

        case 'webrtc-offer':
          await handleOffer(msg.senderId, msg.sdp);
          break;

        case 'webrtc-answer':
          await handleAnswer(msg.senderId, msg.sdp);
          break;

        case 'webrtc-ice':
          await handleIce(msg.senderId, msg.candidate);
          break;

        case 'voice-ready':
          showToast(`${msg.senderName} joined voice`);
          if (voiceEnabled && voiceStream) {
            await createVoiceOffer(msg.senderId);
          }
          break;

        case 'voice-offer':
          await handleVoiceOffer(msg.senderId, msg.sdp);
          break;

        case 'voice-answer':
          await handleVoiceAnswer(msg.senderId, msg.sdp);
          break;

        case 'voice-ice':
          await handleVoiceIce(msg.senderId, msg.candidate);
          break;

        case 'voice-leave':
          closeVoiceConnection(msg.senderId);
          showToast(`${msg.senderName} left voice`);
          break;

        case 'reaction':
          spawnReaction(msg.emoji);
          break;
      }
    });

    ws.addEventListener('close', () => {
      showToast('Disconnected — reconnecting...');
      setTimeout(connectWS, 2000);
    });
  }

  function wsSend(payload) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  // Video URL & Sync logic
  function loadVideoUrl(url, shouldPlay = false, startTime = 0) {
    if (!url) return;
    if (ytPlayer || ytVideoId) destroyYouTubePlayer();
    videoUrlInput.value = url;
    video.srcObject = null;
    video.src = url;
    emptyOverlay.classList.add('hidden');

    video.addEventListener(
      'loadedmetadata',
      () => {
        suppressSync = true;
        if (startTime > 0 && Number.isFinite(startTime)) {
          video.currentTime = startTime;
        }
        if (shouldPlay) {
          video.play().catch(() => {});
        }
        updatePlayButton();
        setTimeout(() => {
          suppressSync = false;
        }, 300);
      },
      { once: true }
    );
  }

  function applySyncToPlayer(action, targetTime, byName) {
    suppressSync = true;
    if (typeof targetTime === 'number' && Number.isFinite(targetTime)) {
      if (Math.abs(video.currentTime - targetTime) > 1.2 || action === 'seek') {
        video.currentTime = targetTime;
      }
    }
    if (action === 'play') {
      video.play().catch(() => {});
    } else if (action === 'pause') {
      video.pause();
    }
    updatePlayButton();
    showToast(`${byName} ${action === 'seek' ? 'seeked' : action + 'ed'}`);
    setTimeout(() => {
      suppressSync = false;
    }, 300);
  }

  // Native <video> events (when user taps native controls)
  video.addEventListener('play', () => {
    if (currentMode === 'youtube') return;
    updatePlayButton();
    if (suppressSync) return;
    if (currentMode === 'p2p' && !isP2PHost) return;
    wsSend({ type: 'sync', action: 'play', currentTime: video.currentTime });
  });

  video.addEventListener('pause', () => {
    if (currentMode === 'youtube') return;
    updatePlayButton();
    if (suppressSync) return;
    if (currentMode === 'p2p' && !isP2PHost) return;
    wsSend({ type: 'sync', action: 'pause', currentTime: video.currentTime });
  });

  video.addEventListener('seeked', () => {
    if (currentMode === 'youtube') return;
    if (suppressSync) return;
    if (currentMode === 'p2p' && !isP2PHost) return;
    wsSend({ type: 'sync', action: 'seek', currentTime: video.currentTime });
  });

  // Shared Control Bar buttons (work for URL, YouTube & P2P modes, even for P2P viewer!)
  btnPlayPause.addEventListener('click', () => {
    if (currentMode === 'youtube') {
      if (!ytReady && !ytPlayer) {
        showToast('YouTube player is still loading...');
        return;
      }
      const action = ytPlaying ? 'pause' : 'play';
      // Starting from a paused/blocked state resumes at the room's expected
      // position, not at whatever stale spot the local player was parked on.
      const pos = action === 'play' ? (ytPlaying ? getYtPosition() : getExpectedYtTime()) : getYtPosition();
      ytPlaying = action === 'play';
      setYtTarget(ytPlaying, pos);
      updatePlayButton();
      try {
        if (action === 'play') {
          if (ytReady && Math.abs(Number(ytPlayer?.getCurrentTime?.() ?? 0) - pos) > 1) {
            ytPlayer?.seekTo?.(pos, true);
          }
          ytPlayer?.playVideo?.();
        } else {
          ytPlayer?.pauseVideo?.();
        }
      } catch { /* ignore */ }
      wsSend({ type: 'sync', action, currentTime: pos });
      return;
    }
    if (currentMode === 'p2p' && !isP2PHost) {
      const action = video.paused ? 'play' : 'pause';
      wsSend({ type: 'sync', action });
      if (action === 'play') video.play().catch(() => {});
      else video.pause();
      updatePlayButton();
      return;
    }
    if (video.paused) video.play().catch(() => {});
    else video.pause();
  });

  function seekYouTubeTo(pos, send = true) {
    const target = Math.max(0, Number(pos) || 0);
    const keepPlaying = ytTarget.playing;
    setYtTarget(keepPlaying, target);
    try { ytPlayer?.seekTo?.(target, true); } catch { /* ignore */ }
    ytSeekRange.value = String(target);
    ytCurTime.textContent = formatTime(target);
    if (send) wsSend({ type: 'sync', action: 'seek', currentTime: target });
  }

  function seekDelta(delta) {
    if (currentMode === 'youtube') {
      const base = ytPlaying ? getYtPosition() : getExpectedYtTime();
      seekYouTubeTo(base + delta);
      return;
    }
    if (currentMode === 'p2p' && !isP2PHost) {
      // Request host to seek relative to current
      wsSend({ type: 'sync', action: 'seek', currentTime: Math.max(0, video.currentTime + delta) });
      return;
    }
    video.currentTime = Math.max(0, video.currentTime + delta);
  }

  function youtubeTargetPlaying() {
    return ytTarget.playing;
  }

  btnBack10.addEventListener('click', () => seekDelta(-10));
  btnFwd10.addEventListener('click', () => seekDelta(10));

  // Fullscreen (YouTube's own controls are disabled for sync, so this is the
  // only fullscreen button in YouTube mode; it also works in URL/P2P modes).
  let fsUiTimer = null;
  let fsTapTimer = null;
  let fsLastTap = 0;
  let nativeFsActive = false;
  let tgFsRequested = false;

  function nativeFullscreenEl() {
    return document.fullscreenElement || document.webkitFullscreenElement || document.msFullscreenElement || null;
  }

  function isFsActive() {
    return playerWrap.classList.contains('fs-active');
  }

  function clearFsUiTimer() {
    if (fsUiTimer) {
      clearTimeout(fsUiTimer);
      fsUiTimer = null;
    }
  }

  function refreshFsModeClass() {
    const active = isFsActive();
    const yt = active && currentMode === 'youtube';
    playerWrap.classList.toggle('fs-yt', yt);
    if (active && !yt) {
      clearFsUiTimer();
      playerWrap.classList.remove('ui-hidden');
    }
  }

  function updateFullscreenButton() {
    btnFullscreen.textContent = isFsActive() ? '✕ Exit Full' : '⛶ Fullscreen';
  }

  function showFsUi(autoHide = true) {
    if (!isFsActive()) return;
    playerWrap.classList.remove('ui-hidden');
    clearFsUiTimer();
    if (autoHide && playerWrap.classList.contains('fs-yt')) {
      fsUiTimer = setTimeout(() => {
        fsUiTimer = null;
        if (isFsActive() && playerWrap.classList.contains('fs-yt')) {
          playerWrap.classList.add('ui-hidden');
        }
      }, 3500);
    }
  }

  function toggleFsUi() {
    if (!playerWrap.classList.contains('fs-yt')) return;
    if (playerWrap.classList.contains('ui-hidden')) showFsUi(true);
    else {
      playerWrap.classList.add('ui-hidden');
      clearFsUiTimer();
    }
  }

  function enterFullscreen() {
    playerWrap.classList.add('fs-active');
    document.body.classList.add('fs-lock');
    refreshFsModeClass();

    // 1) Telegram fullscreen: hides the Mini App header + phone status bar so
    //    the video really is edge-to-edge like the YouTube app.
    if (tg?.requestFullscreen && !tg.isFullscreen) {
      try {
        const r = tg.requestFullscreen();
        if (r && typeof r.then === 'function') r.catch(() => {});
        tgFsRequested = true;
      } catch { /* ignore */ }
    }

    // 2) Native element fullscreen where the webview allows it. If it rejects
    //    or doesn't exist (iPhone Safari), the CSS fs-active shell still fills
    //    the whole Mini App viewport.
    const request = playerWrap.requestFullscreen || playerWrap.webkitRequestFullscreen || playerWrap.msRequestFullscreen;
    if (request) {
      try {
        const r = request.call(playerWrap);
        if (r && typeof r.then === 'function') {
          r.then(() => {
            nativeFsActive = true;
            updateFullscreenButton();
          }).catch(() => {});
        } else {
          nativeFsActive = Boolean(nativeFullscreenEl());
        }
      } catch { /* ignore */ }
    }
    showFsUi(true);
    updateFullscreenButton();
  }

  function exitFullscreen() {
    if (!isFsActive()) return;
    clearFsUiTimer();
    if (fsTapTimer) {
      clearTimeout(fsTapTimer);
      fsTapTimer = null;
      fsLastTap = 0;
    }
    playerWrap.classList.remove('fs-active', 'fs-yt', 'ui-hidden');
    document.body.classList.remove('fs-lock');

    if (nativeFsActive || nativeFullscreenEl()) {
      const fn = document.exitFullscreen || document.webkitExitFullscreen || document.msExitFullscreen;
      if (fn) {
        try {
          const r = fn.call(document);
          if (r && typeof r.catch === 'function') r.catch(() => {});
        } catch { /* ignore */ }
      }
    }
    nativeFsActive = false;

    if (tgFsRequested && tg?.exitFullscreen) {
      try {
        const r = tg.exitFullscreen();
        if (r && typeof r.catch === 'function') r.catch(() => {});
      } catch { /* ignore */ }
    }
    tgFsRequested = false;
    updateFullscreenButton();
  }

  function toggleFullscreen() {
    if (isFsActive()) exitFullscreen();
    else enterFullscreen();
  }

  function onNativeFullscreenChange() {
    // If native fullscreen was active and the user backed out with the system
    // button/gesture, tear down the rest (Telegram fullscreen + CSS classes).
    if (nativeFsActive && !nativeFullscreenEl()) {
      exitFullscreen();
      return;
    }
    updateFullscreenButton();
  }

  btnFullscreen.addEventListener('click', toggleFullscreen);
  document.addEventListener('fullscreenchange', onNativeFullscreenChange);
  document.addEventListener('webkitfullscreenchange', onNativeFullscreenChange);

  if (tg?.onEvent) {
    try {
      tg.onEvent('fullscreenChanged', () => {
        if (!tg.isFullscreen && isFsActive()) {
          // User left Telegram fullscreen (back button) while our CSS shell is up.
          exitFullscreen();
        }
      });
    } catch { /* older Telegram clients */ }
  }

  // In YouTube fullscreen the video fills the screen and our controls float on
  // top. Tap once to hide/show them, double-tap left/right to seek -10s/+10s.
  fsTapZone.addEventListener('click', (ev) => {
    if (!playerWrap.classList.contains('fs-yt')) return;
    const now = Date.now();
    if (now - fsLastTap < 320) {
      if (fsTapTimer) {
        clearTimeout(fsTapTimer);
        fsTapTimer = null;
      }
      fsLastTap = 0;
      const rect = fsTapZone.getBoundingClientRect();
      const left = ev.clientX < rect.left + rect.width / 2;
      seekDelta(left ? -10 : 10);
      showFsUi(true);
      return;
    }
    fsLastTap = now;
    fsTapTimer = setTimeout(() => {
      fsTapTimer = null;
      fsLastTap = 0;
      toggleFsUi();
    }, 280);
  });

  playerOverlay.addEventListener('click', () => {
    if (isFsActive()) showFsUi(true);
  });
  playerOverlay.addEventListener('input', () => {
    if (isFsActive()) showFsUi(true);
  });
  playerOverlay.addEventListener('change', () => {
    if (isFsActive()) showFsUi(true);
  });

  // Shared YouTube timeline scrubber (works from either phone)
  ytSeekRange.addEventListener('input', () => {
    ytSeeking = true;
    const v = Number(ytSeekRange.value) || 0;
    ytCurTime.textContent = formatTime(v);
  });
  ytSeekRange.addEventListener('change', () => {
    const v = Number(ytSeekRange.value) || 0;
    ytSeeking = false;
    seekYouTubeTo(v);
  });

  // Room controls
  copyRoomBtn.addEventListener('click', () => {
    navigator.clipboard?.writeText(roomId).then(() => showToast(`Copied ${roomId}`));
  });

  joinRoomBtn.addEventListener('click', () => {
    const next = roomInput.value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!next) return;
    roomId = next;
    cleanupP2P();
    wsSend({ type: 'join', roomId, name: userName });
  });

  // Load URL (YouTube links pasted here automatically use the synced YouTube player)
  loadUrlBtn.addEventListener('click', () => {
    const url = videoUrlInput.value.trim();
    if (!url) return;
    cleanupP2P();
    if (parseYouTubeId(url)) {
      switchTab('youtube');
      loadYouTube(url, false, 0);
      wsSend({ type: 'set-youtube', videoUrl: url });
      showToast('YouTube video shared with room');
      return;
    }
    currentMode = 'url';
    isP2PHost = false;
    loadVideoUrl(url, false, 0);
    wsSend({ type: 'set-url', videoUrl: url });
    showToast('Video URL shared with room');
  });

  // Load YouTube
  loadYoutubeBtn.addEventListener('click', () => {
    const url = youtubeUrlInput.value.trim();
    if (!parseYouTubeId(url)) {
      showToast('Paste a valid YouTube link (youtube.com/watch?v=… or youtu.be/…)');
      youtubeUrlInput.focus();
      return;
    }
    cleanupP2P();
    switchTab('youtube');
    loadYouTube(url, false, 0);
    wsSend({ type: 'set-youtube', videoUrl: url });
    showToast('YouTube video shared with room');
  });

  youtubeUrlInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') loadYoutubeBtn.click();
  });
  videoUrlInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') loadUrlBtn.click();
  });

  function uploadWithProgress(url, headers, body, onBytes) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', url);
      xhr.timeout = 180000;
      for (const [k, v] of Object.entries(headers)) {
        xhr.setRequestHeader(k, v);
      }
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable && onBytes) onBytes(e.loaded);
      };
      xhr.onload = () => {
        let data = {};
        try {
          data = JSON.parse(xhr.responseText || '{}');
        } catch {}
        if (xhr.status >= 200 && xhr.status < 300) {
          resolve(data);
        } else {
          reject(new Error(data.error || `HTTP ${xhr.status}`));
        }
      };
      xhr.onerror = () => reject(new Error('Network error during upload'));
      xhr.ontimeout = () => reject(new Error('Upload timed out — check your connection and try again'));
      xhr.onabort = () => reject(new Error('Upload cancelled'));
      xhr.send(body);
    });
  }

  function formatMB(bytes) {
    return (bytes / (1024 * 1024)).toFixed(1);
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  // Same-origin chunked upload through server (zero CORS issues)
  // 8 MB parts, 4 in parallel + automatic retries => much faster uploads for big movies.
  r2FileInput.addEventListener('change', async () => {
    const file = r2FileInput.files?.[0];
    if (!file) return;

    uploadProgressWrap.classList.remove('hidden');
    uploadProgressBar.style.width = '0%';
    uploadProgressText.textContent = `0% (0 / ${formatMB(file.size)} MB)`;

    const CHUNK_SIZE = 8 * 1024 * 1024; // 8 MB parts (S3 minimum is 5 MB)
    const UPLOAD_CONCURRENCY = 4; // parallel part uploads
    const PART_RETRIES = 3;
    let multipartKey = '';
    let multipartUploadId = '';
    let uploadFailed = false;

    const updateProgressUI = (uploadedBytes) => {
      if (uploadFailed) return;
      const clamped = Math.min(uploadedBytes, file.size);
      const pct = Math.round((clamped / file.size) * 100);
      uploadProgressBar.style.width = `${pct}%`;
      uploadProgressText.textContent = `${pct}% (${formatMB(clamped)} / ${formatMB(file.size)} MB)`;
    };

    try {
      let streamUrl = '';

      if (file.size <= CHUNK_SIZE) {
        const data = await uploadWithProgress(
          '/api/s3/upload-small',
          {
            'Content-Type': 'application/octet-stream',
            'x-file-name': file.name,
            'x-file-type': file.type || 'video/mp4',
            'x-room-id': roomId,
          },
          file,
          (loaded) => updateProgressUI(loaded)
        );
        streamUrl = data.streamUrl;
        updateProgressUI(file.size);
      } else {
        const startRes = await fetch('/api/s3/multipart/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            filename: file.name,
            contentType: file.type || 'video/mp4',
            roomId,
          }),
        });
        const startData = await startRes.json();
        if (!startRes.ok) throw new Error(startData.error || 'Failed to start upload');

        multipartKey = startData.key;
        multipartUploadId = startData.uploadId;

        const totalParts = Math.ceil(file.size / CHUNK_SIZE);
        const partSizes = [];
        for (let i = 0; i < totalParts; i++) {
          const start = i * CHUNK_SIZE;
          partSizes.push(Math.min(CHUNK_SIZE, file.size - start));
        }
        const parts = new Array(totalParts);
        const partLoaded = new Array(totalParts).fill(0);

        const updateFromParts = () => {
          let uploaded = 0;
          for (let i = 0; i < totalParts; i++) {
            uploaded += Math.min(partLoaded[i] || 0, partSizes[i]);
          }
          updateProgressUI(uploaded);
        };

        const uploadPart = async (index) => {
          const start = index * CHUNK_SIZE;
          const end = Math.min(start + CHUNK_SIZE, file.size);
          const chunk = file.slice(start, end);
          let lastErr = null;

          for (let attempt = 1; attempt <= PART_RETRIES; attempt++) {
            try {
              partLoaded[index] = 0;
              const partData = await uploadWithProgress(
                '/api/s3/multipart/part',
                {
                  'Content-Type': 'application/octet-stream',
                  'x-s3-key': multipartKey,
                  'x-upload-id': multipartUploadId,
                  'x-part-number': String(index + 1),
                },
                chunk,
                (loaded) => {
                  partLoaded[index] = loaded;
                  updateFromParts();
                }
              );
              if (!partData || !partData.ETag) throw new Error(`Part ${index + 1} missing ETag`);
              partLoaded[index] = partSizes[index];
              updateFromParts();
              return {
                ETag: partData.ETag,
                PartNumber: partData.PartNumber || index + 1,
              };
            } catch (err) {
              lastErr = err;
              if (attempt < PART_RETRIES) await sleep(600 * attempt);
            }
          }
          throw lastErr || new Error(`Part ${index + 1} failed`);
        };

        let nextPart = 0;
        const worker = async () => {
          while (true) {
            const index = nextPart++;
            if (index >= totalParts) return;
            parts[index] = await uploadPart(index);
          }
        };
        const workers = [];
        for (let w = 0; w < Math.min(UPLOAD_CONCURRENCY, totalParts); w++) {
          workers.push(worker());
        }
        await Promise.all(workers);
        updateProgressUI(file.size);

        uploadProgressText.textContent = 'Finalizing...';
        const completeRes = await fetch('/api/s3/multipart/complete', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            key: multipartKey,
            uploadId: multipartUploadId,
            parts,
          }),
        });
        const completeData = await completeRes.json();
        if (!completeRes.ok) throw new Error(completeData.error || 'Failed to finalize upload');
        streamUrl = completeData.streamUrl;
      }

      uploadProgressText.textContent = 'Uploaded 100%! Loading stream...';
      cleanupP2P();
      if (ytPlayer || ytVideoId) destroyYouTubePlayer();
      currentMode = 'url';
      loadVideoUrl(streamUrl, false, 0);
      wsSend({ type: 'set-url', videoUrl: streamUrl });
    } catch (err) {
      uploadFailed = true;
      if (multipartKey && multipartUploadId) {
        fetch('/api/s3/multipart/abort', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key: multipartKey, uploadId: multipartUploadId }),
        }).catch(() => {});
      }
      uploadProgressText.textContent = `Upload failed: ${err.message}`;
    }
  });

  // Direct P2P (WebRTC)
  p2pFileInput.addEventListener('change', () => {
    const file = p2pFileInput.files?.[0];
    if (!file) return;

    const captureFn = video.captureStream || video.mozCaptureStream;
    if (!captureFn) {
      p2pStatus.textContent =
        'Your current browser/WebView does not support video.captureStream(). Please use Cloud/Link mode or open in Android Chrome.';
      return;
    }

    cleanupP2P();
    if (ytPlayer || ytVideoId) destroyYouTubePlayer();
    currentMode = 'p2p';
    isP2PHost = true;
    p2pHostId = myPeerId;

    const objectUrl = URL.createObjectURL(file);
    video.srcObject = null;
    video.src = objectUrl;
    emptyOverlay.classList.add('hidden');

    video.addEventListener(
      'canplay',
      () => {
        try {
          localStream = captureFn.call(video);
          p2pStatus.textContent = `Hosting P2P: ${file.name}. Waiting for partner to connect...`;
          wsSend({
            type: 'p2p-host-ready',
            playing: !video.paused,
            currentTime: video.currentTime,
          });
        } catch (err) {
          p2pStatus.textContent = `Failed to capture stream: ${err.message}`;
        }
      },
      { once: true }
    );
  });

  function createPeerConnection(remotePeerId) {
    closePeerConnection(remotePeerId);
    const pc = new RTCPeerConnection({ iceServers });

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        wsSend({ type: 'webrtc-ice', targetId: remotePeerId, candidate: ev.candidate });
      }
    };

    pc.ontrack = (ev) => {
      if (!isP2PHost && ev.streams?.[0]) {
        video.src = '';
        video.srcObject = ev.streams[0];
        emptyOverlay.classList.add('hidden');
        p2pStatus.textContent = 'Connected to partner P2P stream! (0 bytes stored on device)';
        video.play().catch(() => {});
        updatePlayButton();
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        p2pStatus.textContent = isP2PHost
          ? 'Streaming live to partner!'
          : 'Receiving live P2P stream!';
      }
    };

    peerConnections.set(remotePeerId, pc);
    return pc;
  }

  async function createOfferForPeer(remotePeerId) {
    if (!localStream) return;
    const pc = createPeerConnection(remotePeerId);
    localStream.getTracks().forEach((track) => pc.addTrack(track, localStream));
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    wsSend({ type: 'webrtc-offer', targetId: remotePeerId, sdp: offer });
  }

  async function handleOffer(senderId, sdp) {
    const pc = createPeerConnection(senderId);
    await pc.setRemoteDescription(new RTCSessionDescription(sdp));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    wsSend({ type: 'webrtc-answer', targetId: senderId, sdp: answer });
  }

  async function handleAnswer(senderId, sdp) {
    const pc = peerConnections.get(senderId);
    if (pc) {
      await pc.setRemoteDescription(new RTCSessionDescription(sdp));
    }
  }

  async function handleIce(senderId, candidate) {
    const pc = peerConnections.get(senderId);
    if (pc && candidate) {
      await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
    }
  }

  function closePeerConnection(peerId) {
    const pc = peerConnections.get(peerId);
    if (pc) {
      pc.close();
      peerConnections.delete(peerId);
    }
  }

  function cleanupP2P() {
    for (const id of peerConnections.keys()) {
      closePeerConnection(id);
    }
    if (localStream) {
      localStream.getTracks().forEach((t) => t.stop());
      localStream = null;
    }
    isP2PHost = false;
  }

  // Voice Chat (WebRTC Audio-Only with independent volume sliders)
  movieVolume.addEventListener('input', () => {
    video.volume = Number(movieVolume.value);
  });

  voiceVolume.addEventListener('input', () => {
    voiceAudio.volume = Number(voiceVolume.value);
  });

  btnVoiceToggle.addEventListener('click', async () => {
    if (voiceEnabled) {
      stopVoice();
      return;
    }
    try {
      voiceStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: false,
        },
        video: false,
      });
      voiceEnabled = true;
      micMuted = false;
      btnVoiceToggle.textContent = '🎙️ Voice On';
      btnMicMute.textContent = '🔇 Mute';
      btnMicMute.classList.remove('hidden');
      voiceVolumeBar.classList.remove('hidden');
      wsSend({ type: 'voice-ready' });
      showToast('Voice chat enabled');
    } catch (err) {
      showToast(`Mic error: ${err.message}`);
    }
  });

  btnMicMute.addEventListener('click', () => {
    if (!voiceStream) return;
    micMuted = !micMuted;
    voiceStream.getAudioTracks().forEach((t) => {
      t.enabled = !micMuted;
    });
    btnMicMute.textContent = micMuted ? '🎤 Unmute' : '🔇 Mute';
  });

  function stopVoice() {
    voiceEnabled = false;
    for (const id of voiceConnections.keys()) {
      closeVoiceConnection(id);
    }
    if (voiceStream) {
      voiceStream.getTracks().forEach((t) => t.stop());
      voiceStream = null;
    }
    voiceAudio.srcObject = null;
    btnVoiceToggle.textContent = '🎙️ Voice Off';
    btnMicMute.classList.add('hidden');
    voiceVolumeBar.classList.add('hidden');
    wsSend({ type: 'voice-leave' });
    showToast('Voice chat off');
  }

  function createVoiceConnection(remotePeerId) {
    closeVoiceConnection(remotePeerId);
    const pc = new RTCPeerConnection({ iceServers });

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        wsSend({ type: 'voice-ice', targetId: remotePeerId, candidate: ev.candidate });
      }
    };

    pc.ontrack = (ev) => {
      if (ev.streams?.[0]) {
        voiceAudio.srcObject = ev.streams[0];
        voiceAudio.volume = Number(voiceVolume.value);
        voiceAudio.play().catch(() => {});
      }
    };

    if (voiceStream) {
      voiceStream.getTracks().forEach((track) => pc.addTrack(track, voiceStream));
    }

    voiceConnections.set(remotePeerId, pc);
    return pc;
  }

  async function createVoiceOffer(remotePeerId) {
    if (!voiceStream) return;
    const pc = createVoiceConnection(remotePeerId);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    wsSend({ type: 'voice-offer', targetId: remotePeerId, sdp: offer });
  }

  async function handleVoiceOffer(senderId, sdp) {
    const pc = createVoiceConnection(senderId);
    await pc.setRemoteDescription(new RTCSessionDescription(sdp));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    wsSend({ type: 'voice-answer', targetId: senderId, sdp: answer });
  }

  async function handleVoiceAnswer(senderId, sdp) {
    const pc = voiceConnections.get(senderId);
    if (pc) {
      await pc.setRemoteDescription(new RTCSessionDescription(sdp));
    }
  }

  async function handleVoiceIce(senderId, candidate) {
    const pc = voiceConnections.get(senderId);
    if (pc && candidate) {
      await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
    }
  }

  function closeVoiceConnection(peerId) {
    const pc = voiceConnections.get(peerId);
    if (pc) {
      pc.close();
      voiceConnections.delete(peerId);
    }
  }

  // Floating reactions
  document.querySelectorAll('.react-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const emoji = btn.dataset.emoji;
      spawnReaction(emoji);
      wsSend({ type: 'reaction', emoji });
    });
  });

  function spawnReaction(emoji) {
    const el = document.createElement('div');
    el.className = 'floating-emoji';
    el.textContent = emoji;
    el.style.left = `${15 + Math.random() * 70}%`;
    reactionLayer.appendChild(el);
    setTimeout(() => el.remove(), 1900);
  }

  // Keep the YouTube player in step with the room (correct drift every 2s)
  setInterval(() => {
    if (currentMode !== 'youtube' || !ytReady || !ytPlayer) return;
    let st = -1;
    let pos = 0;
    try {
      st = Number(ytPlayer.getPlayerState?.() ?? -1);
      pos = Number(ytPlayer.getCurrentTime?.() ?? 0);
    } catch {
      return;
    }
    const expected = getExpectedYtTime();
    try {
      if (ytTarget.playing) {
        if (st === 1) {
          if (Math.abs(pos - expected) > 2) ytPlayer.seekTo?.(expected, true);
        } else if (st === 2 || st === 5) {
          // Play was requested but the player is sitting paused/cued. Nudge it
          // a couple of times; if the browser blocks autoplay, ask for a tap.
          if (Date.now() - ytTarget.at > 1500) {
            if (ytNudgeCount < 2) {
              ytNudgeCount++;
              ytPlayer.playVideo?.();
            } else if (ytPlaying) {
              ytPlaying = false;
              updatePlayButton();
              showToast('Tap ▶ Play to start the video');
            }
          }
        }
      } else if (st === 1) {
        ytPlayer.pauseVideo?.();
      } else if (st !== -1 && st !== 5 && Math.abs(pos - expected) > 2) {
        ytPlayer.seekTo?.(expected, true);
      }
    } catch { /* ignore */ }
  }, 1000);

  setInterval(updateYtSeekUI, 500);

  connectWS();
})();
