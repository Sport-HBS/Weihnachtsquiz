// Direktverbindung Smartboard <-> iPads (WebRTC über PeerJS). Keine Installation nötig.
'use strict';
const PEER_PREFIX = 'hbs-weihnachtsquiz-2026-';
function peerOptions() {
  // Für Tests kann ein eigener Vermittlungs-Server angegeben werden: ?peer=host:port
  const p = new URLSearchParams(location.search).get('peer');
  const o = { debug: 1, config: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun.cloudflare.com:3478' }] } };
  if (p) { const [host, port] = p.split(':'); Object.assign(o, { host, port: Number(port) || 9000, path: '/', secure: location.protocol === 'https:' && !/^(localhost|127\.)/.test(host) }); }
  return o;
}

// ---------- Smartboard (Spielleitung) ----------
const Host = {
  peer: null, conns: new Set(), status: 'start', onStatus: () => { }, retry: null,
  start(roomId) {
    this.roomId = roomId;
    clearTimeout(this.retry);
    if (this.peer) { try { this.peer.destroy(); } catch { } }
    const peer = this.peer = new Peer(PEER_PREFIX + roomId, peerOptions());
    this.setStatus('connecting');
    peer.on('open', () => this.setStatus('ready'));
    peer.on('connection', conn => this.handle(conn));
    peer.on('disconnected', () => { this.setStatus('connecting'); setTimeout(() => { if (!peer.destroyed) try { peer.reconnect(); } catch { } }, 1500); });
    peer.on('error', err => {
      console.warn('Peer-Fehler', err.type, err);
      if (['unavailable-id', 'network', 'server-error', 'socket-error', 'socket-closed'].includes(err.type)) {
        this.setStatus(err.type === 'unavailable-id' ? 'busy' : 'offline');
        this.retry = setTimeout(() => this.start(roomId), err.type === 'unavailable-id' ? 4000 : 5000);
      }
    });
  },
  setStatus(s) { this.status = s; this.onStatus(s); },
  handle(conn) {
    conn.meta = { role: null };
    conn.on('open', () => this.conns.add(conn));
    conn.on('data', msg => this.onMessage(conn, msg));
    const drop = () => { this.conns.delete(conn); Engine_changed(); };
    conn.on('close', drop); conn.on('error', drop);
  },
  send(conn, msg) { try { if (conn.open) conn.send(msg); } catch (e) { console.warn(e); } },
  onMessage(conn, msg) {
    if (!msg || typeof msg !== 'object') return;
    try {
      if (msg.t === 'join') {
        const r = Engine.join(msg.code, msg.token);
        this.kickOthers(r.teamId, conn);
        conn.meta = { role: 'team', teamId: r.teamId };
        this.send(conn, { t: 'joined', token: r.token, teamId: r.teamId });
        Engine_changed();
      } else if (msg.t === 'resume') {
        const t = Engine.teamByToken(msg.token);
        if (!t) return this.send(conn, { t: 'kicked' });
        this.kickOthers(t.id, conn);
        conn.meta = { role: 'team', teamId: t.id };
        Engine_changed();
      } else if (msg.t === 'teacher') {
        if (msg.key !== Engine.hostKey) return this.send(conn, { t: 'err', msg: 'Lehrkraft-Schlüssel falsch.' });
        conn.meta = { role: 'teacher' };
        this.send(conn, { t: 'state', v: Engine.hostView(true) });
      } else if (msg.t === 'act') {
        try {
          if (conn.meta.role === 'team') Engine.teamAction(conn.meta.teamId, msg.name, msg.data);
          else if (conn.meta.role === 'teacher') Engine.hostAction(msg.name, msg.data);
          else throw new Error('Nicht verbunden.');
          this.send(conn, { t: 'res', rid: msg.rid, ok: true });
        } catch (e) { this.send(conn, { t: 'res', rid: msg.rid, ok: false, error: e.message }); }
      } else if (msg.t === 'ping') this.send(conn, { t: 'pong' });
    } catch (e) { this.send(conn, { t: 'err', msg: e.message }); }
  },
  kickOthers(teamId, keep) {
    // Pro Team nur eine aktive Verbindung (dasselbe Gerät nach Neuladen)
    for (const c of this.conns) if (c !== keep && c.meta.role === 'team' && c.meta.teamId === teamId) { c.meta.role = null; try { c.close(); } catch { } this.conns.delete(c); }
  },
  kickTeam(teamId) {
    for (const c of [...this.conns]) if (c.meta.role === 'team' && c.meta.teamId === teamId) { this.send(c, { t: 'kicked' }); setTimeout(() => { try { c.close(); } catch { } }, 300); this.conns.delete(c); }
  },
  isConnected(teamId) { for (const c of this.conns) if (c.open && c.meta.role === 'team' && c.meta.teamId === teamId) return true; return false; },
  broadcast() {
    for (const c of this.conns) {
      if (!c.open) continue;
      if (c.meta.role === 'team') this.send(c, { t: 'state', v: Engine.teamView(c.meta.teamId) });
      else if (c.meta.role === 'teacher') this.send(c, { t: 'state', v: Engine.hostView(true) });
    }
  },
};
function Engine_changed() { if (typeof onEngineChange === 'function') onEngineChange(); }
setInterval(() => { for (const c of Host.conns) Host.send(c, { t: 'ping' }); }, 5000);

// ---------- Team-iPad / Lehrkraft-Handy ----------
const Client = {
  peer: null, conn: null, roomId: null, hello: null, onMsg: null, onStatus: null, lastMsg: 0, pending: {}, rid: 0, stopped: false, timer: null,
  connect(roomId, hello, onMsg, onStatus) {
    Object.assign(this, { roomId, hello, onMsg, onStatus, stopped: false });
    this.open();
    clearInterval(this.timer);
    this.timer = setInterval(() => {
      if (this.stopped) return;
      if (this.conn && this.conn.open) this.send({ t: 'ping' });
      if (Date.now() - this.lastMsg > 14000) { this.onStatus(false); this.open(); }
    }, 4000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && !this.stopped && Date.now() - this.lastMsg > 6000) this.open(); });
  },
  open() {
    this.lastMsg = Date.now();
    const go = () => {
      if (this.conn) { try { this.conn.close(); } catch { } }
      const conn = this.conn = this.peer.connect(PEER_PREFIX + this.roomId, { reliable: true });
      conn.on('open', () => { this.lastMsg = Date.now(); this.send(this.hello()); });
      conn.on('data', m => { this.lastMsg = Date.now(); this.onStatus(true); this.handle(m); });
      conn.on('close', () => { if (conn === this.conn) { this.onStatus(false); this.later(); } });
      conn.on('error', () => { if (conn === this.conn) { this.onStatus(false); this.later(); } });
    };
    if (this.peer && !this.peer.destroyed && this.peer.open) return go();
    if (this.peer) { try { this.peer.destroy(); } catch { } }
    const peer = this.peer = new Peer(peerOptions());
    peer.on('open', go);
    peer.on('error', e => { console.warn('Peer-Fehler', e.type); this.onStatus(false, e.type); this.later(e.type === 'peer-unavailable' ? 2500 : 4000); });
    peer.on('disconnected', () => { setTimeout(() => { if (!peer.destroyed) try { peer.reconnect(); } catch { } }, 1500); });
  },
  later(ms = 1500) {
    // gebündelter Neuverbindungsversuch (z. B. wenn das Smartboard neu geladen wurde)
    if (this.stopped || this.retryT) return;
    this.retryT = setTimeout(() => { this.retryT = null; if (!this.stopped && !(this.conn && this.conn.open)) this.open(); }, ms);
  },
  stop() { this.stopped = true; clearTimeout(this.retryT); this.retryT = null; clearInterval(this.timer); try { this.conn && this.conn.close(); } catch { } try { this.peer && this.peer.destroy(); } catch { } },
  send(m) { try { if (this.conn && this.conn.open) { this.conn.send(m); return true; } } catch { } return false; },
  handle(m) {
    if (m.t === 'res') { const p = this.pending[m.rid]; if (p) { delete this.pending[m.rid]; m.ok ? p.resolve() : p.reject(new Error(m.error)); } return; }
    if (m.t === 'pong' || m.t === 'ping') return;
    this.onMsg(m);
  },
  act(name, data) {
    return new Promise((resolve, reject) => {
      const rid = ++this.rid;
      if (!this.send({ t: 'act', rid, name, data })) return reject(new Error('Keine Verbindung zum Smartboard. Bitte kurz warten …'));
      this.pending[rid] = { resolve, reject };
      setTimeout(() => { if (this.pending[rid]) { delete this.pending[rid]; reject(new Error('Keine Antwort vom Smartboard – bitte nochmal versuchen.')); } }, 6000);
    });
  },
};
