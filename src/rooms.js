import { WebSocketServer } from 'ws';
import crypto from 'node:crypto';

/**
 * In-memory room store.
 * Each room tracks connected peers, playback mode, media URL, and synced playback state.
 */
const rooms = new Map();

function getOrCreateRoom(roomId) {
  if (!rooms.has(roomId)) {
    rooms.set(roomId, {
      id: roomId,
      mode: 'url', // 'url' | 'youtube' | 'p2p'
      videoUrl: '',
      playing: false,
      currentTime: 0,
      updatedAt: Date.now(),
      p2pHostId: null,
      peers: new Map(), // peerId -> { ws, id, name }
    });
  }
  return rooms.get(roomId);
}

function getEffectiveTime(room) {
  if (!room.playing) return room.currentTime;
  const elapsed = (Date.now() - room.updatedAt) / 1000;
  return Math.max(0, room.currentTime + elapsed);
}

function serializeRoomState(room) {
  const peers = Array.from(room.peers.values()).map((p) => ({
    id: p.id,
    name: p.name,
  }));

  return {
    roomId: room.id,
    mode: room.mode,
    videoUrl: room.videoUrl,
    playing: room.playing,
    currentTime: getEffectiveTime(room),
    p2pHostId: room.p2pHostId,
    peers,
  };
}

