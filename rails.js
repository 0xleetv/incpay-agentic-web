/* IncPay rails: the text that carries money from one IncPay install to another.
 *
 * Three kinds of payload, all Crockford base32 with a checksum:
 *   Transfer code  IP-XXXXXX-XX          bearer code, second rails. Amount + checksum.
 *                  IP-XXXXXX-XXXXXX-XX   grows in 6-character groups as the amount grows,
 *                                        so there is no amount the rails cannot carry.
 *   Username claim IPC-....-XXXX         addressed to one @username; only the install
 *                                        signed up with that username can claim it.
 *   IncPay ID      IPID-....-XXXX        a person's @username, name and masked number,
 *                                        used to resolve a username before sending.
 * Amounts travel in the unit they were entered in (kobo, micro-USDC, or raw atoms for
 * "send everything"), each an exact whole number. Nothing is converted on the way.
 */
(function (root) {
  'use strict';
  const ALPH = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  const VERSION = 1;
  const UNIT = { NGN: 0, USDC: 1, ATOM: 2 };
  const UNIT_NAME = ['NGN', 'USDC', 'ATOM'];
  const ATOMS_PER = [500n, 79n, 1n];

  class Bits {
    constructor() { this.b = []; }
    put(value, n) { value = BigInt(value); for (let i = n - 1; i >= 0; i--) this.b.push(Number((value >> BigInt(i)) & 1n)); }
    varint(v) { v = BigInt(v); do { const g = v & 15n; v >>= 4n; this.put(v > 0n ? 1 : 0, 1); this.put(g, 4); } while (v > 0n); }
    bytes(arr) { this.put(arr.length, 8); for (const x of arr) this.put(x, 8); }
    str(s) { const u = utf8(s); if (u.length > 255) throw new Error('text too long'); this.bytes(u); }
    toBase32() { const b = this.b.slice(); while (b.length % 5) b.push(0); let out = ''; for (let i = 0; i < b.length; i += 5) out += ALPH[(b[i] << 4) | (b[i + 1] << 3) | (b[i + 2] << 2) | (b[i + 3] << 1) | b[i + 4]]; return out; }
  }
  class Reader {
    constructor(s) { this.b = []; for (const ch of s) { const v = ALPH.indexOf(ch); if (v < 0) throw new Error('bad char'); for (let i = 4; i >= 0; i--) this.b.push((v >> i) & 1); } this.i = 0; }
    get(n) { if (this.i + n > this.b.length) throw new Error('short'); let v = 0n; for (let k = 0; k < n; k++) v = (v << 1n) | BigInt(this.b[this.i++]); return v; }
    num(n) { return Number(this.get(n)); }
    varint() { let v = 0n, shift = 0n, cont; do { cont = this.num(1); v |= this.get(4) << shift; shift += 4n; if (shift > 4096n) throw new Error('long'); } while (cont); return v; }
    bytes() { const n = this.num(8); const out = []; for (let k = 0; k < n; k++) out.push(this.num(8)); return out; }
    str() { return fromUtf8(this.bytes()); }
    rest() { return this.b.length - this.i; }
  }

  function utf8(s) { return Array.from(unescape(encodeURIComponent(String(s)))).map(c => c.charCodeAt(0)); }
  function fromUtf8(arr) { return decodeURIComponent(escape(String.fromCharCode.apply(null, arr))); }

  function fnv(s) { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h >>> 0; }
  function check(prefix, body, len) {
    let h = fnv(prefix + '|' + body); let out = '';
    for (let i = 0; i < len; i++) { out += ALPH[h & 31]; h = (h >>> 5) ^ Math.imul(h, 2654435761) >>> 27; h >>>= 0; }
    return out;
  }
  function chunk(s, n) { const out = []; for (let i = 0; i < s.length; i += n) out.push(s.slice(i, i + n)); return out; }
  function normalize(s) { return String(s).toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').replace(/[^0-9A-Z]/g, ''); }
  function randBits(n) {
    let v = 0n;
    const g = (typeof crypto !== 'undefined' && crypto.getRandomValues) ? crypto.getRandomValues(new Uint32Array(Math.ceil(n / 32))) : Array.from({ length: Math.ceil(n / 32) }, () => Math.floor(Math.random() * 2 ** 32));
    for (const x of g) v = (v << 32n) | BigInt(x >>> 0);
    return v & ((1n << BigInt(n)) - 1n);
  }

  /* Pick the most compact exact unit for an atom amount. */
  function unitFor(atoms, preferred) {
    atoms = BigInt(atoms);
    if (preferred != null && atoms % ATOMS_PER[UNIT[preferred]] === 0n) return UNIT[preferred];
    if (atoms % 500n === 0n) return UNIT.NGN;
    if (atoms % 79n === 0n) return UNIT.USDC;
    return UNIT.ATOM;
  }

  function writeAmount(w, atoms, preferred) {
    const u = unitFor(atoms, preferred);
    w.put(u, 2); w.varint(BigInt(atoms) / ATOMS_PER[u]);
    return u;
  }
  function readAmount(r) {
    const u = r.num(2); if (u > 2) throw new Error('unit');
    const q = r.varint(); return { unit: UNIT_NAME[u], atoms: q * ATOMS_PER[u] };
  }

  /* ---------- Transfer code (bearer, second rails) ---------- */
  function encodeCode(atoms, preferred, nonce) {
    if (BigInt(atoms) <= 0n) throw new Error('amount');
    const w = new Bits();
    w.put(VERSION, 2); w.put(0, 1);
    const u = unitFor(atoms, preferred);
    w.put(u, 2);
    w.put(nonce == null ? randBits(20) : nonce, 20);
    w.varint(BigInt(atoms) / ATOMS_PER[u]);
    const body = w.toBase32();
    return 'IP-' + chunk(body, 6).join('-') + '-' + check('IP', body, 2);
  }
  /* Find a payload with the given prefix and return its body with the prefix removed,
   * normalized (O->0, I/L->1) only after the prefix is gone. */
  function grab(text, prefix) {
    const re = new RegExp('(?:^|[^0-9A-Za-z])' + prefix + '[-\\s]+([0-9A-Za-z][-0-9A-Za-z]*)', 'i');
    const m = re.exec(' ' + String(text));
    return m ? normalize(m[1]) : null;
  }

  function decodeCode(text) {
    const core = grab(text, 'IP');
    if (core == null) return null;
    if (core.length < 8) return { ok: false, error: 'That transfer code is too short. Codes look like IP-XXXXXX-XX.' };
    const body = core.slice(0, -2), sum = core.slice(-2);
    if (check('IP', body, 2) !== sum) return { ok: false, error: 'That transfer code doesn\u2019t check out. One or more characters are wrong; copy it again exactly.' };
    try {
      const r = new Reader(body);
      const ver = r.num(2), kind = r.num(1);
      if (ver !== VERSION || kind !== 0) return { ok: false, error: 'This code was made by a newer IncPay. Update to claim it.' };
      const u = r.num(2); if (u > 2) throw new Error('unit');
      const nonce = r.get(20);
      const q = r.varint();
      if (q <= 0n) throw new Error('zero');
      return { ok: true, kind: 'code', unit: UNIT_NAME[u], atoms: q * ATOMS_PER[u], key: 'IP:' + body, nonce: nonce.toString(), display: 'IP-' + chunk(body, 6).join('-') + '-' + sum };
    } catch (e) { return { ok: false, error: 'That transfer code is damaged and can\u2019t be read.' }; }
  }

  /* ---------- Username claim ---------- */
  function encodeClaim(c) {
    const w = new Bits();
    w.put(VERSION, 2); w.put(1, 1);
    writeAmount(w, c.atoms, c.unit);
    w.put(randBits(40), 40);
    w.str(c.to); w.str(c.from); w.str(c.fromName); w.str(c.fromPhone); w.str(c.memo || '');
    w.put(Math.floor((c.t || Date.now()) / 1000), 34);
    const body = w.toBase32();
    return 'IPC-' + chunk(body, 6).join('-') + '-' + check('IPC', body, 4);
  }
  function decodeClaim(text) {
    const n = grab(text, 'IPC');
    if (n == null) return null;
    if (n.length < 12) return { ok: false, error: 'That claim is cut off. Copy the whole message, from IPC- to the end.' };
    const body = n.slice(0, -4), sum = n.slice(-4);
    if (check('IPC', body, 4) !== sum) return { ok: false, error: 'That claim doesn\u2019t check out. Part of it is missing or changed; copy the whole message again.' };
    try {
      const r = new Reader(body);
      const ver = r.num(2), kind = r.num(1);
      if (ver !== VERSION || kind !== 1) return { ok: false, error: 'This claim was made by a newer IncPay. Update to claim it.' };
      const amt = readAmount(r);
      const nonce = r.get(40);
      const to = r.str(), from = r.str(), fromName = r.str(), fromPhone = r.str(), memo = r.str();
      const t = Number(r.get(34)) * 1000;
      if (amt.atoms <= 0n) throw new Error('zero');
      return { ok: true, kind: 'claim', atoms: amt.atoms, unit: amt.unit, to, from, fromName, fromPhone, memo, t, key: 'IPC:' + body.slice(0, 40) + nonce.toString(32) };
    } catch (e) { return { ok: false, error: 'That claim is damaged and can\u2019t be read.' }; }
  }

  /* ---------- IncPay ID ---------- */
  function encodeId(p) {
    const w = new Bits();
    w.put(VERSION, 2); w.put(0, 1); // kind bit unused: the IPID prefix identifies it
    w.str(p.username); w.str(p.name); w.str(p.phone);
    const body = w.toBase32();
    return 'IPID-' + chunk(body, 6).join('-') + '-' + check('IPID', body, 4);
  }
  function decodeId(text) {
    const n = grab(text, 'IPID');
    if (n == null) return null;
    const body = n.slice(0, -4), sum = n.slice(-4);
    if (n.length < 10 || check('IPID', body, 4) !== sum) return { ok: false, error: 'That IncPay ID doesn\u2019t check out. Ask them to copy it again from their Receive tab.' };
    try {
      const r = new Reader(body);
      const ver = r.num(2), kind = r.num(1);
      if (ver !== VERSION || kind !== 0) throw new Error('kind');
      return { ok: true, kind: 'id', username: r.str(), name: r.str(), phone: r.str() };
    } catch (e) { return { ok: false, error: 'That IncPay ID is damaged and can\u2019t be read.' }; }
  }

  /* Read anything a person pasted: a claim message, a code, or an ID. */
  function read(text) {
    const s = String(text || '');
    return decodeClaim(s) || decodeId(s) || decodeCode(s) || { ok: false, error: 'Nothing to claim here. Paste a username claim (IPC-\u2026) or a transfer code (IP-XXXXXX-XX).' };
  }

  const api = { encodeCode, decodeCode, encodeClaim, decodeClaim, encodeId, decodeId, read, normalize, unitFor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Rails = api;
})(typeof window !== 'undefined' ? window : globalThis);
