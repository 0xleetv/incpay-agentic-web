/* IncPay v1.3 core: the ledger and every money move, as plain functions over a state
 * object. All amounts are BigInt atoms (see money.js).
 * v1.3 adds: multi-bank linking with BVN name-match verification, partner-configurable
 * ₦50 VA activation deposit from verified banks only, two-way corridor engine,
 * transaction threads (recipient & airtime vendor), closed-loop physical card (IncPay POS
 * only, no expiry/CVV, user-owned PIN) alongside pre-funded global virtual card,
 * alert-only email, and optional AI chat history persistence. */
(function (root) {
  'use strict';
  const M = root.Money || require('./money.js');
  const R = root.Rails || require('./rails.js');
  const { A } = M;

  class UserError extends Error { constructor(msg, field, code) { super(msg); this.user = true; this.field = field; this.code = code; } }
  const fail = (m, f, c) => { throw new UserError(m, f, c); };
  const GAS = 2054000n; /* 0.026 USDC on-chain gas: every action here is a real onchain transaction */

  const TIERS = {
    1: { n: 1, limitNaira: 100000n, atWithdrawals: 0, atSends: 0 },
    2: { n: 2, limitNaira: 250000n, atWithdrawals: 30, atSends: 30 },
    3: { n: 3, limitNaira: 500000n, atWithdrawals: 100, atSends: 100 }
  };
  const RECOVERY_WORDS = [
    'anchor','apple','atlas','badge','basin','beacon','birch','blade','bloom','breeze',
    'bridge','brook','cabin','camel','cedar','chalk','cider','cliff','cloud','coral',
    'crane','creek','crown','delta','drift','eagle','ember','fable','falcon','field',
    'flame','flint','flora','frost','globe','grain','grove','harbor','haven','hazel',
    'ivory','jewel','larch','lemon','linen','lotus','maple','marsh','meadow','mint',
    'north','oasis','olive','orbit','otter','pearl','petal','pilot','pine','plaza',
    'prism','quartz','river','robin'
  ];
  function generateRecoveryPhrase() {
    const out = [];
    const used = new Set();
    while (out.length < 12) {
      const w = RECOVERY_WORDS[Math.floor(Math.random() * RECOVERY_WORDS.length)];
      if (!used.has(w)) { used.add(w); out.push(w); }
    }
    return out.join(' ');
  }
  const CASHBACK_AFTER = 100;
  const USER_RE = /^[a-z0-9_]{3,20}$/;
  const RESERVED = new Set(['admin', 'incpay', 'support', 'help', 'root', 'system', 'official', 'team', 'security', 'billing', 'payments', 'pay', 'bank', 'cbn', 'null', 'undefined', 'me', 'you', 'ai', 'claim', 'send', 'receive', 'wallet', 'cashback']);
  const LOCK_PLANS = { 30: { days: 30, aprBp: 600n }, 90: { days: 90, aprBp: 1000n } };
  const NETWORKS = ['MTN', 'Airtel', 'Glo', '9mobile'];
  const BANKS = ['Access Bank', 'First Bank', 'GTBank', 'Kuda', 'Moniepoint', 'Opay', 'PalmPay', 'Stanbic IBTC', 'UBA', 'Wema Bank', 'Zenith Bank'];
  const ENGINE_START = M.naira(15800000); // equal value: NGN 15,800,000 = 10,000 USDC at the demo rate
  const DAY = 86400000;

  function freshEngine(now) {
    now = now || Date.now();
    return {
      start: ENGINE_START.toString(),
      ngn: ENGINE_START.toString(),
      usdc: ENGINE_START.toString(),
      payouts: 0,
      inflows: 0,
      rebalances: 0,
      log: [{ t: now, kind: 'info', msg: 'Two-way escrow pools pre-funded at equal value: ' + M.ngn(ENGINE_START) + ' and ' + M.usd(ENGINE_START) + '. Ledger is non-custodial.' }]
    };
  }

  /* A fresh install knows nobody and holds nothing. */
  function fresh(now) {
    now = now || Date.now();
    return {
      v: 1,
      createdAt: now,
      user: null,
      balance: '0',
      history: [],
      notifications: [],
      contacts: {},
      lastSent: [],
      claimed: {},
      issued: {},
      stats: { sends: 0, withdrawals: 0, tx: 0, day: '', dayOut: '0', sentAtoms: '0', withdrawnAtoms: '0', tierPrompted: 1 },
      cashback: '0',
      partner: { activationDepositNaira: 50 }, // partner-side setting, never hard-coded
      va: null,
      banks: [],
      locks: [],
      card: null,
      physicalCard: null,
      engine: freshEngine(now),
      routines: {},
      aiHistory: [],
      settings: { theme: 'white', glass: 35, aiSide: 'right', aiY: 0.72, balPrimary: 'NGN', hideBalance: false, saveAiChat: false },
      seq: 0
    };
  }

  function migrate(s) {
    if (!s.partner) s.partner = { activationDepositNaira: 50 };
    if (!Array.isArray(s.banks)) {
      s.banks = s.bank ? [Object.assign({ id: 'bk1', verified: true }, s.bank)] : [];
      delete s.bank;
    }
    if (s.physicalCard === undefined) s.physicalCard = null;
    if (!Array.isArray(s.aiHistory)) s.aiHistory = [];
    if (!Array.isArray(s.notifications)) s.notifications = [];
    if (!Array.isArray(s.lastSent)) s.lastSent = [];
    if (!s.stats) s.stats = { sends: 0, withdrawals: 0, tx: 0, day: '', dayOut: '0', sentAtoms: '0', withdrawnAtoms: '0', tierPrompted: 1 };
    if (s.stats.withdrawals === undefined) s.stats.withdrawals = 0;
    if (s.stats.sentAtoms === undefined) s.stats.sentAtoms = '0';
    if (s.stats.withdrawnAtoms === undefined) s.stats.withdrawnAtoms = '0';
    if (s.stats.tierPrompted === undefined) s.stats.tierPrompted = 1;
    if (s.user && !s.user.recoveryPhrase) s.user.recoveryPhrase = generateRecoveryPhrase();
    if (s.user && s.user.hasTransferCode === undefined) s.user.hasTransferCode = !!s.user.pinHash;
    if (s.physicalCard && !s.physicalCard.methods) s.physicalCard.methods = { insert: true, swipe: true, tap: true };
    if (s.physicalCard && !s.physicalCard.status) s.physicalCard.status = 'active';
    if (s.physicalCard && s.physicalCard.frozen === undefined) s.physicalCard.frozen = false;
    if (s.card && s.card.frozen === undefined) s.card.frozen = false;
    if (s.engine && s.engine.inflows === undefined) s.engine.inflows = 0;
    s.settings = Object.assign({ theme: 'white', glass: 35, aiSide: 'right', aiY: 0.72, balPrimary: 'NGN', hideBalance: false, saveAiChat: false }, s.settings || {});
    return s;
  }

  const bal = s => A(s.balance);
  const setBal = (s, v) => { if (v < 0n) fail('Balance can\u2019t go below zero.'); s.balance = v.toString(); };
  const nextId = s => 't' + (++s.seq).toString(36) + Date.now().toString(36).slice(-4);
  function hist(s, e, now) {
    const x = Object.assign({ id: nextId(s), t: now || Date.now() }, e);
    if (x.atoms != null) x.atoms = A(x.atoms).toString();
    s.history.unshift(x);
    if (s.history.length > 600) s.history.length = 600;
    return x;
  }
  function dayKey(now) { const d = new Date(now); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }
  function amountText(atoms, unit) { return unit === 'USDC' ? M.usd(atoms) : M.ngn(atoms); }
  function activationReserveAtoms(s) { return M.naira((s && s.partner && s.partner.activationDepositNaira) || 50); }

  /* ---------- identity ---------- */
  function normPhone(p) {
    let d = String(p || '').replace(/\D/g, '');
    if (d.startsWith('234') && d.length === 13) d = '0' + d.slice(3);
    if (d.length === 10 && /^[789]/.test(d)) d = '0' + d;
    return d;
  }
  function checkPhone(p) {
    const raw = String(p || '').trim();
    if (raw.startsWith('+')) {
      const digits = raw.replace(/\D/g, '');
      if (digits.length < 7 || digits.length > 15) fail('Enter a valid phone number with country code.', 'phone');
      return '+' + digits;
    }
    const d = normPhone(raw);
    if (!/^0[789][01]\d{8}$/.test(d) && !/^\d{7,15}$/.test(d)) fail('Enter a valid mobile number.', 'phone');
    return d;
  }
  const maskPhone = p => p ? p.slice(0, 4) + ' *** **' + p.slice(-2) : '';
  function checkName(n) {
    const t = String(n || '').trim().replace(/\s+/g, ' ');
    if (!/^[A-Za-z\u00C0-\u024F'\-]+( [A-Za-z\u00C0-\u024F'\-]+)+$/.test(t)) fail('Enter your first and last name.', 'name');
    if (t.length > 60) fail('That name is too long. Use up to 60 characters.', 'name');
    return t.split(' ').map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
  }
  function checkNumericCode(code, field) {
    const clean = String(code || '').replace(/\s+/g, '');
    if (!/^\d{4,12}$/.test(clean)) fail('Use numbers only, from 4 to 12 digits.', field || 'pin');
    if (/^(\d)\1+$/.test(clean) || (clean.length <= 6 && ('0123456789'.includes(clean) || '9876543210'.includes(clean)))) {
      fail('That code is too easy to guess. Avoid repeated or sequential digits.', field || 'pin');
    }
    return clean;
  }
  function checkPin(pin) { return checkNumericCode(pin, 'pin'); }
  function checkLoginCode(code) { return checkNumericCode(code, 'password'); }
  function hashPin(pin, salt) { let h = 2166136261 >>> 0; const s = salt + ':' + String(pin).replace(/\s+/g, '') + ':incpay'; for (let k = 0; k < 4; k++) for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i) + k; h = Math.imul(h, 16777619) >>> 0; } return h.toString(36); }
  function verifyPin(s, pin) { return !!(s.user && s.user.pinHash && s.user.pinHash === hashPin(String(pin || '').replace(/\s+/g, ''), s.user.salt)); }
  function checkPassword(pwd) {
    const t = String(pwd || '').replace(/\s+/g, '');
    if (t.length < 4) fail('Enter at least 4 characters for your login code.', 'password');
    return t;
  }
  function verifyPassword(s, pwd) {
    if (!s || !s.user) return false;
    const raw = String(pwd || '').replace(/\s+/g, '');
    if (!raw) return false;
    if (s.user.passHash) return s.user.passHash === hashPin(raw, s.user.salt);
    return verifyPin(s, raw);
  }
  function setTransferCode(s, pin) {
    needUser(s);
    const p = checkPin(pin);
    s.user.pinHash = hashPin(p, s.user.salt);
    s.user.hasTransferCode = true;
    return true;
  }
  function changeLoginCode(s, oldCode, newCode) {
    needUser(s);
    if (!verifyPassword(s, oldCode)) fail('Incorrect current login code.', 'old');
    const next = checkLoginCode(newCode);
    s.user.passHash = hashPin(next, s.user.salt);
    return true;
  }
  function changeTransferCode(s, oldCode, newCode) {
    needUser(s);
    if (s.user.hasTransferCode && !verifyPin(s, oldCode)) fail('Incorrect current transfer code.', 'old');
    const next = checkPin(newCode);
    s.user.pinHash = hashPin(next, s.user.salt);
    s.user.hasTransferCode = true;
    return true;
  }
  function recoverWithPhrase(s, phrase, newLoginCode) {
    const clean = String(phrase || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const words = clean ? clean.split(' ') : [];
    if (words.length < 12) fail('Enter all 12 recovery words separated by spaces.', 'phrase');
    const nextCode = checkLoginCode(newLoginCode);
    if (s.user && s.user.recoveryPhrase) {
      const stored = String(s.user.recoveryPhrase).trim().toLowerCase().replace(/\s+/g, ' ');
      if (clean !== stored) fail('Recovery phrase does not match this account.', 'phrase');
      s.user.passHash = hashPin(nextCode, s.user.salt);
      return s.user;
    }
    fail('No account on this install matches that recovery phrase.', 'phrase');
  }
  function revealRecoveryPhrase(s, transferCode) {
    needUser(s);
    if (!s.user.hasTransferCode) fail('Create your transfer code first.', 'pin');
    if (!verifyPin(s, transferCode)) fail('Incorrect transfer code. Recovery phrase stays hidden.', 'pin');
    if (!s.user.recoveryPhrase) s.user.recoveryPhrase = generateRecoveryPhrase();
    return s.user.recoveryPhrase;
  }
  function loginWithGoogle(s, profile, now) {
    now = now || Date.now();
    const p = profile || {};
    const email = checkEmail(p.email || 'user@gmail.com');
    if (s.user) {
      if (email && !s.user.email) s.user.email = email;
      if (p.photo && !s.user.photo) s.user.photo = p.photo;
      if (!s.user.recoveryPhrase) s.user.recoveryPhrase = generateRecoveryPhrase();
      s.user.authProvider = 'google';
      return s.user;
    }
    const rawName = String(p.name || 'IncPay User').trim().replace(/\s+/g, ' ');
    const name = rawName.includes(' ') ? checkName(rawName) : checkName(rawName + ' User');
    const base = String(email || 'incpay').split('@')[0].toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 16) || 'user';
    let handle = base.length >= 3 ? base : (base + '001');
    if (!usernameStatus(s, handle).ok) handle = (base.slice(0, 14) + '101');
    const salt = Math.random().toString(36).slice(2, 10);
    const hasPin = !!(p.pin && /^\d{4}$/.test(String(p.pin)));
    const pinHash = hasPin ? hashPin(String(p.pin), salt) : hashPin('2580', salt);
    const passHash = p.password ? hashPin(checkPassword(p.password), salt) : pinHash;
    s.user = {
      name,
      phone: p.phone ? checkPhone(p.phone) : '08030000000',
      username: handle,
      salt,
      pinHash,
      passHash,
      hasTransferCode: hasPin,
      recoveryPhrase: generateRecoveryPhrase(),
      bvn: null,
      email,
      photo: p.photo || null,
      authProvider: 'google',
      createdAt: now
    };
    return s.user;
  }
  function checkBvn(b) { const d = String(b || '').replace(/\D/g, ''); if (d.length !== 11) fail('A BVN is exactly 11 digits. Dial *565*0# from your registered line to see yours.', 'bvn'); return d; }
  function checkEmail(e) {
    const t = String(e || '').trim();
    if (!t) return null;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t)) fail('Enter a valid email address.', 'email');
    return t.toLowerCase();
  }

  function usernameStatus(s, raw) {
    const u = String(raw || '').trim().replace(/^@/, '').toLowerCase();
    if (!u) return { ok: false, u, msg: 'Pick a username people can send to.' };
    if (u.length < 3) return { ok: false, u, msg: 'At least 3 characters.' };
    if (u.length > 20) return { ok: false, u, msg: 'Up to 20 characters.' };
    if (!/^[a-z0-9_]+$/.test(u)) return { ok: false, u, msg: 'Letters, numbers and underscores only.' };
    if (RESERVED.has(u)) return { ok: false, u, msg: '@' + u + ' is reserved. Try another.' };
    if (s.contacts[u]) return { ok: false, u, msg: '@' + u + ' is already taken by ' + s.contacts[u].name + '.' };
    return { ok: true, u, msg: '@' + u + ' is available.' };
  }

  function signup(s, d, now) {
    const name = checkName(d.name);
    const email = d.email ? checkEmail(d.email) : null;
    const phone = d.phone ? checkPhone(d.phone) : (email ? '' : checkPhone(d.phone));
    const hasPin = d.pin != null && String(d.pin).trim() !== '';
    const pin = hasPin ? checkPin(d.pin) : null;
    const pwd = d.password != null && String(d.password).trim() !== '' ? checkPassword(d.password) : pin;
    if (!pwd) fail('Enter at least 4 digits for your login code.', 'password');
    const st = usernameStatus(s, d.username); if (!st.ok) fail(st.msg, 'username');
    const salt = Math.random().toString(36).slice(2, 10);
    const passHash = hashPin(pwd, salt);
    const pinHash = pin ? hashPin(pin, salt) : null;
    s.user = {
      name, phone, username: st.u, address: addrFor(st.u), salt,
      pinHash, passHash,
      hasTransferCode: !!pin,
      recoveryPhrase: d.recoveryPhrase || generateRecoveryPhrase(),
      authProvider: d.authProvider || (email && !phone ? 'google' : 'phone'),
      bvn: d.bvn ? checkBvn(d.bvn) : null,
      email,
      createdAt: now || Date.now()
    };
    return s.user;
  }
  function setBvn(s, b) { needUser(s); s.user.bvn = checkBvn(b); }
  function setEmail(s, email) { needUser(s); s.user.email = checkEmail(email); return s.user.email; }
  function setPhone(s, phone) { needUser(s); s.user.phone = checkPhone(phone); return s.user.phone; }
  function markCodeClaimed(s, token) {
    if (!s || !Array.isArray(s.history)) return;
    for (const h of s.history) {
      if (h.token && h.token === token) {
        h.token = null;
        h.message = null;
        h.claimedOut = true;
        h.sub = (h.sub ? h.sub + ' \u00b7 ' : '') + 'Claimed';
      }
    }
  }
  function myId(s) { return R.encodeId({ username: s.user.username, name: s.user.name, phone: maskPhone(s.user.phone) }); }

  function addrFor(username) {
    let h = 0x811c9dc5; const t = String(username || 'user').toLowerCase();
    for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    let hex = '';
    while (hex.length < 40) { h = (Math.imul(h, 0x85ebca6b) ^ (h >>> 13)) >>> 0; hex += h.toString(16).padStart(8, '0'); }
    return '0x' + hex.slice(0, 40); /* demo wallet address: stable per username */
  }

  function addrFor(username) {
    let h = 0x811c9dc5; const t = String(username || 'user').toLowerCase();
    for (let i = 0; i < t.length; i++) { h ^= t.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
    let hex = '';
    while (hex.length < 40) { h = (Math.imul(h, 0x85ebca6b) ^ (h >>> 13)) >>> 0; hex += h.toString(16).padStart(8, '0'); }
    return '0x' + hex.slice(0, 40); /* demo wallet address: stable per username */
  }

  function addContact(s, c, now) {
    const u = String(c.username || '').toLowerCase();
    if (!USER_RE.test(u) || (s.user && u === s.user.username)) return null;
    s.contacts[u] = { name: c.name || (s.contacts[u] && s.contacts[u].name) || '@' + u, phone: c.phone || '', addedAt: (s.contacts[u] && s.contacts[u].addedAt) || now || Date.now() };
    return Object.assign({ username: u }, s.contacts[u]);
  }

  /* ---------- multi-bank linking (BVN name-match verified) ---------- */
  function normName(n) { return String(n || '').trim().toLowerCase().replace(/\s+/g, ' '); }
  function linkBank(s, d, now) {
    needUser(s);
    if (!s.user.bvn) fail('Add your BVN before linking a bank account. Each bank verifies against your BVN by name match.', 'bvn', 'bvn');
    if (!BANKS.includes(d.bank)) fail('Pick your bank from the list.', 'bank');
    const num = String(d.number || '').replace(/\D/g, '');
    if (num.length !== 10) fail('Account numbers (NUBAN) are exactly 10 digits.', 'number');
    const holder = d.holderName ? String(d.holderName).trim() : s.user.name;
    if (normName(holder) !== normName(s.user.name)) {
      fail('Bank account name ("' + holder + '") does not match your BVN name ("' + s.user.name + '"). Only accounts registered under your own identity can be linked.', 'holderName', 'mismatch');
    }
    if (s.banks.some(b => b.bank === d.bank && b.number === num)) {
      fail(d.bank + ' ••' + num.slice(-4) + ' is already linked.', 'number');
    }
    const bk = { id: nextId(s), bank: d.bank, number: num, name: s.user.name, verified: true, linkedAt: now || Date.now() };
    s.banks.push(bk);
    return bk;
  }
  function removeBank(s, id) {
    needUser(s);
    const idx = s.banks.findIndex(b => b.id === id);
    if (idx < 0) fail('Bank account not found.');
    s.banks.splice(idx, 1);
  }
  function getBank(s, id) {
    if (!s.banks || !s.banks.length) return null;
    if (id) return s.banks.find(b => b.id === id) || null;
    return s.banks[0];
  }
  // Backward-compatible helper used in tests
  function setBank(s, d, now) {
    const existing = s.banks.find(b => b.bank === d.bank && b.number === String(d.number || '').replace(/\D/g, ''));
    if (existing) return existing;
    return linkBank(s, d, now);
  }

  /* ---------- tiers, withdrawal off-ramp limits, counters ---------- */
  function tier(s) { const n = s.stats.withdrawals || 0; return n >= 100 ? TIERS[3] : n >= 30 ? TIERS[2] : TIERS[1]; }
  function usedToday(s, now) { return s.stats.day === dayKey(now || Date.now()) ? A(s.stats.dayOut) : 0n; }
  function leftToday(s, now) { const l = M.naira(tier(s).limitNaira) - usedToday(s, now); return l > 0n ? l : 0n; }
  function checkLimit(s, atoms, now) {
    const t = tier(s), left = leftToday(s, now);
    if (atoms > left) {
      const nxt = t.n < 3 ? ' Tier ' + (t.n + 1) + ' (' + M.ngn(M.naira(TIERS[t.n + 1].limitNaira)) + ' daily) unlocks at ' + TIERS[t.n + 1].atWithdrawals + ' withdrawals.' : '';
      fail('That goes past your Tier ' + t.n + ' daily withdrawal limit of ' + M.ngn(M.naira(t.limitNaira)) + '. You have ' + M.ngn(left) + ' left today.' + nxt, 'amount', 'limit');
    }
  }
  function recordOut(s, atoms, now) { const k = dayKey(now || Date.now()); if (s.stats.day !== k) { s.stats.day = k; s.stats.dayOut = '0'; } s.stats.dayOut = (A(s.stats.dayOut) + atoms).toString(); s.stats.tx++; }
  function recordLastSent(s, to) {
    if (!Array.isArray(s.lastSent)) s.lastSent = [];
    const key = to.address || to.username;
    const item = { key, username: to.username, name: to.name, address: to.address || null };
    s.lastSent = [item].concat(s.lastSent.filter(x => x.key !== key)).slice(0, 5);
  }
  function needBalance(s, atoms, what) { const b = bal(s); if (b < atoms) fail('Not enough balance. ' + what + ' needs ' + M.ngn(atoms) + ' and you have ' + M.ngn(b) + '.', 'amount', 'balance'); }
  function cashbackOn(s) { return s.stats.tx >= CASHBACK_AFTER; }
  function needUser(s) { if (!s.user) fail('Finish signing up first.'); }

  /* ---------- app-to-app transfers (username-only, never touches naira banks) ---------- */
  function resolve(s, input, now) {
    needUser(s);
    const t = String(input || '').trim();
    if (!t) fail('Enter a @username or a 0x wallet address.', 'to');
    if (/^0x[0-9a-fA-F]{40}$/.test(t)) {
      const addr = t.toLowerCase();
      if (ownsTarget(s, addr)) fail('That\u2019s your own wallet address.', 'to');
      return { username: addr.slice(0, 6) + '\u2026' + addr.slice(-4), name: 'Wallet address', phone: '', address: addr };
    }
    const u = t.replace(/^@/, '').toLowerCase();
    if (!USER_RE.test(u)) fail('Usernames are 3\u201320 letters, numbers or underscores.', 'to');
    if (ownsTarget(s, u)) fail('That\u2019s you. Pick someone else to send to.', 'to');
    const c = s.contacts[u];
    if (!c) return { username: u, name: '@' + u, phone: '', isNew: true }; /* on-chain: send straight to any account */
    return Object.assign({ username: u }, c);
  }

  function send(s, d, now) {
    now = now || Date.now();
    if (d.expiresAt && now > d.expiresAt) fail('This 60-second quote expired. Tap Re-quote to refresh before confirming.', 'quote', 'expired');
    const to = resolve(s, d.to, now);
    const atoms = A(d.atoms); if (atoms <= 0n) fail('Amount must be more than zero.', 'amount');
    const fee = GAS;
    /* Sends are on-chain only and carry no daily off-ramp limit. */
    needBalance(s, atoms + fee, 'This send');
    const token = R.encodeClaim({ atoms, unit: d.unit || 'USDC', to: to.address || to.username, from: s.user.username, fromName: s.user.name, fromPhone: maskPhone(s.user.phone), memo: d.memo || '', t: now });
    const dec = R.decodeClaim(token);
    if (!dec.ok || dec.atoms !== atoms) fail('Couldn\u2019t build this transfer. Nothing was sent.');
    setBal(s, bal(s) - atoms - fee);
    s.stats.sends = (s.stats.sends || 0) + 1;
    s.stats.tx = (s.stats.tx || 0) + 1;
    s.stats.sentAtoms = (A(s.stats.sentAtoms || '0') + atoms).toString();
    recordLastSent(s, to);
    s.issued[dec.key] = now;
    const message = 'IncPay: @' + s.user.username + ' sent you ' + amountText(atoms, d.unit || 'USDC') + (d.memo ? ' for \u201c' + d.memo + '\u201d' : '') + '. Open IncPay, go to Receive, tap Claim and paste this message.\n' + token;
    return hist(s, { type: 'send', dir: 'out', atoms, unit: d.unit || 'USDC', title: (to.address ? 'To ' + to.username : 'To @' + to.username), sub: to.name, memo: d.memo || '', token, message, to: to.username, peer: to.username, thread: 'peer:' + to.username }, now);
  }

  const DATA_PLANS = [
    { id: 'd1', network: 'MTN', cat: 'Monthly', size: '1GB', days: 30, kobo: 35000, cb: 10 },
    { id: 'd2', network: 'MTN', cat: 'Monthly', size: '2GB', days: 30, kobo: 60000, cb: 15 },
    { id: 'd3', network: 'MTN', cat: 'Monthly', size: '5GB', days: 30, kobo: 140000, cb: 30 },
    { id: 'd4', network: 'MTN', cat: 'Monthly', size: '10GB', days: 30, kobo: 250000, cb: 50 },
    { id: 'd16', network: 'MTN', cat: 'Hot Deals', size: '110MB', days: 1, kobo: 10000, cb: 3 },
    { id: 'd17', network: 'MTN', cat: 'Hot Deals', size: '230MB', days: 1, kobo: 20000, cb: 5 },
    { id: 'd18', network: 'MTN', cat: 'Hot Deals', size: '500MB', days: 7, kobo: 35000, cb: 8 },
    { id: 'd19', network: 'MTN', cat: 'Daily', size: '110MB', days: 1, kobo: 10000, cb: 3 },
    { id: 'd20', network: 'MTN', cat: 'Daily', size: '230MB', days: 1, kobo: 20000, cb: 5 },
    { id: 'd21', network: 'MTN', cat: 'Weekly', size: '500MB', days: 7, kobo: 35000, cb: 8 },
    { id: 'd22', network: 'MTN', cat: 'Weekly', size: '1.5GB', days: 7, kobo: 70000, cb: 15 },
    { id: 'd23', network: 'MTN', cat: 'Social', size: '300MB Social', days: 7, kobo: 15000, cb: 4 },
    { id: 'd5', network: 'Airtel', cat: 'Monthly', size: '1GB', days: 30, kobo: 35000, cb: 10 },
    { id: 'd6', network: 'Airtel', cat: 'Monthly', size: '2GB', days: 30, kobo: 60000, cb: 15 },
    { id: 'd7', network: 'Airtel', cat: 'Monthly', size: '5GB', days: 30, kobo: 140000, cb: 30 },
    { id: 'd8', network: 'Airtel', cat: 'Monthly', size: '10GB', days: 30, kobo: 250000, cb: 50 },
    { id: 'd24', network: 'Airtel', cat: 'Hot Deals', size: '110MB', days: 1, kobo: 10000, cb: 3 },
    { id: 'd25', network: 'Airtel', cat: 'Hot Deals', size: '230MB', days: 1, kobo: 20000, cb: 5 },
    { id: 'd26', network: 'Airtel', cat: 'Daily', size: '230MB', days: 1, kobo: 20000, cb: 5 },
    { id: 'd27', network: 'Airtel', cat: 'Weekly', size: '500MB', days: 7, kobo: 35000, cb: 8 },
    { id: 'd28', network: 'Airtel', cat: 'Social', size: '300MB Social', days: 7, kobo: 15000, cb: 4 },
    { id: 'd9', network: 'Glo', cat: 'Monthly', size: '1GB', days: 30, kobo: 35000, cb: 10 },
    { id: 'd10', network: 'Glo', cat: 'Monthly', size: '3GB', days: 30, kobo: 95000, cb: 20 },
    { id: 'd11', network: 'Glo', cat: 'Monthly', size: '5GB', days: 30, kobo: 140000, cb: 30 },
    { id: 'd12', network: 'Glo', cat: 'Monthly', size: '10GB', days: 30, kobo: 250000, cb: 50 },
    { id: 'd29', network: 'Glo', cat: 'Hot Deals', size: '110MB', days: 1, kobo: 10000, cb: 3 },
    { id: 'd30', network: 'Glo', cat: 'Hot Deals', size: '500MB', days: 7, kobo: 35000, cb: 8 },
    { id: 'd31', network: 'Glo', cat: 'Daily', size: '230MB', days: 1, kobo: 20000, cb: 5 },
    { id: 'd32', network: 'Glo', cat: 'Weekly', size: '500MB', days: 7, kobo: 35000, cb: 8 },
    { id: 'd33', network: 'Glo', cat: 'Social', size: '300MB Social', days: 7, kobo: 15000, cb: 4 },
    { id: 'd13', network: '9mobile', cat: 'Monthly', size: '1GB', days: 30, kobo: 35000, cb: 10 },
    { id: 'd14', network: '9mobile', cat: 'Monthly', size: '2GB', days: 30, kobo: 60000, cb: 15 },
    { id: 'd15', network: '9mobile', cat: 'Monthly', size: '5GB', days: 30, kobo: 140000, cb: 30 },
    { id: 'd34', network: '9mobile', cat: 'Hot Deals', size: '110MB', days: 1, kobo: 10000, cb: 3 },
    { id: 'd35', network: '9mobile', cat: 'Daily', size: '230MB', days: 1, kobo: 20000, cb: 5 },
    { id: 'd36', network: '9mobile', cat: 'Weekly', size: '500MB', days: 7, kobo: 35000, cb: 8 },
    { id: 'd37', network: '9mobile', cat: 'Social', size: '300MB Social', days: 7, kobo: 15000, cb: 4 }
  ];
  const BILLERS = [
    { id: 'b1', cat: 'Electricity', name: 'Yola Electric (YEDC)' },
    { id: 'b2', cat: 'Electricity', name: 'Kaduna Electric (KAEDCO)' },
    { id: 'b3', cat: 'Electricity', name: 'Abuja Electric (AEDC)' },
    { id: 'b4', cat: 'Cable TV', name: 'DStv' },
    { id: 'b5', cat: 'Cable TV', name: 'GOtv' },
    { id: 'b6', cat: 'Cable TV', name: 'Startimes' },
    { id: 'b7', cat: 'Internet', name: 'Spectranet' },
    { id: 'b8', cat: 'Internet', name: 'Smile' }
  ];
  function data(s, d, now) {
    now = now || Date.now(); needUser(s);
    const plan = DATA_PLANS.find(x => x.id === d.plan); if (!plan) fail('Pick a data bundle first.', 'plan');
    const phone = checkPhone(d.phone);
    const atoms = A(plan.kobo) * M.CUR.NGN.atomsPerMinor;
    needBalance(s, atoms + GAS, 'This bundle'); checkLimit(s, atoms, now);
    setBal(s, bal(s) - atoms - GAS); recordOut(s, atoms, now);
    return hist(s, { type: 'data', dir: 'out', atoms, unit: 'NGN', title: plan.network + ' ' + plan.size + ' data', sub: phone + ' \u00b7 ' + plan.days + '-day plan', vendor: plan.network }, now);
  }
  function bill(s, d, now) {
    now = now || Date.now(); needUser(s);
    const b = BILLERS.find(x => x.id === d.biller); if (!b) fail('Pick a biller first.', 'biller');
    const ref = String(d.ref || '').trim(); if (!ref) fail('Enter the meter or account number.', 'ref');
    const kobo = A(d.kobo);
    if (kobo < 50000n || kobo > 10000000n) fail('Bills run \u20a6500 to \u20a6100,000.', 'amount');
    if (kobo % 100n !== 0n) fail('Bills are paid in whole naira.', 'amount');
    const atoms = kobo * M.CUR.NGN.atomsPerMinor;
    needBalance(s, atoms + GAS, 'This bill'); checkLimit(s, atoms, now);
    setBal(s, bal(s) - atoms - GAS); recordOut(s, atoms, now);
    return hist(s, { type: 'bill', dir: 'out', atoms, unit: 'NGN', title: b.name, sub: b.cat + ' \u00b7 ' + ref, vendor: b.name }, now);
  }

  function makeCode(s, d, now) {
    now = now || Date.now(); needUser(s);
    const atoms = A(d.atoms); if (atoms <= 0n) fail('Amount must be more than zero.', 'amount');
    needBalance(s, atoms + GAS, 'This redeem code');
    const token = R.encodeCode(atoms, d.unit || 'USDC');
    const dec = R.decodeCode(token);
    if (!dec.ok || dec.atoms !== atoms) fail('Couldn\u2019t build this code. Nothing was sent.');
    setBal(s, bal(s) - atoms - GAS);
    s.stats.sends = (s.stats.sends || 0) + 1;
    s.stats.tx = (s.stats.tx || 0) + 1;
    s.stats.sentAtoms = (A(s.stats.sentAtoms || '0') + atoms).toString();
    s.issued[dec.key] = now;
    const message = 'IncPay redeem code for ' + amountText(atoms, d.unit || 'USDC') + ': ' + token + '\nAnyone holding this code can claim it in IncPay under Receive, Claim.';
    return hist(s, { type: 'code', dir: 'out', atoms, unit: d.unit || 'USDC', title: 'Redeem code', sub: token, token, key: dec.key, message, cancelled: false }, now);
  }
  function cancelCode(s, token, now) {
    now = now || Date.now(); needUser(s);
    const dec = R.decodeCode(token);
    if (!dec.ok) fail('That redeem code is not valid.');
    const existing = s.history.find(h => h.type === 'code' && (h.key === dec.key || h.token === token));
    if (existing && existing.cancelled) fail('This redeem code has already been cancelled.');
    if (s.claimed[dec.key]) fail('This redeem code has already been claimed and cannot be cancelled.');
    if (!existing || existing.claimedOut) fail('This redeem code is no longer active.');
    const entry = existing;
    const refund = A(entry.atoms);
    entry.cancelled = true;
    entry.token = null;
    entry.message = null;
    entry.sub = 'Cancelled · funds returned';
    s.claimed[dec.key] = now; /* prevent any future claim */
    setBal(s, bal(s) + refund);
    return hist(s, { type: 'code-cancel', dir: 'in', atoms: refund, unit: 'USDC', title: 'Redeem code cancelled', sub: 'Unclaimed funds reversed to balance' }, now);
  }
  function saveRoutine(s, d, transferCode, now) {
    now = now || Date.now(); needUser(s);
    if (!verifyPin(s, transferCode)) fail('Incorrect transfer code. Routine was not saved.', 'pin');
    const name = String(d.name || '').trim();
    const cmd = String(d.cmd || '').trim();
    if (!name || !cmd) fail('Routine needs a name and an action.');
    s.routines[name] = { cmd, schedule: d.schedule || 'Scheduled', paused: false, createdAt: now };
    return s.routines[name];
  }
  function pauseRoutine(s, name, paused) {
    needUser(s);
    if (!s.routines[name]) fail('Routine not found.');
    s.routines[name].paused = !!paused;
    return s.routines[name];
  }
  function editRoutine(s, name, cmd, schedule) {
    needUser(s);
    if (!s.routines[name]) fail('Routine not found.');
    if (cmd && String(cmd).trim()) s.routines[name].cmd = String(cmd).trim();
    if (schedule != null && String(schedule).trim()) s.routines[name].schedule = String(schedule).trim();
    return s.routines[name];
  }
  function deleteRoutine(s, name) {
    needUser(s);
    if (!s.routines[name]) fail('Routine not found.');
    delete s.routines[name];
    return true;
  }

  function formatTarget(target) {
    const t = String(target || '').trim();
    if (!t) return '';
    if (/^0x[a-f0-9]{6,}$/i.test(t)) return 'wallet ' + t;
    if (t.includes('@') && !t.startsWith('@')) return t;
    return '@' + t.replace(/^@/, '');
  }
  function ownsTarget(s, target) {
    if (!s || !s.user) return false;
    const t = String(target || '').trim().toLowerCase().replace(/^@/, '');
    if (!t) return false;
    const myUser = String(s.user.username || '').toLowerCase();
    const myAddr = String(s.user.address || addrFor(s.user.username)).toLowerCase();
    const myEmail = s.user.email ? String(s.user.email).toLowerCase() : '';
    return t === myUser || t === myAddr || (!!myEmail && t === myEmail);
  }
  const QUOTE_TTL = 60000;
  function quoteSend(s, d, now) {
    now = now || Date.now(); needUser(s);
    const to = d.to && d.to.username ? d.to : resolve(s, d.to);
    const atoms = A(d.atoms);
    if (atoms <= 0n) fail('Enter an amount to send.', 'amount');
    needBalance(s, atoms + GAS, 'This send');
    return {
      to,
      atoms: atoms.toString(),
      unit: d.unit || 'USDC',
      memo: d.memo || '',
      gas: GAS.toString(),
      total: (atoms + GAS).toString(),
      quotedAt: now,
      expiresAt: now + QUOTE_TTL
    };
  }
  function quoteCode(s, d, now) {
    now = now || Date.now(); needUser(s);
    const atoms = A(d.atoms);
    if (atoms <= 0n) fail('Enter an amount for the redeem code.', 'amount');
    needBalance(s, atoms + GAS, 'This redeem code');
    return {
      atoms: atoms.toString(),
      unit: d.unit || 'USDC',
      gas: GAS.toString(),
      total: (atoms + GAS).toString(),
      quotedAt: now,
      expiresAt: now + QUOTE_TTL
    };
  }
  function quoteLock(s, d, now) {
    now = now || Date.now(); needUser(s);
    const p = LOCK_PLANS[d.days];
    if (!p) fail('Locks are 30 or 90 days.', 'days');
    const atoms = A(d.atoms);
    if (atoms <= 0n) fail('Enter a USDC amount to lock.', 'amount');
    needBalance(s, atoms + GAS, 'This lock');
    const reward = lockReward(atoms, p.days);
    return {
      atoms: atoms.toString(),
      unit: 'USDC',
      days: p.days,
      apr: Number(p.aprBp) / 100,
      reward: reward.toString(),
      gas: GAS.toString(),
      total: (atoms + GAS).toString(),
      quotedAt: now,
      expiresAt: now + QUOTE_TTL
    };
  }
  function previewClaim(s, text) {
    if (!s || !s.user) return { ok: false, error: 'Sign in first to claim.' };
    const d = R.read(text);
    if (!d.ok) return { ok: false, error: d.error || 'That code is not valid.' };
    if (d.kind === 'id') {
      if (ownsTarget(s, d.username)) return { ok: false, error: 'That\u2019s your own IncPay ID. Share it so others can send to you.' };
      return { ok: true, kind: 'id', d, label: 'IncPay ID: @' + d.username + ' (' + d.name + ')' };
    }
    if (s.issued[d.key]) {
      return {
        ok: false,
        error: d.kind === 'code'
          ? 'This is a redeem code you created. Share it with the person you\u2019re paying; it can\u2019t be claimed back here.'
          : 'This is a transfer you sent, addressed to ' + formatTarget(d.to) + '. Only the recipient account can claim it.'
      };
    }
    if (s.claimed[d.key]) {
      return { ok: false, error: 'Already claimed on ' + new Date(s.claimed[d.key]).toLocaleString() + '. Each transfer can be claimed once.' };
    }
    if (d.kind === 'claim') {
      if (!ownsTarget(s, d.to)) {
        return { ok: false, error: 'This transfer is addressed to ' + formatTarget(d.to) + '. You\u2019re signed in as @' + s.user.username + ', so it can\u2019t be claimed here.' };
      }
      return { ok: true, kind: 'claim', d, label: 'Claim ready (addressed to ' + formatTarget(d.to) + '): ' + amountText(d.atoms, d.unit) };
    }
    return { ok: true, kind: 'code', d, label: 'Redeem code ' + d.display + ': ' + amountText(d.atoms, d.unit) };
  }

  function claim(s, text, now) {
    now = now || Date.now(); needUser(s);
    const d = R.read(text);
    if (!d.ok) fail(d.error, 'claim');
    if (d.kind === 'id') {
      if (ownsTarget(s, d.username)) fail('That\u2019s your own IncPay ID. Share it so others can send to you.', 'claim');
      const c = addContact(s, d, now);
      return { kind: 'contact', contact: c };
    }
    if (s.issued[d.key]) fail(d.kind === 'code' ? 'This is a transfer code you created. Share it with the person you\u2019re paying; it can\u2019t be claimed back here.' : 'This is a transfer you sent, addressed to ' + formatTarget(d.to) + '. Only the recipient account can claim it.', 'claim');
    if (s.claimed[d.key]) fail('Already claimed on ' + new Date(s.claimed[d.key]).toLocaleString() + '. Each transfer can be claimed once.', 'claim');
    let e;
    if (d.kind === 'claim') {
      if (!ownsTarget(s, d.to)) fail('This transfer is addressed to ' + formatTarget(d.to) + '. You\u2019re signed up as @' + s.user.username + ', so it can\u2019t be claimed here. Nothing was added.', 'claim');
      addContact(s, { username: d.from, name: d.fromName, phone: d.fromPhone }, now);
      e = { type: 'claim', dir: 'in', atoms: d.atoms, unit: d.unit, title: 'From @' + d.from, sub: d.fromName, memo: d.memo, from: d.from, peer: d.from, thread: 'peer:' + d.from };
    } else {
      e = { type: 'claim-code', dir: 'in', atoms: d.atoms, unit: d.unit, title: 'Redeem code claimed', sub: d.display };
    }
    s.claimed[d.key] = now; setBal(s, bal(s) + d.atoms); s.stats.tx++;
    return { kind: d.kind, entry: hist(s, e, now) };
  }

  /* ---------- transaction threads (peers + airtime vendors) ---------- */
  function threads(s) {
    const map = {};
    for (const h of s.history) {
      let key = h.thread;
      if (!key && h.type === 'send' && h.to) key = 'peer:' + h.to;
      if (!key && h.type === 'claim' && h.from) key = 'peer:' + h.from;
      if (!key && h.type === 'airtime' && h.vendor) key = 'airtime:' + h.vendor;
      if (!key) continue;
      if (!map[key]) {
        const isPeer = key.startsWith('peer:');
        const id = key.slice(key.indexOf(':') + 1);
        const contact = isPeer ? s.contacts[id] : null;
        map[key] = {
          key,
          kind: isPeer ? 'peer' : 'airtime',
          id,
          title: isPeer ? '@' + id : id + ' Airtime',
          sub: isPeer ? (contact ? contact.name : (h.sub || '@' + id)) : 'Airtime vendor',
          last: h,
          items: []
        };
      }
      map[key].items.push(h);
    }
    return Object.values(map).sort((a, b) => b.last.t - a.last.t);
  }

  /* ---------- withdraw & buy: ONE quoted rate per transaction (official +/- tier spread) ---------- */
  /* Demo spread schedule (PLACEHOLDERS until the escrow sponsor agrees the real bands;
   * no withdrawal of any size ever pays more than 1%).
   * Withdrawal quoted rate = official * (1 - spread). Buy quoted rate = official * (1 + spread). */
  const WITHDRAW_TIERS = [
    { maxUsdc: 50n, bps: 50n },      // up to 50 USDC: 0.50%
    { maxUsdc: 200n, bps: 40n },     // 50.01-200 USDC: 0.40%
    { maxUsdc: 500n, bps: 30n },     // 200.01-500 USDC: 0.30%
    { maxUsdc: 2000n, bps: 20n },    // 500.01-2,000 USDC: 0.20%
    { maxUsdc: 10000n, bps: 10n },   // 2,000.01-10,000 USDC: 0.10%
    { maxUsdc: null, bps: 5n }       // above 10,000 USDC: 0.05%
  ];
  function divRound(a, b) { a = A(a); b = A(b); return (a + b / 2n) / b; }
  function divCeil(a, b) { a = A(a); b = A(b); return (a + b - 1n) / b; }
  function pickTierByAtoms(equivAtoms) {
    equivAtoms = A(equivAtoms);
    return WITHDRAW_TIERS.find(t => t.maxUsdc === null || equivAtoms <= t.maxUsdc * M.ATOMS_PER_USDC);
  }
  function withdrawTier(koboOrAtoms, isAtoms) {
    const equivAtoms = isAtoms ? A(koboOrAtoms) : A(koboOrAtoms) * M.CUR.NGN.atomsPerMinor;
    const tier = pickTierByAtoms(equivAtoms);
    const effectiveRateKobo = (M.RATE_NGN_PER_USDC * 100n * (10000n - tier.bps)) / 10000n;
    return { bps: tier.bps, effectiveRateKobo };
  }
  function buyTier(kobo) {
    const equivAtoms = A(kobo) * M.CUR.NGN.atomsPerMinor;
    const tier = pickTierByAtoms(equivAtoms);
    const quotedRateKobo = (M.RATE_NGN_PER_USDC * 100n * (10000n + tier.bps)) / 10000n;
    return { bps: tier.bps, quotedRateKobo };
  }
  function quoteBuy(kobo) {
    kobo = A(kobo); if (kobo <= 0n) fail('Enter an amount in naira.', 'amount');
    const t = buyTier(kobo);
    const k = x => x * M.CUR.NGN.atomsPerMinor;
    const receiveAtoms = divRound(k(kobo) * 10000n, 10000n + t.bps);
    const receiveMicro = divRound(receiveAtoms, M.CUR.USDC.atomsPerMinor);
    return {
      kobo: kobo.toString(),
      tierBps: Number(t.bps),
      quotedRateKobo: t.quotedRateKobo.toString(),
      receiveAtoms: receiveAtoms.toString(),
      receiveMicro: receiveMicro.toString()
    };
  }
  function feeSchedule(kobo) {
    const N = n => BigInt(n) * 100n; kobo = A(kobo);
    const fee = N(10); /* flat bank transfer fee, always */
    const vat = fee * 75n / 1000n; // 7.5% exact in kobo
    const stamp = kobo >= N(10000) ? N(50) : 0n;
    return { fee, vat, stamp, total: fee + vat + stamp };
  }
  function shortfallMsg(shortAtoms) {
    const shortKobo = divCeil(shortAtoms, M.CUR.NGN.atomsPerMinor);
    const shortMicro = divCeil(shortAtoms, M.CUR.USDC.atomsPerMinor);
    return 'This withdrawal plus its fees is more than your balance. Short by \u20a6' + M.minorToString(shortKobo, 2, false) + ' (\u2248' + M.minorToString(shortMicro, 6, true) + ' USDC). Reduce the amount.';
  }
  function quoteWithdraw(s, minor, now, bankId, inputUnit) {
    now = now || Date.now(); needUser(s);
    if (!s.user.bvn) fail('Add your BVN before your first withdrawal. It\u2019s required by CBN for cash-out.', 'bvn', 'bvn');
    const bank = getBank(s, bankId);
    if (!bank) fail('Link a verified bank account to withdraw to.', 'bank', 'bank');
    if (!bank.verified) fail('Only BVN-verified bank accounts can receive withdrawals.', 'bank', 'bank');
    minor = A(minor); if (minor <= 0n) fail('Enter an amount to withdraw.', 'amount');
    inputUnit = inputUnit === 'USDC' ? 'USDC' : 'NGN';
    const k = x => x * M.CUR.NGN.atomsPerMinor;
    const gas = GAS; /* on-chain gas (0.026 USDC), debited from balance on top of the amount */
    let t, receiveKobo, amountAtoms, amtKobo, amtMicro;
    if (inputUnit === 'USDC') {
      /* USDC entry: debit stays EXACTLY the typed USDC (+ fees); bank receives USDC * quoted rate.
       * Show Amount's naira side at the withdrawal rate so the sheet reconciles with Bank receives. */
      amtMicro = minor;
      amountAtoms = amtMicro * M.CUR.USDC.atomsPerMinor;
      t = withdrawTier(amountAtoms, true);
      receiveKobo = divRound(amtMicro * t.effectiveRateKobo, 1000000n);
      amtKobo = receiveKobo;
    } else {
      /* Naira entry: bank receives EXACTLY the typed naira; USDC debit flexes via quoted rate */
      receiveKobo = minor;
      t = withdrawTier(receiveKobo, false);
      amountAtoms = divRound(k(receiveKobo) * 10000n, 10000n - t.bps);
      amtKobo = receiveKobo;
      amtMicro = divRound(amountAtoms, M.CUR.USDC.atomsPerMinor);
    }
    const f = feeSchedule(receiveKobo);
    const bankAtoms = k(f.total);
    const totalDebit = amountAtoms + bankAtoms + gas;
    if (bal(s) < totalDebit) fail(shortfallMsg(totalDebit - bal(s)), 'amount', 'balance');
    const gasKobo = divRound(gas, M.CUR.NGN.atomsPerMinor);
    const gasMicro = divRound(gas, M.CUR.USDC.atomsPerMinor);
    const feeMicro = divRound(k(f.fee), M.CUR.USDC.atomsPerMinor);
    const vatMicro = divRound(k(f.vat), M.CUR.USDC.atomsPerMinor);
    const stampMicro = divRound(k(f.stamp), M.CUR.USDC.atomsPerMinor);
    const feesKobo = gasKobo + f.fee + f.vat + f.stamp;
    const feesMicro = gasMicro + feeMicro + vatMicro + stampMicro;
    const totalKobo = amtKobo + feesKobo;
    const totalMicro = amtMicro + feesMicro;
    /* Cashback base = bank transfer fee + VAT + on-chain fee only; stamp duty excluded */
    const cashbackBase = k(f.fee + f.vat) + gas;
    const cashbackAtoms = cashbackOn(s) ? (cashbackBase / 2n) : 0n;
    return {
      inputUnit,
      kobo: receiveKobo.toString(),
      receiveKobo: receiveKobo.toString(),
      tierBps: Number(t.bps),
      effectiveRateKobo: t.effectiveRateKobo.toString(),
      fee: f.fee.toString(),
      feeMicro: feeMicro.toString(),
      vat: f.vat.toString(),
      vatMicro: vatMicro.toString(),
      stamp: f.stamp.toString(),
      stampMicro: stampMicro.toString(),
      gasKobo: gasKobo.toString(),
      gasMicro: gasMicro.toString(),
      gasAtoms: gas.toString(),
      feeAtoms: (bankAtoms + gas).toString(),
      amountKobo: amtKobo.toString(),
      amountMicro: amtMicro.toString(),
      amountAtoms: amountAtoms.toString(),
      feesKobo: feesKobo.toString(),
      feesMicro: feesMicro.toString(),
      totalKobo: totalKobo.toString(),
      totalMicro: totalMicro.toString(),
      totalAtoms: totalDebit.toString(),
      bank: Object.assign({}, bank),
      cashback: cashbackAtoms.toString(),
      cashbackKobo: divRound(cashbackAtoms, M.CUR.NGN.atomsPerMinor).toString(),
      cashbackMicro: divRound(cashbackAtoms, M.CUR.USDC.atomsPerMinor).toString(),
      at: now,
      expiresAt: now + 60000
    };
  }
  function withdraw(s, q, now) {
    now = now || Date.now();
    if (now > q.expiresAt) fail('This 60-second quote expired. Tap Re-quote to refresh at the live rate.', 'quote', 'expired');
    const total = A(q.totalAtoms);
    if (bal(s) < total) fail(shortfallMsg(total - bal(s)), 'amount', 'balance');
    checkLimit(s, total, now);
    const prevTier = tier(s).n;
    setBal(s, bal(s) - total); recordOut(s, total, now);
    s.stats.withdrawals = (s.stats.withdrawals || 0) + 1;
    s.stats.withdrawnAtoms = (A(s.stats.withdrawnAtoms || '0') + total).toString();
    const payoutAtoms = BigInt(q.receiveKobo || q.kobo) * M.CUR.NGN.atomsPerMinor;
    try { enginePayout(s, payoutAtoms, now); } catch (_) {}
    const newTier = tier(s).n;
    let upgradedTier = null;
    if (newTier > prevTier) { s.stats.tierPrompted = newTier; upgradedTier = newTier; }
    const settlement = 'Withdrawal sent. Your bank is credited in about one minute.';
    const e = hist(s, {
      type: 'withdraw', dir: 'out', atoms: total, unit: 'USDC',
      title: 'Withdrawal to ' + q.bank.bank,
      sub: '\u2022\u2022' + q.bank.number.slice(-4) + ' \u00b7 receives ' + M.ngn(payoutAtoms),
      settlement, quote: q, upgradedTier
    }, now);
    const back = A(q.cashback || 0);
    if (back > 0n) {
      setBal(s, bal(s) + back); s.cashback = (A(s.cashback) + back).toString();
      hist(s, { type: 'cashback', dir: 'in', atoms: back, unit: 'NGN', title: 'Cashback', sub: '50% of withdrawal fees returned' }, now);
    }
    return e;
  }

  /* ---------- virtual account (₦50 activation deposit from verified bank) ---------- */
  function issueVA(s, now) {
    needUser(s);
    const hasVerifiedBank = Array.isArray(s.banks) && s.banks.some(b => b && b.verified);
    if (!s.user.bvn && !hasVerifiedBank) fail('Add your BVN to get a virtual account. CBN requires it for account numbers.', 'bvn', 'bvn');
    if (s.va && !s.va.closed) fail('You already have a virtual account.');
    let n = '8'; for (let i = 0; i < 9; i++) n += Math.floor(Math.random() * 10);
    s.va = {
      number: n,
      bank: 'IncPay MFB (demo)',
      name: s.user.name,
      issuedAt: now || Date.now(),
      active: false,
      reserve: '0',
      requiredReserve: activationReserveAtoms(s).toString(),
      activatedByBank: null,
      closed: false
    };
    return s.va;
  }

  function activateVA(s, bankId, now) {
    now = now || Date.now();
    if (!s.va || s.va.closed) fail('Issue a virtual account first.', null, 'va');
    if (s.va.active) fail('Your virtual account is already active.');
    const bank = getBank(s, bankId);
    if (!bank || !bank.verified) fail('Activation requires a ' + M.ngn(activationReserveAtoms(s)) + ' deposit from one of your BVN-verified linked banks, never an unverified account.', 'bank', 'bank');
    const req = activationReserveAtoms(s);
    s.va.active = true;
    s.va.activatedAt = now;
    s.va.activatedByBank = bank.bank + ' \u2022\u2022' + bank.number.slice(-4);
    s.va.reserve = req.toString();
    s.stats.tx++;
    return hist(s, {
      type: 'va-activate', dir: 'ext', atoms: req, unit: 'NGN',
      title: 'Virtual account activated',
      sub: M.ngn(req) + ' deposited from verified ' + bank.bank + ' \u2022\u2022' + bank.number.slice(-4) + ' \u00b7 held as reserve until closure',
      demo: true
    }, now);
  }

  function creditVA(s, kobo, now, bankId) {
    now = now || Date.now();
    if (!s.va || s.va.closed) fail('Get a virtual account first.', null, 'va');
    const atoms = A(kobo) * M.CUR.NGN.atomsPerMinor;
    if (atoms <= 0n) fail('Enter the amount to credit.', 'amount');
    if (!s.va.active) {
      const bank = getBank(s, bankId);
      if (!bank || !bank.verified) {
        fail('Your virtual account is pending activation. Send the ' + M.ngn(activationReserveAtoms(s)) + ' activation deposit from a BVN-verified linked bank first.', 'bank', 'pending-va');
      }
      const req = activationReserveAtoms(s);
      if (atoms < req) {
        fail('The activation deposit from your verified bank must be at least ' + M.ngn(req) + '.', 'amount');
      }
      s.va.active = true;
      s.va.activatedAt = now;
      s.va.activatedByBank = bank.bank + ' \u2022\u2022' + bank.number.slice(-4);
      s.va.reserve = req.toString();
      const spendable = atoms - req;
      setBal(s, bal(s) + spendable);
      s.stats.tx++;
      return hist(s, {
        type: 'fund', dir: 'in', atoms: spendable, unit: 'NGN',
        title: 'Virtual account activated & credited',
        sub: 'Demo transfer of ' + M.ngn(atoms) + ' from verified ' + bank.bank + ' \u00b7 ' + M.ngn(req) + ' held as activation reserve',
        demo: true
      }, now);
    }
    setBal(s, bal(s) + atoms); s.stats.tx++;
    return hist(s, { type: 'fund', dir: 'in', atoms, unit: 'NGN', title: 'Virtual account credit', sub: 'Demo inbound transfer of ' + M.ngn(atoms), demo: true }, now);
  }

  function closeVA(s, bankId, now) {
    if (!s.va || s.va.closed) fail('There\u2019s no open virtual account to close.');
    const bank = getBank(s, bankId);
    if (!bank) fail('Link a verified personal bank account first. Your activation reserve is released there when the account closes.', 'bank', 'bank');
    const r = A(s.va.reserve);
    s.va.closed = true; s.va.closedAt = now || Date.now(); s.va.reserve = '0';
    return hist(s, {
      type: 'reserve', dir: 'ext', atoms: r, unit: 'NGN',
      title: 'Virtual account closed',
      sub: r > 0n ? M.ngn(r) + ' activation reserve released to ' + bank.bank + ' \u2022\u2022' + bank.number.slice(-4) : 'No reserve was held'
    }, now);
  }

  function fundOnchain(s, micro, now) {
    needUser(s);
    const atoms = A(micro) * M.CUR.USDC.atomsPerMinor; if (atoms <= 0n) fail('Enter the USDC amount to deposit.', 'amount');
    setBal(s, bal(s) + atoms); s.stats.tx++;
    return hist(s, { type: 'fund', dir: 'in', atoms, unit: 'USDC', title: 'Onchain deposit (demo)', sub: 'Simulated. Nothing touched a chain.', demo: true }, now);
  }

  /* ---------- airtime (threaded by vendor) ---------- */
  function airtime(s, d, now) {
    now = now || Date.now(); needUser(s);
    if (!NETWORKS.includes(d.network)) fail('Pick a network.', 'network');
    const phone = checkPhone(d.phone);
    const kobo = A(d.kobo);
    if (kobo < 5000n || kobo > 50000000n) fail('Airtime is \u20a650 to \u20a6500,000 per top-up.', 'amount');
    if (kobo % 100n !== 0n) fail('Airtime is sold in whole naira.', 'amount');
    const atoms = kobo * M.CUR.NGN.atomsPerMinor;
    needBalance(s, atoms + GAS, 'This top-up'); checkLimit(s, atoms, now);
    setBal(s, bal(s) - atoms - GAS); recordOut(s, atoms, now);
    return hist(s, {
      type: 'airtime', dir: 'out', atoms, unit: 'NGN',
      title: d.network + ' airtime',
      sub: phone === s.user.phone ? 'Your line' : maskPhone(phone),
      vendor: d.network, phone, thread: 'airtime:' + d.network
    }, now);
  }

  /* ---------- locks (USDC only) ---------- */
  function lockReward(atoms, days) { const p = LOCK_PLANS[days]; return M.mulDivFloor(A(atoms) * p.aprBp, BigInt(p.days), 10000n * 365n); }
  function lock(s, d, now) {
    now = now || Date.now(); needUser(s);
    const p = LOCK_PLANS[d.days]; if (!p) fail('Locks are 30 or 90 days.', 'days');
    const atoms = A(d.atoms); if (atoms <= 0n) fail('Enter a USDC amount to lock.', 'amount');
    needBalance(s, atoms, 'This lock');
    setBal(s, bal(s) - atoms);
    const L = { id: nextId(s), atoms: atoms.toString(), unit: 'USDC', days: p.days, apr: Number(p.aprBp) / 100, start: now, maturesAt: now + p.days * DAY, reward: lockReward(atoms, p.days).toString(), claimed: false };
    s.locks.unshift(L);
    hist(s, { type: 'lock', dir: 'out', atoms, unit: 'USDC', title: p.days + '-day USDC lock', sub: 'Est. reward ' + M.usd(A(L.reward)) + ' \u00b7 matures ' + new Date(L.maturesAt).toLocaleDateString() }, now);
    return L;
  }
  function claimLock(s, id, now) {
    now = now || Date.now();
    const L = s.locks.find(x => x.id === id); if (!L) fail('That lock no longer exists.');
    if (L.claimed) fail('Already claimed.');
    if (now < L.maturesAt) fail('This lock matures on ' + new Date(L.maturesAt).toLocaleDateString() + '. You can claim it then.');
    const total = A(L.atoms) + A(L.reward);
    L.claimed = true; L.claimedAt = now; setBal(s, bal(s) + total); s.stats.tx++;
    return hist(s, { type: 'unlock', dir: 'in', atoms: total, unit: 'USDC', title: L.days + '-day USDC lock claimed', sub: 'Principal ' + M.usd(A(L.atoms)) + ' + reward ' + M.usd(A(L.reward)) }, now);
  }
  function matureNow(s, id, now) { const L = s.locks.find(x => x.id === id); if (L && !L.claimed) { L.maturesAt = now || Date.now(); L.demoMatured = true; } return L; }

  /* ---------- global virtual card (draws directly from on-chain USDC balance; no pre-fund) ---------- */
  function luhn(p) { let sum = 0, alt = true; for (let i = p.length - 1; i >= 0; i--) { let n = +p[i]; if (alt) { n *= 2; if (n > 9) n -= 9; } sum += n; alt = !alt; } return (10 - sum % 10) % 10; }
  function createCard(s, now) {
    needUser(s); if (s.card) fail('You already have a virtual card.');
    let p = '539983'; while (p.length < 15) p += Math.floor(Math.random() * 10); p += luhn(p);
    const d = new Date(now || Date.now()); const exp = String(d.getMonth() + 1).padStart(2, '0') + '/' + String((d.getFullYear() + 3) % 100).padStart(2, '0');
    s.card = { pan: p, exp, cvv: String(Math.floor(100 + Math.random() * 900)), limit: null, blocked: false, frozen: false, createdAt: now || Date.now() };
    return s.card;
  }
  function needCard(s) { if (!s.card) fail('You don\u2019t have a virtual card yet. Create one for free.', null, 'nocard'); }
  function setCardLimit(s, atoms) { needCard(s); if (atoms != null && A(atoms) <= 0n) fail('A limit must be more than zero, or remove the limit.', 'limit'); s.card.limit = atoms == null ? null : A(atoms).toString(); }
  function blockCard(s, on) { needCard(s); s.card.blocked = !!on; }
  function freezeCard(s, on) { needCard(s); s.card.frozen = !!on; }
  function deleteCard(s) { needCard(s); s.card = null; }
  function chargeCard(s, d, now) {
    now = now || Date.now(); needCard(s);
    const atoms = A(d.kobo) * M.CUR.NGN.atomsPerMinor; if (atoms <= 0n) fail('Enter the charge amount.', 'amount');
    if (s.card.blocked) fail('Declined: your virtual card is blocked. Unblock it to use it.', 'amount', 'blocked');
    if (s.card.frozen) fail('Declined: your virtual card is frozen. Unfreeze it to use it.', 'amount', 'frozen');
    if (s.card.limit != null && atoms > A(s.card.limit)) fail('Declined: ' + M.ngn(atoms) + ' is above your per-insert limit of ' + M.ngn(A(s.card.limit)) + '.', 'amount', 'cardlimit');
    needBalance(s, atoms + GAS, 'This card payment'); checkLimit(s, atoms + GAS, now);
    setBal(s, bal(s) - atoms - GAS); recordOut(s, atoms + GAS, now);
    return hist(s, { type: 'card', dir: 'out', atoms, unit: 'NGN', title: (d.merchant || 'Global card payment') + ' (demo)', sub: 'Virtual card \u2022\u2022' + s.card.pan.slice(-4) + ' \u00b7 settled on-chain' }, now);
  }

  /* ---------- closed-loop physical card (request -> delivered -> activate; no CVV; ICP serial; 3 methods) ---------- */
  function genPhysicalSerial() { let serial = 'ICP9'; for (let i = 0; i < 6; i++) serial += Math.floor(Math.random() * 10); return serial; }
  function requestPhysicalCard(s, now) {
    needUser(s); if (s.physicalCard) fail('You already have a physical IncPay card.');
    s.physicalCard = {
      serial: genPhysicalSerial(),
      status: 'requested',
      salt: null,
      pinHash: null,
      limit: null,
      blocked: false,
      frozen: false,
      methods: { insert: true, swipe: true, tap: true },
      createdAt: now || Date.now()
    };
    return s.physicalCard;
  }
  function markPhysicalDelivered(s, now) {
    needPhysical(s);
    s.physicalCard.status = 'delivered';
    s.physicalCard.deliveredAt = now || Date.now();
    return s.physicalCard;
  }
  function activatePhysicalCard(s, d, now) {
    needPhysical(s);
    const code = String(d.serial || '').trim().toUpperCase();
    if (code !== s.physicalCard.serial) fail('Card code does not match the delivered card (' + s.physicalCard.serial + ').', 'serial');
    const p = checkPin(d.pin);
    const salt = Math.random().toString(36).slice(2, 10);
    s.physicalCard.salt = salt;
    s.physicalCard.pinHash = hashPin(p, salt);
    s.physicalCard.status = 'active';
    s.physicalCard.activatedAt = now || Date.now();
    return s.physicalCard;
  }
  function createPhysicalCard(s, pin, now) {
    needUser(s); if (s.physicalCard) fail('You already have a physical IncPay card.');
    const p = checkPin(pin);
    const salt = Math.random().toString(36).slice(2, 10);
    s.physicalCard = {
      serial: genPhysicalSerial(),
      status: 'active',
      salt,
      pinHash: hashPin(p, salt),
      limit: null,
      blocked: false,
      frozen: false,
      methods: { insert: true, swipe: true, tap: true },
      createdAt: now || Date.now()
    };
    return s.physicalCard;
  }
  function needPhysical(s) { if (!s.physicalCard) fail('You don\u2019t have a physical IncPay card yet.'); }
  function setPhysicalPin(s, newPin) { needPhysical(s); if (s.physicalCard.status !== 'active') fail('Activate your physical card first.'); const p = checkPin(newPin); s.physicalCard.pinHash = hashPin(p, s.physicalCard.salt); }
  function setPhysicalLimit(s, atoms) { needPhysical(s); if (atoms != null && A(atoms) <= 0n) fail('A limit must be more than zero, or allow any amount.', 'limit'); s.physicalCard.limit = atoms == null ? null : A(atoms).toString(); }
  function blockPhysicalCard(s, on) { needPhysical(s); s.physicalCard.blocked = !!on; }
  function freezePhysicalCard(s, on) { needPhysical(s); s.physicalCard.frozen = !!on; }
  function setPhysicalMethods(s, methods) {
    needPhysical(s);
    const cur = s.physicalCard.methods || { insert: true, swipe: true, tap: true };
    s.physicalCard.methods = {
      insert: methods.insert !== undefined ? !!methods.insert : cur.insert,
      swipe: methods.swipe !== undefined ? !!methods.swipe : cur.swipe,
      tap: methods.tap !== undefined ? !!methods.tap : cur.tap
    };
    return s.physicalCard.methods;
  }
  function deletePhysicalCard(s) { needPhysical(s); s.physicalCard = null; }
  function tapPhysicalPos(s, d, now) {
    now = now || Date.now(); needPhysical(s);
    if (s.physicalCard.status !== 'active') fail('Activate your delivered physical card before using it.', 'amount', 'inactive');
    if (s.physicalCard.blocked) fail('Declined at IncPay POS: physical card is blocked.', 'amount', 'blocked');
    if (s.physicalCard.frozen) fail('Declined at IncPay POS: physical card is frozen.', 'amount', 'frozen');
    const method = d.method || 'tap';
    const methods = s.physicalCard.methods || { insert: true, swipe: true, tap: true };
    if (!methods[method]) fail('Declined: ' + method + ' is turned off in your physical card settings.', 'amount', 'method');
    if (s.physicalCard.pinHash !== hashPin(String(d.pin || ''), s.physicalCard.salt)) fail('Incorrect physical card PIN.', 'pin');
    const atoms = A(d.kobo) * M.CUR.NGN.atomsPerMinor; if (atoms <= 0n) fail('Enter the POS charge amount.', 'amount');
    if (s.physicalCard.limit != null && atoms > A(s.physicalCard.limit)) fail('Declined at IncPay POS: ' + M.ngn(atoms) + ' exceeds per-insert limit of ' + M.ngn(A(s.physicalCard.limit)) + '.', 'amount', 'cardlimit');
    needBalance(s, atoms + GAS, 'This IncPay POS payment'); checkLimit(s, atoms + GAS, now);
    setBal(s, bal(s) - atoms - GAS); recordOut(s, atoms + GAS, now);
    return hist(s, { type: 'pos', dir: 'out', atoms, unit: 'NGN', title: (d.merchant || 'IncPay POS Terminal') + ' (demo)', sub: 'Physical card ' + s.physicalCard.serial + ' \u00b7 ' + method }, now);
  }

  /* ---------- two-way corridor engine demo ---------- */
  function enginePayout(s, atoms, now) {
    now = now || Date.now(); const e = s.engine; atoms = A(atoms);
    let ngn = A(e.ngn), usdc = A(e.usdc); const start = A(e.start);
    if (atoms <= 0n) fail('Payout must be more than zero.');
    if (atoms > ngn) fail('The naira pool can\u2019t cover ' + M.ngn(atoms) + ' right now.');
    ngn -= atoms; usdc += atoms; e.payouts++;
    e.log.unshift({ t: now, kind: 'payout', msg: 'USDC \u2192 NGN payout ' + M.ngn(atoms) + ' (' + M.usd(atoms) + ' into USDC side). Naira side at ' + pct(ngn, start) + ' of pre-fund.' });
    if (ngn * 100n <= start * 40n) {
      const need = start - ngn; const take = need < usdc ? need : usdc;
      usdc -= take; ngn += take; e.rebalances++;
      e.log.unshift({ t: now, kind: 'rebalance', msg: 'Naira side fell to 40%. Rebalanced with ' + M.usd(take) + ' (' + M.ngn(take) + '), taking only what was needed.' });
    }
    e.ngn = ngn.toString(); e.usdc = usdc.toString(); if (e.log.length > 200) e.log.length = 200;
    return e;
  }
  function engineInflow(s, atoms, now) {
    now = now || Date.now(); const e = s.engine; atoms = A(atoms);
    let ngn = A(e.ngn), usdc = A(e.usdc); const start = A(e.start);
    if (atoms <= 0n) fail('Inflow must be more than zero.');
    if (atoms > usdc) fail('The USDC pool can\u2019t cover ' + M.usd(atoms) + ' right now.');
    ngn += atoms; usdc -= atoms; e.inflows = (e.inflows || 0) + 1;
    e.log.unshift({ t: now, kind: 'info', msg: 'NGN \u2192 USDC funding ' + M.ngn(atoms) + ' (' + M.usd(atoms) + ' credited to user ledger). Naira side at ' + pct(ngn, start) + ' of pre-fund.' });
    e.ngn = ngn.toString(); e.usdc = usdc.toString(); if (e.log.length > 200) e.log.length = 200;
    return e;
  }
  function pct(a, b) { const bp = A(a) * 10000n / A(b); return (bp / 100n).toString() + '.' + (bp % 100n).toString().padStart(2, '0') + '%'; }

  function saveRoutine(s, d, now) {
    if (!verifyPin(s, d && d.pin)) fail('Incorrect transfer code. Nothing was saved.', 'pin');
    const name = String((d && d.name) || '').toLowerCase().trim();
    if (!/^[a-z0-9_-]{2,24}$/.test(name)) fail('A routine name is 2 to 24 letters, digits, dashes or underscores.', 'name');
    const cmd = String((d && d.cmd) || '').trim();
    if (!cmd) fail('A routine needs the action it should repeat.', 'cmd');
    s.routines[name] = { cmd: cmd, createdAt: now || Date.now() };
    return { name: name, cmd: cmd };
  }

  const api = {
    UserError, fresh, migrate, freshEngine, TIERS, NETWORKS, BANKS, LOCK_PLANS, CASHBACK_AFTER, USER_RE,
    activationReserveAtoms, normPhone, checkPhone, maskPhone, checkName, checkPin, verifyPin, checkBvn, checkEmail,
    usernameStatus, signup, setBvn, setEmail, setPhone, myId, addContact, addrFor, GAS,
    generateRecoveryPhrase, checkLoginCode, checkPassword, verifyPassword,
    setTransferCode, changeLoginCode, changeTransferCode, revealRecoveryPhrase, recoverWithPhrase, loginWithGoogle, markCodeClaimed,
    DATA_PLANS, BILLERS, data, bill,
    linkBank, removeBank, getBank, setBank,
    tier, usedToday, leftToday, cashbackOn, resolve, send, makeCode, cancelCode, claim, previewClaim, ownsTarget, formatTarget, threads,
    quoteSend, quoteCode, quoteLock,
    saveRoutine, pauseRoutine, editRoutine, deleteRoutine,
    feeSchedule, WITHDRAW_TIERS, withdrawTier, buyTier, quoteBuy, quoteWithdraw, withdraw,
    issueVA, activateVA, creditVA, closeVA, fundOnchain, airtime,
    lockReward, lock, claimLock, matureNow,
    createCard, setCardLimit, blockCard, freezeCard, deleteCard, chargeCard,
    requestPhysicalCard, markPhysicalDelivered, activatePhysicalCard,
    createPhysicalCard, setPhysicalPin, setPhysicalLimit, blockPhysicalCard, freezePhysicalCard, setPhysicalMethods, deletePhysicalCard, tapPhysicalPos,
    enginePayout, engineInflow, pct, amountText, bal
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Core = api;
})(typeof window !== 'undefined' ? window : globalThis);
