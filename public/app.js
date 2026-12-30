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
  const syncToast = document.getElementById('syncToast');
  const reactionLayer = document.getElementById('reactionLayer');

  const tabBtns = document.querySelectorAll('.tab-btn');
  const panelUrl = document.getElementById('panel-url');
  const panelP2p = document.getElementById('panel-p2p');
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
  let currentMode = 'url'; // 'url' | 'p2p'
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

  function updatePlayButton() {
    btnPlayPause.textContent = video.paused ? '▶ Play' : '⏸ Pause';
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
    panelP2p.classList.toggle('active', mode === 'p2p');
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

          if (currentMode === 'url' && st.videoUrl) {
            loadVideoUrl(st.videoUrl, st.playing, st.currentTime);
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
          currentMode = 'url';
          switchTab('url');
          loadVideoUrl(msg.videoUrl, false, 0);
          showToast(`${msg.by} loaded a video`);
          break;

        case 'sync': {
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
    updatePlayButton();
    if (suppressSync) return;
    if (currentMode === 'p2p' && !isP2PHost) return;
    wsSend({ type: 'sync', action: 'play', currentTime: video.currentTime });
  });

  video.addEventListener('pause', () => {
    updatePlayButton();
    if (suppressSync) return;
    if (currentMode === 'p2p' && !isP2PHost) return;
    wsSend({ type: 'sync', action: 'pause', currentTime: video.currentTime });
  });

  video.addEventListener('seeked', () => {
    if (suppressSync) return;
    if (currentMode === 'p2p' && !isP2PHost) return;
    wsSend({ type: 'sync', action: 'seek', currentTime: video.currentTime });
  });

  // Shared Control Bar buttons (work for both URL & P2P modes, even for P2P viewer!)
  btnPlayPause.addEventListener('click', () => {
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

  function seekDelta(delta) {
    if (currentMode === 'p2p' && !isP2PHost) {
      // Request host to seek relative to current
      wsSend({ type: 'sync', action: 'seek', currentTime: Math.max(0, video.currentTime + delta) });
      return;
    }
    video.currentTime = Math.max(0, video.currentTime + delta);
  }

  btnBack10.addEventListener('click', () => seekDelta(-10));
  btnFwd10.addEventListener('click', () => seekDelta(10));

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

  // Load URL
  loadUrlBtn.addEventListener('click', () => {
    const url = videoUrlInput.value.trim();
    if (!url) return;
    cleanupP2P();
    currentMode = 'url';
    isP2PHost = false;
    loadVideoUrl(url, false, 0);
    wsSend({ type: 'set-url', videoUrl: url });
    showToast('Video URL shared with room');
  });

  function uploadWithProgress(url, headers, body, onBytes) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', url);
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
      xhr.send(body);
    });
  }

  function formatMB(bytes) {
    return (bytes / (1024 * 1024)).toFixed(1);
  }

  // Same-origin chunked upload through server (zero CORS issues)
  r2FileInput.addEventListener('change', async () => {
    const file = r2FileInput.files?.[0];
    if (!file) return;

    uploadProgressWrap.classList.remove('hidden');
    uploadProgressBar.style.width = '0%';
    uploadProgressText.textContent = `0% (0 / ${formatMB(file.size)} MB)`;

    const CHUNK_SIZE = 5 * 1024 * 1024; // 5 MB (minimum S3 multipart part size)
    let multipartKey = '';
    let multipartUploadId = '';

    const updateProgressUI = (uploadedBytes) => {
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
        const parts = [];

        for (let i = 0; i < totalParts; i++) {
          const start = i * CHUNK_SIZE;
          const end = Math.min(start + CHUNK_SIZE, file.size);
          const chunk = file.slice(start, end);

          const partData = await uploadWithProgress(
            '/api/s3/multipart/part',
            {
              'Content-Type': 'application/octet-stream',
              'x-s3-key': multipartKey,
              'x-upload-id': multipartUploadId,
              'x-part-number': String(i + 1),
            },
            chunk,
            (loaded) => updateProgressUI(start + loaded)
          );

          parts.push({ ETag: partData.ETag, PartNumber: partData.PartNumber });
          updateProgressUI(end);
        }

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
      currentMode = 'url';
      loadVideoUrl(streamUrl, false, 0);
      wsSend({ type: 'set-url', videoUrl: streamUrl });
    } catch (err) {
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

  connectWS();
})();
