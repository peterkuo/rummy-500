/*
 * Zero-CDN Peer-to-Peer transport for Rummy 500 (Poker family).
 * Supports:
 *   1. Native WebRTC DataChannel using PeerJS Cloud signaling (zero CDN JS)
 *   2. Same-browser BroadcastChannel transport for local dual-tab testing / E2E
 * Features: 4-char room code, 2-4 players, up to 8 read-only spectators, 90s reconnect window,
 * explicit anti-cheat message validation, host-delegated AI transparency, graceful handover.
 * Excluded from offline.html (online-only module). MIT License (c) 2026 TaiOne.
 */
(function (root) {
  'use strict';

  const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const PEER_PREFIX = 'taione-r50-';
  const MAX_SPECTATORS = 8;
  const RECONNECT_WINDOW_MS = 90000;

  function genRoomCode() {
    const buf = new Uint8Array(4);
    crypto.getRandomValues(buf);
    let out = '';
    for (let i = 0; i < 4; i++) out += ROOM_ALPHABET[buf[i] % ROOM_ALPHABET.length];
    return out;
  }

  function genToken() {
    const buf = new Uint8Array(12);
    crypto.getRandomValues(buf);
    return Array.from(buf, b => b.toString(16).padStart(2, '0')).join('');
  }

  function normalizeRoomCode(code) {
    return String(code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
  }

  class PeerTransport {
    constructor(opts) {
      this.mode = opts.mode || 'webrtc';
      this.roomCode = normalizeRoomCode(opts.roomCode) || genRoomCode();
      this.isHost = Boolean(opts.isHost);
      this.role = opts.role || 'player';
      this.peerId = this.isHost ? (PEER_PREFIX + this.roomCode) : (PEER_PREFIX + this.roomCode + '-' + genToken().slice(0, 8));
      this.hostPeerId = PEER_PREFIX + this.roomCode;
      this.reconnectToken = opts.reconnectToken || genToken();
      this.onMessage = opts.onMessage || (() => {});
      this.onStatus = opts.onStatus || (() => {});
      this.onPeerJoin = opts.onPeerJoin || (() => {});
      this.onPeerLeave = opts.onPeerLeave || (() => {});
      this.conns = new Map();
      this.spectatorIds = new Set();
      this.seenMsgIds = new Map();
      this.bc = null;
      this.ws = null;
      this.heartbeatTimer = null;
      this.closed = false;
      this.seq = 0;
    }

    _markSeen(msg) {
      if (!msg || !msg.msgId) return true;
      const now = Date.now();
      if (this.seenMsgIds.has(msg.msgId)) return false;
      this.seenMsgIds.set(msg.msgId, now);
      if (this.seenMsgIds.size > 2000) {
        for (const [k, t] of this.seenMsgIds) {
          if (now - t > 180000) this.seenMsgIds.delete(k);
        }
      }
      return true;
    }

    _wrap(payload) {
      return Object.assign({}, payload, {
        msgId: this.peerId + ':' + (++this.seq) + ':' + Date.now().toString(36),
        fromPeer: this.peerId,
        roomCode: this.roomCode
      });
    }

    start() {
      if (this.mode === 'local') {
        this._startLocalChannel();
        return;
      }
      this._startWebRTC();
    }

    _startLocalChannel() {
      if (typeof BroadcastChannel === 'undefined') {
        this.onStatus('error', 'BroadcastChannel unavailable');
        return;
      }
      this.bc = new BroadcastChannel('taione-rummy500-' + this.roomCode);
      this.bc.onmessage = ev => {
        const msg = ev.data;
        if (!msg || msg.roomCode !== this.roomCode) return;
        if (msg.toPeer && msg.toPeer !== this.peerId) return;
        if (msg.fromPeer === this.peerId) return;
        if (!this._markSeen(msg)) return;
        if (msg.type === '_join') {
          if (this.isHost) {
            if (msg.role === 'spectator' && this.spectatorIds.size >= MAX_SPECTATORS) {
              this._bcSend({ type: '_rejected', reason: 'spectator_full', toPeer: msg.fromPeer });
              return;
            }
            if (msg.role === 'spectator') this.spectatorIds.add(msg.fromPeer);
            this._registerVirtualPeer(msg.fromPeer, msg.role || 'player');
            this.onPeerJoin(msg.fromPeer, msg.role || 'player', msg);
          }
          return;
        }
        if (msg.type === '_leave') {
          this.conns.delete(msg.fromPeer);
          this.spectatorIds.delete(msg.fromPeer);
          this.onPeerLeave(msg.fromPeer, 'voluntary');
          return;
        }
        if (msg.type === '_rejected' && !this.isHost) {
          this.onStatus('rejected', msg.reason || 'room_full');
          return;
        }
        this.onMessage(msg, msg.fromPeer);
      };
      this.onStatus('ready', this.roomCode);
      if (!this.isHost) {
        this._registerVirtualPeer(this.hostPeerId, 'player');
        this._bcSend({ type: '_join', role: this.role, reconnectToken: this.reconnectToken, toPeer: this.hostPeerId });
      }
    }

    _bcSend(obj) {
      if (this.bc && !this.closed) this.bc.postMessage(this._wrap(obj));
    }

    _registerVirtualPeer(pid, role) {
      this.conns.set(pid, {
        role,
        open: true,
        send: msg => this._bcSend(Object.assign({}, msg, { toPeer: pid })),
        close: () => {}
      });
    }

    _startWebRTC() {
      const wsUrl = 'wss://0.peerjs.com/peerjs?key=peerjs&id=' + encodeURIComponent(this.peerId) + '&token=' + encodeURIComponent(this.reconnectToken);
      let ws;
      try {
        ws = new WebSocket(wsUrl);
      } catch {
        this.onStatus('error', 'signal_failed');
        return;
      }
      this.ws = ws;
      ws.onopen = () => {
        this.heartbeatTimer = setInterval(() => {
          if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'HEARTBEAT' }));
        }, 15000);
      };
      ws.onmessage = ev => {
        let data;
        try { data = JSON.parse(ev.data); } catch { return; }
        this._handleSignal(data);
      };
      ws.onerror = () => {
        this.onStatus('signal_error', 'network');
      };
      ws.onclose = () => {
        if (!this.closed) this.onStatus('signal_closed', 'closed');
      };
    }

    _signal(type, dst, payload) {
      if (!this.ws || this.ws.readyState !== 1) return;
      this.ws.send(JSON.stringify({ type, dst, payload }));
    }

    async _handleSignal(msg) {
      if (msg.type === 'OPEN') {
        this.onStatus('ready', this.roomCode);
        if (!this.isHost) this._connectToHost();
        return;
      }
      if (msg.type === 'ERROR' || msg.type === 'ID-TAKEN' || msg.type === 'PEER-UNAVAILABLE') {
        this.onStatus('error', msg.type);
        return;
      }
      if (msg.type === 'OFFER' && msg.src && msg.payload) {
        if (this.conns.has(msg.src)) return;
        const pc = this._createPC(msg.src, false);
        await pc.setRemoteDescription(msg.payload.sdp);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        this._signal('ANSWER', msg.src, {
          sdp: pc.localDescription,
          type: 'data',
          connectionId: msg.payload.connectionId,
          browser: 'web'
        });
        return;
      }
      if (msg.type === 'ANSWER' && msg.src && msg.payload) {
        const entry = this.conns.get(msg.src);
        if (entry && entry.pc) {
          await entry.pc.setRemoteDescription(msg.payload.sdp);
        }
        return;
      }
      if (msg.type === 'CANDIDATE' && msg.src && msg.payload && msg.payload.candidate) {
        const entry = this.conns.get(msg.src);
        if (entry && entry.pc) {
          try { await entry.pc.addIceCandidate(msg.payload.candidate); } catch { /* ignore stale */ }
        }
      }
    }

    _createPC(remoteId, isInitiator) {
      const pc = new RTCPeerConnection({
        iceServers: [
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: 'stun:global.stun.twilio.com:3478' }
        ]
      });
      const entry = { pc, dc: null, open: false, role: 'player', send: () => {}, close: () => pc.close() };
      this.conns.set(remoteId, entry);

      const attachDC = dc => {
        entry.dc = dc;
        entry.send = msg => {
          if (dc.readyState === 'open') dc.send(JSON.stringify(this._wrap(msg)));
        };
        dc.onopen = () => {
          entry.open = true;
          if (!this.isHost) {
            entry.send({ type: '_join', role: this.role, reconnectToken: this.reconnectToken });
            this.onStatus('connected', this.roomCode);
          }
        };
        dc.onmessage = ev => {
          let msg;
          try { msg = JSON.parse(ev.data); } catch { return; }
          if (!this._markSeen(msg)) return;
          if (msg.type === '_join' && this.isHost) {
            entry.role = msg.role || 'player';
            if (entry.role === 'spectator') {
              if (this.spectatorIds.size >= MAX_SPECTATORS) {
                entry.send({ type: '_rejected', reason: 'spectator_full' });
                setTimeout(() => pc.close(), 120);
                return;
              }
              this.spectatorIds.add(remoteId);
            }
            this.onPeerJoin(remoteId, entry.role, msg);
            return;
          }
          if (msg.type === '_leave') {
            this.conns.delete(remoteId);
            this.spectatorIds.delete(remoteId);
            this.onPeerLeave(remoteId, 'voluntary');
            return;
          }
          if (msg.type === '_rejected' && !this.isHost) {
            this.onStatus('rejected', msg.reason || 'room_full');
            return;
          }
          this.onMessage(msg, remoteId);
        };
        dc.onclose = () => {
          entry.open = false;
          if (!this.closed) {
            this.spectatorIds.delete(remoteId);
            this.onPeerLeave(remoteId, 'disconnect');
          }
        };
      };

      if (isInitiator) {
        attachDC(pc.createDataChannel('rummy500', { ordered: true }));
      } else {
        pc.ondatachannel = ev => attachDC(ev.channel);
      }

      pc.onicecandidate = ev => {
        if (ev.candidate) {
          this._signal('CANDIDATE', remoteId, { candidate: ev.candidate, type: 'data', connectionId: 'r50' });
        }
      };

      return pc;
    }

    async _connectToHost() {
      const pc = this._createPC(this.hostPeerId, true);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      this._signal('OFFER', this.hostPeerId, {
        sdp: pc.localDescription,
        type: 'data',
        connectionId: 'dc_' + genToken().slice(0, 8),
        label: 'rummy500',
        serialization: 'json',
        reliable: true
      });
    }

    sendTo(peerId, msg) {
      const entry = this.conns.get(peerId);
      if (entry && entry.open) entry.send(msg);
    }

    broadcast(msg, filterRole) {
      for (const [, entry] of this.conns) {
        if (!entry.open) continue;
        if (filterRole && entry.role !== filterRole) continue;
        if (entry.role === 'spectator' && root.MentalPoker) {
          const safe = root.MentalPoker.sanitizeForSpectator(msg);
          if (!safe) continue;
          entry.send(safe);
        } else {
          entry.send(msg);
        }
      }
    }

    leaveVoluntarily() {
      this.broadcast({ type: '_leave', reason: 'voluntary' });
      this.close();
    }

    close() {
      this.closed = true;
      if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
      for (const entry of this.conns.values()) {
        try { entry.close(); } catch { /* ignore */ }
      }
      this.conns.clear();
      this.spectatorIds.clear();
      if (this.bc) { try { this.bc.close(); } catch { /* ignore */ } this.bc = null; }
      if (this.ws) { try { this.ws.close(); } catch { /* ignore */ } this.ws = null; }
    }
  }

  root.Rummy500P2P = {
    ROOM_ALPHABET,
    PEER_PREFIX,
    MAX_SPECTATORS,
    RECONNECT_WINDOW_MS,
    genRoomCode,
    normalizeRoomCode,
    PeerTransport
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.Rummy500P2P;
})(typeof globalThis !== 'undefined' ? globalThis : this);