function sendJson(ws, payload) {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcast(room, payload, excludePeerId = null) {
  for (const peer of room.peers.values()) {
    if (peer.id !== excludePeerId) {
      sendJson(peer.ws, payload);
    }
  }
}

/**
 * Attaches the WebSocket sync & WebRTC signaling server to an HTTP server.
 */
export function attachWebSocketServer(httpServer) {
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });

  wss.on('connection', (ws) => {
    const peerId = crypto.randomBytes(5).toString('hex');
    let currentRoom = null;
    let peerName = 'Guest';

    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }

      if (msg.type === 'join') {
        const roomId = String(msg.roomId || '').trim().toUpperCase().slice(0, 16);
        if (!roomId) return;

        peerName = String(msg.name || 'Viewer').trim().slice(0, 32) || 'Viewer';

        if (currentRoom) {
          currentRoom.peers.delete(peerId);
        }

        currentRoom = getOrCreateRoom(roomId);
        currentRoom.peers.set(peerId, { ws, id: peerId, name: peerName });

        // Send initial room state to the newly joined peer
        sendJson(ws, {
          type: 'welcome',
          peerId,
          state: serializeRoomState(currentRoom),
        });

        // Notify existing peers
        broadcast(
          currentRoom,
          {
            type: 'peer-joined',
            peer: { id: peerId, name: peerName },
            peers: Array.from(currentRoom.peers.values()).map((p) => ({
              id: p.id,
              name: p.name,
            })),
          },
          peerId
        );
        return;
      }

      if (!currentRoom) return;

      switch (msg.type) {
        case 'set-mode': {
          currentRoom.mode = msg.mode === 'p2p' ? 'p2p' : 'url';
          currentRoom.playing = false;
          currentRoom.currentTime = 0;
          currentRoom.updatedAt = Date.now();
          if (currentRoom.mode === 'p2p') {
            currentRoom.p2pHostId = msg.asHost ? peerId : currentRoom.p2pHostId;
          } else {
            currentRoom.p2pHostId = null;
          }
          broadcast(currentRoom, {
            type: 'mode-changed',
            mode: currentRoom.mode,
            p2pHostId: currentRoom.p2pHostId,
            by: peerName,
            senderId: peerId,
          });
          break;
        }

        case 'set-url': {
          currentRoom.mode = 'url';
          currentRoom.p2pHostId = null;
          currentRoom.videoUrl = String(msg.videoUrl || '').trim();
          currentRoom.playing = false;
          currentRoom.currentTime = 0;
          currentRoom.updatedAt = Date.now();
          broadcast(
            currentRoom,
            {
              type: 'url-changed',
              videoUrl: currentRoom.videoUrl,
              by: peerName,
              senderId: peerId,
            },
            peerId
          );
          break;
        }

        case 'set-youtube': {
          currentRoom.mode = 'youtube';
          currentRoom.p2pHostId = null;
          currentRoom.videoUrl = String(msg.videoUrl || '').trim();
          currentRoom.playing = false;
          currentRoom.currentTime = 0;
          currentRoom.updatedAt = Date.now();
          broadcast(
            currentRoom,
            {
              type: 'youtube-changed',
              videoUrl: currentRoom.videoUrl,
              by: peerName,
              senderId: peerId,
            },
            peerId
          );
          break;
        }

        case 'sync': {
          const action = msg.action; // 'play' | 'pause' | 'seek'
          if (typeof msg.currentTime === 'number' && Number.isFinite(msg.currentTime)) {
            currentRoom.currentTime = Math.max(0, msg.currentTime);
          }
          if (action === 'play') {
            currentRoom.playing = true;
          } else if (action === 'pause') {
            currentRoom.playing = false;
          }
          currentRoom.updatedAt = Date.now();

          broadcast(
            currentRoom,
            {
              type: 'sync',
              action,
              playing: currentRoom.playing,
              currentTime: currentRoom.currentTime,
              by: peerName,
              senderId: peerId,
            },
            peerId
          );
          break;
        }

        case 'p2p-host-ready': {
          currentRoom.mode = 'p2p';
          currentRoom.p2pHostId = peerId;
          currentRoom.playing = Boolean(msg.playing);
          currentRoom.currentTime = Number(msg.currentTime) || 0;
          currentRoom.updatedAt = Date.now();
          broadcast(
            currentRoom,
            {
              type: 'p2p-host-ready',
              hostId: peerId,
              hostName: peerName,
            },
            peerId
          );
          break;
        }

        case 'p2p-request-offer': {
          const target = currentRoom.peers.get(msg.targetId);
          if (target) {
            sendJson(target.ws, {
              type: 'p2p-request-offer',
              requesterId: peerId,
              requesterName: peerName,
            });
          }
          break;
        }

        case 'webrtc-offer':
        case 'webrtc-answer':
        case 'webrtc-ice':
        case 'voice-offer':
        case 'voice-answer':
        case 'voice-ice': {
          const target = currentRoom.peers.get(msg.targetId);
          if (target) {
            sendJson(target.ws, {
              ...msg,
              senderId: peerId,
              senderName: peerName,
            });
          }
          break;
        }

        case 'voice-ready':
        case 'voice-leave': {
          broadcast(
            currentRoom,
            {
              type: msg.type,
              senderId: peerId,
              senderName: peerName,
            },
            peerId
          );
          break;
        }

        case 'reaction': {
          const emoji = String(msg.emoji || '❤️').slice(0, 8);
          broadcast(currentRoom, {
            type: 'reaction',
            emoji,
            by: peerName,
            senderId: peerId,
          });
          break;
        }
      }
    });

    ws.on('close', () => {
      if (!currentRoom) return;
      currentRoom.peers.delete(peerId);

      if (currentRoom.p2pHostId === peerId) {
        currentRoom.p2pHostId = null;
        currentRoom.playing = false;
      }

      broadcast(currentRoom, {
        type: 'peer-left',
        peerId,
        name: peerName,
        p2pHostId: currentRoom.p2pHostId,
        peers: Array.from(currentRoom.peers.values()).map((p) => ({
          id: p.id,
          name: p.name,
        })),
      });

      if (currentRoom.peers.size === 0) {
        // Keep room state briefly or clean up immediately
        setTimeout(() => {
          const r = rooms.get(currentRoom.id);
          if (r && r.peers.size === 0) {
            rooms.delete(currentRoom.id);
          }
        }, 5 * 60 * 1000);
      }
    });
  });

  return wss;
}
