/* IncPay v1.5 UI controller:
 * Strict 3-value palette (Ash Black #121316 / White #FFFFFF, Text, shared Ash Grey #6E7278),
 * Apple Liquid Glass slider driving both tab bar and AI mark from fully clear to fully opaque,
 * Cash-App-scale hero balance with eye hide/show + swap, distinct Home actions, compact Activity,
 * Services sub-screen menu (with Card Maintenance), Profile sub-screen menu (with Read-Only Corridor),
 * and AI panel that guides funding without ever funding directly. */
(function () {
  'use strict';
  const M = window.Money, R = window.Rails, C = window.Core, AI = window.AI;
  const STORE_KEY = 'incpay_v1_state';
  const $ = id => document.getElementById(id);
  const TAB_LABELS = { home: 'Home', send: 'Send', receive: 'Receive', services: 'Services', profile: 'Profile' };
  const SVC_SUBS = ['airtime', 'data', 'bills', 'cards', 'locks'];
  const PR_SUBS = ['about', 'edit', 'account', 'security', 'tier', 'banks', 'corridor', 'appearance', 'routines', 'contacts', 'reset'];

  let S = loadState();
  let sessionUnlocked = false;
  let suDraft = { name: '', phone: '', password: '', bvn: null, username: '' };
  let currentTab = 'home';
  let activeSvc = null;
  let activePrSub = null;
  let navBusy = false;
  let histMode = 'all';
  let activeThreadKey = null;
  let sendMode = 'user';
  let sendAllAtoms = null;
  let pendingSend = null;
  let wdUnit = 'NGN';
  let wdBankId = null;
  let wdQuote = null;
  let wdTimerId = null;
  let wdReviewQuote = null;
  let wrvTimerId = null;
  let pendingSaveContact = null;
  let airNet = 'MTN';
  let dataNet = 'MTN';
  let dataCat = 'Hot Deals';
  let lockDays = 30;
  let cardKind = 'physical';
  let cardRevealed = false;
  let pcardRevealed = false;
  let pendingCardRevealTarget = null;
  let pendingRedeem = null;
  let pendingLock = null;
  let pendingRoutine = null;
  let editingRoutineName = null;
  let csTimerId = null, crTimerId = null, clTimerId = null;
  let fundTimerId = null;
  let fundExpiresAt = 0;
  let toastId = null;
  let rcCopyText = '';

  function loadState() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.v === 1) return C.migrate(parsed);
      }
    } catch (_) {}
    return C.fresh();
  }
  function save() { try { if (S.user && !S.user.address) S.user.address = C.addrFor(S.user.username); localStorage.setItem(STORE_KEY, JSON.stringify(S)); } catch (_) {} }

  function toast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastId);
    toastId = setTimeout(() => el.classList.remove('show'), 2800);
  }
  function showErr(id, msg) { const el = $(id); el.textContent = msg; el.classList.remove('hidden'); }
  function clearErr(id) { const el = $(id); el.textContent = ''; el.classList.add('hidden'); }

  function copyText(text, label) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(() => toast((label || 'Copied') + ' to clipboard.')).catch(() => fallbackCopy(text, label));
    } else fallbackCopy(text, label);
  }
  function fallbackCopy(text, label) {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast((label || 'Copied') + ' to clipboard.'); }
    catch (_) { toast('Select and copy the text manually.'); }
    document.body.removeChild(ta);
  }

  /* ---------- Strict 3-Value Theme + Apple Liquid Glass Transparency ---------- */
  function applyTheme(theme) {
    const t = theme === 'white' ? 'white' : 'black';
    S.settings.theme = t;
    document.documentElement.dataset.theme = t;
    document.querySelectorAll('#pr-theme button').forEach(b => b.classList.toggle('on', b.dataset.theme === t));
    if ($('pr-m-theme-badge')) $('pr-m-theme-badge').textContent = t === 'white' ? 'Light' : 'Dark';
    S.settings.glass = 62;
    applyGlass(S.settings.glass);
  }

  function applyGlass(val) {
    const v = Math.max(0, Math.min(100, Number(val) || 0));
    S.settings.glass = v;
    const root = document.documentElement.style;
    [
      '--glass-bg', '--glass-bg-strong', '--glass-bar-bg', '--glass-ai-bg',
      '--glass-hi-bg', '--glass-border', '--glass-highlight', '--glass-sheen',
      '--glass-bar-blur', '--glass-blur', '--ambient-o', '--veil-o',
      '--shadow', '--fab-glass', '--fab-blur'
    ].forEach(p => root.removeProperty(p));
  }

  function applyAiSide() {
    const fab = $('ai-fab');
    fab.style.left = '';
    fab.style.right = '';
    fab.classList.toggle('side-left', S.settings.aiSide === 'left');
    fab.classList.toggle('side-right', S.settings.aiSide !== 'left');
    document.querySelectorAll('#pr-ai-side button').forEach(b => b.classList.toggle('on', b.dataset.side === S.settings.aiSide));
    document.querySelectorAll('#pr-ai-hist button').forEach(b => b.classList.toggle('on', (b.dataset.save === 'on') === !!S.settings.saveAiChat));
  }

  /* ---------- Sub-screen Navigation (Services & Profile) ---------- */
  function openService(name) {
    activeSvc = name || null;
    if (activeSvc !== 'cards') { cardRevealed = false; pcardRevealed = false; }
    $('svc-menu-view').classList.toggle('hidden', !!activeSvc);
    for (const k of SVC_SUBS) $('svc-' + k).classList.toggle('hidden', activeSvc !== k);
    $('pages').scrollTop = 0;
    renderAll();
  }
  function openProfileSub(name) {
    activePrSub = name || null;
    if (activePrSub !== 'security' && $('sec-phrase-box')) {
      $('sec-phrase-box').classList.add('hidden');
      $('sec-gate').classList.remove('hidden');
      if ($('sec-code-in')) $('sec-code-in').value = '';
    }
    $('pr-menu-view').classList.toggle('hidden', !!activePrSub);
    for (const k of PR_SUBS) $('pr-sub-' + k).classList.toggle('hidden', activePrSub !== k);
    $('pages').scrollTop = 0;
    renderAll();
    if (name === 'corridor') { if (window.__ipfn) window.__ipfn.startCxDrip(); } else { if (window.__ipfn) window.__ipfn.stopCxDrip(); }
  }

  function clearSendResults() {
    if ($('s-out-user-card')) $('s-out-user-card').classList.add('hidden');
    if ($('s-out-code-card')) $('s-out-code-card').classList.add('hidden');
  }

  /* ---------- Deliberate Smooth Screen Load Transition ---------- */
  function setActiveNav(tab) {
    document.querySelectorAll('#tabbar .tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
    document.querySelectorAll('#rail-nav .rail-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  }

  function goTab(tab, opts) {
    if (!sessionUnlocked) return;
    if (window.__ipfn) window.__ipfn.stopCxDrip();
    /* Item 13: claimable send result is TRANSIENT and clears the moment user leaves Send */
    if (currentTab === 'send' && tab !== 'send') clearSendResults();
    if (tab !== 'services') { cardRevealed = false; pcardRevealed = false; }
    opts = opts || {};
    if (opts.instant || tab === currentTab) {
      currentTab = tab;
      if (tab === 'services' && !opts.keepSub) openService(opts.sub || null);
      if (tab === 'profile' && !opts.keepSub) openProfileSub(opts.sub || null);
      document.querySelectorAll('.page').forEach(p => p.classList.toggle('active', p.id === 'p-' + tab));
      setActiveNav(tab);
      $('pages').scrollTop = 0;
      renderAll();
      if (opts.after) opts.after();
      return;
    }
    if (navBusy) return;
    navBusy = true;
    setActiveNav(tab);

    const loader = $('nav-loader');
    const curtain = $('screen-curtain');
    $('curtain-label').textContent = 'Loading ' + (TAB_LABELS[tab] || tab);

    loader.classList.remove('loading');
    void loader.offsetWidth;
    loader.classList.add('loading');
    curtain.classList.add('show');

    setTimeout(() => {
      currentTab = tab;
      if (tab === 'services') openService(opts.sub || null);
      if (tab === 'profile') openProfileSub(opts.sub || null);
      document.querySelectorAll('.page').forEach(p => p.classList.toggle('active', p.id === 'p-' + tab));
      $('pages').scrollTop = 0;
      renderAll();
      curtain.classList.remove('show');
      setTimeout(() => {
        loader.classList.remove('loading');
        navBusy = false;
        if (opts.after) opts.after();
      }, 150);
    }, 240);
  }

  function clearAllTxForms() {
    ['s-to', 's-amt', 's-memo', 'sc-amt', 'wd-amt', 'air-phone', 'air-amt', 'data-phone', 'bill-ref', 'bill-amt'].forEach(id => {
      if ($(id)) $(id).value = '';
    });
    if ($('air-resolved')) { $('air-resolved').textContent = ''; $('air-resolved').classList.add('hidden'); }
    if ($('s-resolved-tag')) $('s-resolved-tag').textContent = '';
    if ($('s-conv')) $('s-conv').textContent = '';
    sendAllAtoms = null;
  }

  function openModal(id) { $(id).classList.remove('hidden'); }
  function closeModal(id) {
    $(id).classList.add('hidden');
    if (id === 'm-thread') activeThreadKey = null;
    if (id === 'm-receipt') { clearAllTxForms(); clearSendResults(); }
  }
  function cancelFlow(id) {
    $(id).classList.add('hidden');
    if (id === 'm-withdraw' || id === 'm-wd-review') {
      if ($('m-withdraw')) $('m-withdraw').classList.add('hidden');
      if ($('m-wd-review')) $('m-wd-review').classList.add('hidden');
      clearInterval(wdTimerId); clearInterval(wrvTimerId);
      wdQuote = null; wdReviewQuote = null;
      if ($('wd-amt')) $('wd-amt').value = '';
      if ($('wrv-pin')) $('wrv-pin').value = '';
      if ($('wd-quote-box')) $('wd-quote-box').classList.add('hidden');
      if ($('wd-timer')) $('wd-timer').classList.add('hidden');
      clearErr('wd-err'); clearErr('wrv-err');
    } else if (id === 'm-fund') {
      clearInterval(fundTimerId); fundExpiresAt = 0;
      if ($('fn-amt')) $('fn-amt').value = '';
      if ($('fn-usdc')) $('fn-usdc').textContent = '0.00 USDC';
      if ($('fn-rate-note')) $('fn-rate-note').textContent = 'Tier-buffer rate quotes live as you type';
    } else if (id === 'm-confirm-svc') {
      if (window.__ipfn && window.__ipfn.cancelSvc) window.__ipfn.cancelSvc();
      clearAllTxForms();
    }
  }

  /* ---------- Signup Flow (6 steps including scroll-to-accept Terms before Username) ---------- */
  const SU_STEPS = [1, 2, 3, 'terms', 4, 5];
  function showSignupStep(step) {
    const idx = SU_STEPS.indexOf(step);
    for (const k of SU_STEPS) {
      const el = $('su-' + k);
      if (el) el.classList.toggle('hidden', k !== step);
    }
    const dots = $('su-dots').children;
    for (let i = 0; i < dots.length; i++) {
      dots[i].classList.toggle('on', i === idx);
      dots[i].classList.toggle('done', i < idx);
    }
  }
  function bindSignup() {
    if ($('su-country')) {
      $('su-country').onchange = () => {
        const opt = $('su-country').selectedOptions[0];
        const ph = opt && opt.dataset && opt.dataset.ph ? opt.dataset.ph : 'Select a country code first';
        $('su-phone').placeholder = ph;
      };
    }
    if ($('su-back-1')) $('su-back-1').onclick = () => showLoginScreen();
    $('su-next-1').onclick = () => {
      clearErr('su-err-1');
      try {
        const cc = $('su-country') ? $('su-country').value : '';
        if (!cc) { showErr('su-err-1', 'Select your country dialing code first.'); return; }
        const rawNum = $('su-phone').value.trim().replace(/^0+/, '');
        suDraft.phone = C.checkPhone(cc + rawNum);
        suDraft.channel = 'phone';
        suDraft.email = '';
        showSignupStep(2); $('su-name').focus();
      } catch (e) { showErr('su-err-1', e.message); }
    };
    $('su-back-2').onclick = () => {
      if (suDraft.channel === 'google') { showLoginScreen(); return; }
      showSignupStep(1);
    };
    $('su-next-2').onclick = () => {
      clearErr('su-err-2');
      try {
        suDraft.name = C.checkName($('su-name').value);
        showSignupStep(3); $('su-pin').focus();
      } catch (e) { showErr('su-err-2', e.message); }
    };
    $('su-back-3').onclick = () => showSignupStep(2);
    $('su-next-3').onclick = () => {
      clearErr('su-err-3');
      try {
        const code = C.checkLoginCode($('su-pin').value);
        if (code !== String($('su-pin2').value || '').replace(/\s+/g, '')) { showErr('su-err-3', 'Those two login codes do not match.'); return; }
        suDraft.password = code;
        const tBox = $('su-terms-box');
        if (tBox) tBox.scrollTop = 0;
        if ($('su-terms-accept')) $('su-terms-accept').disabled = true;
        if ($('su-terms-hint')) $('su-terms-hint').textContent = 'Scroll to the bottom to enable Accept.';
        showSignupStep('terms');
      } catch (e) { showErr('su-err-3', e.message); }
    };
    if ($('su-terms-box')) {
      $('su-terms-box').onscroll = () => {
        const box = $('su-terms-box');
        if (box.scrollTop + box.clientHeight >= box.scrollHeight - 10) {
          $('su-terms-accept').disabled = false;
          if ($('su-terms-hint')) $('su-terms-hint').textContent = 'Terms read. Tap Accept & continue.';
        }
      };
    }
    if ($('su-terms-back')) $('su-terms-back').onclick = () => showSignupStep(3);
    if ($('su-terms-accept')) $('su-terms-accept').onclick = () => { showSignupStep(4); $('su-user').focus(); };
    $('su-back-4').onclick = () => showSignupStep('terms');
    $('su-user').oninput = () => {
      clearErr('su-err-4');
      const st = C.usernameStatus(S, $('su-user').value);
      const el = $('su-user-status');
      el.textContent = st.ok ? ('@' + st.u + ' is available and reserved for you.') : st.msg;
      el.className = 'status-line ' + (st.ok ? 'ok' : ($('su-user').value.trim() ? 'bad' : 'muted'));
      $('su-next-4').disabled = !st.ok;
    };
    $('su-next-4').onclick = () => {
      clearErr('su-err-4');
      const st = C.usernameStatus(S, $('su-user').value);
      if (!st.ok) { showErr('su-err-4', st.msg); return; }
      suDraft.username = st.u;
      if (!suDraft.recoveryPhrase) suDraft.recoveryPhrase = C.generateRecoveryPhrase();
      suDraft.phraseUnveiled = false;
      $('su-phrase-text').textContent = suDraft.recoveryPhrase;
      $('su-phrase-text').classList.add('phrase-blur');
      $('su-copy-phrase').disabled = true;
      $('su-finish').disabled = true;
      showSignupStep(5);
    };
    $('su-back-5').onclick = () => showSignupStep(4);
    const unveilPhrase = () => {
      suDraft.phraseUnveiled = true;
      $('su-phrase-text').classList.remove('phrase-blur');
      $('su-copy-phrase').disabled = false;
      $('su-finish').disabled = false;
    };
    $('su-unveil-btn').onclick = unveilPhrase;
    $('su-phrase-text').onclick = unveilPhrase;
    $('su-copy-phrase').onclick = () => copyText(suDraft.recoveryPhrase, 'Recovery phrase');
    $('su-finish').onclick = () => {
      clearErr('su-err-5');
      if (!suDraft.phraseUnveiled) { showErr('su-err-5', 'Unveil and copy your recovery phrase first.'); return; }
      try {
        C.signup(S, {
          name: suDraft.name,
          phone: suDraft.channel === 'phone' ? suDraft.phone : '',
          email: suDraft.channel === 'google' ? suDraft.email : null,
          password: suDraft.password,
          username: suDraft.username,
          recoveryPhrase: suDraft.recoveryPhrase,
          authProvider: suDraft.channel
        });
        if (window.__ipfn) window.__ipfn.seedFirstRun();
        sessionUnlocked = true;
        save();
        $('signup-screen').classList.add('hidden');
        openModal('setup-overlay');
        setTimeout(() => {
          closeModal('setup-overlay');
          boot();
          toast('Welcome to IncPay, @' + S.user.username);
        }, 1600);
      } catch (e) { showErr('su-err-5', e.message); }
    };
  }

  /* ---------- Helpers ---------- */
  function fmtZeroNaira(koboStr) {
    const k = BigInt(koboStr || 0);
    return k === 0n ? '₦0' : M.ngn(k * M.CUR.NGN.atomsPerMinor);
  }
  function fmtDate(ts) {
    const d = new Date(ts);
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' · ' + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  }

  function renderBalance(b) {
    const hidden = !!S.settings.hideBalance;
    const ngnFirst = S.settings.balPrimary !== 'USDC';
    const topEl = $('bal-top'), botEl = $('bal-bot');
    $('eye-open').classList.toggle('hidden', hidden);
    $('eye-shut').classList.toggle('hidden', !hidden);
    if (hidden) {
      topEl.textContent = '••••••';
      botEl.textContent = '••••';
      topEl.classList.add('bal-naira');
      botEl.classList.remove('bal-naira');
      return;
    }
    if (ngnFirst) {
      topEl.textContent = M.ngn(b);
      botEl.textContent = M.usd(b);
      topEl.classList.add('bal-naira');
      botEl.classList.remove('bal-naira');
    } else {
      topEl.textContent = M.usd(b);
      botEl.textContent = M.ngn(b);
      topEl.classList.remove('bal-naira');
      botEl.classList.add('bal-naira');
    }
  }

  function populateBankSelect(sel) {
    const prev = sel.value;
    sel.innerHTML = '';
    if (!S.banks.length) {
      const o = document.createElement('option');
      o.value = ''; o.textContent = 'No verified banks linked yet';
      sel.appendChild(o);
      return;
    }
    for (const bk of S.banks) {
      const o = document.createElement('option');
      o.value = bk.id;
      o.textContent = bk.bank + ' · ••' + bk.number.slice(-4) + ' (BVN verified)';
      sel.appendChild(o);
    }
    if (prev && S.banks.some(b => b.id === prev)) sel.value = prev;
  }

  /* ---------- Render Compact Activity (2-line empty state) ---------- */
  function renderActivity(target) {
    const hl = target || $('hist-list');
    hl.innerHTML = '';
    if (histMode === 'threads') {
      const ths = C.threads(S);
      if (!ths.length) {
        hl.innerHTML = '<div class="empty-compact"><strong>No threads yet.</strong>Repeat sends and airtime group here.</div>';
        return;
      }
      for (const th of ths) {
        const row = document.createElement('div');
        row.className = 'row-item';
        row.innerHTML =
          '<div class="row-left">' +
            '<div class="row-ic in">' + (th.kind === 'peer' ? th.id[0].toUpperCase() : '☎') + '</div>' +
            '<div style="min-width:0;"><div class="row-title"></div><div class="row-sub"></div></div>' +
          '</div>' +
          '<div style="text-align:right;flex-shrink:0;"><div class="row-amt num"></div><div class="tiny muted">' + th.items.length + ' msg' + (th.items.length === 1 ? '' : 's') + '</div></div>';
        row.querySelector('.row-title').textContent = th.title;
        row.querySelector('.row-sub').textContent = th.sub + ' · ' + fmtDate(th.last.t);
        row.querySelector('.row-amt').textContent = C.amountText(th.last.atoms, th.last.unit);
        row.onclick = () => openThread(th.key);
        hl.appendChild(row);
      }
      return;
    }

    if (!S.history.length) {
      hl.innerHTML = '<div class="empty-compact"><strong>No activity yet.</strong>Transfers and top-ups appear here.</div>';
      return;
    }
    for (const h of S.history.slice(0, 60)) {
      const row = document.createElement('div');
      row.className = 'row-item';
      const isIn = h.dir === 'in';
      const sign = h.dir === 'in' ? '+' : (h.dir === 'out' ? '-' : '');
      row.innerHTML =
        '<div class="row-left">' +
          '<div class="row-ic ' + (isIn ? 'in' : 'out') + '">' + (isIn ? '↓' : (h.dir === 'out' ? '↑' : '•')) + '</div>' +
          '<div style="min-width:0;"><div class="row-title"></div><div class="row-sub"></div></div>' +
        '</div>' +
        '<div class="row-amt num"></div>';
      row.querySelector('.row-title').textContent = h.title;
      row.querySelector('.row-sub').textContent = (h.sub || '') + ' · ' + fmtDate(h.t);
      row.querySelector('.row-amt').textContent = sign + C.amountText(h.atoms, h.unit);
      row.onclick = () => { if (h.thread) openThread(h.thread); else openReceipt(h); };
      hl.appendChild(row);
    }
  }

  function openThread(key) {
    const th = C.threads(S).find(x => x.key === key);
    if (!th) return;
    activeThreadKey = key;
    $('th-title').textContent = th.title;
    $('th-sub').textContent = th.sub;
    $('th-go').textContent = th.kind === 'peer' ? 'Send' : 'Top up';
    $('th-amt').placeholder = th.kind === 'peer' ? 'Enter next amount (USDC)' : 'Airtime amount (₦50–₦50,000)';
    clearErr('th-err');
    const log = $('th-log');
    log.innerHTML = '';
    for (const item of th.items.slice().reverse()) {
      const b = document.createElement('div');
      b.className = 't-bubble ' + (item.dir === 'in' ? 'in' : 'out');
      b.innerHTML = '<div class="t-amt num"></div><div class="t-meta"></div>';
      b.querySelector('.t-amt').textContent = (item.dir === 'in' ? '+' : '-') + C.amountText(item.atoms, item.unit);
      b.querySelector('.t-meta').textContent = (item.memo ? item.memo + ' · ' : '') + fmtDate(item.t);
      b.onclick = () => openReceipt(item);
      log.appendChild(b);
    }
    openModal('m-thread');
    log.scrollTop = log.scrollHeight;
  }

  /* ---------- Render Everything ---------- */
  function renderAll() {
    if (!S.user || !sessionUnlocked) return;
    if (window.__ipfn) window.__ipfn.renderNotifs();
    const b = C.bal(S), t = C.tier(S), left = C.leftToday(S);
    const tierText = C.cashbackOn(S) ? 'Tier ' + t.n + ' · 50% CB' : 'Tier ' + t.n;

    $('top-avatar').textContent = S.user.name[0].toUpperCase();
    $('top-handle').textContent = '@' + S.user.username;
    $('top-name').textContent = S.user.name;
    $('top-tier').textContent = tierText;
    $('top-tier').classList.toggle('cb', C.cashbackOn(S));

    $('rail-avatar').textContent = S.user.name[0].toUpperCase();
    $('rail-handle').textContent = '@' + S.user.username;
    $('rail-name').textContent = S.user.name;
    $('rail-tier').textContent = tierText;
    $('rail-tier').classList.toggle('cb', C.cashbackOn(S));

    $('pr-hero-avatar').textContent = S.user.name[0].toUpperCase();
    $('pr-hero-name').textContent = S.user.name;
    $('pr-hero-handle').textContent = '@' + S.user.username;
    $('pr-hero-tier').textContent = tierText;

    renderBalance(b);
    $('h-tx-count').textContent = S.stats.tx + ' transaction' + (S.stats.tx === 1 ? '' : 's');
    renderActivity();

    // Last sent chips (up to 5 fluid-width chips)
    const lsWrap = $('s-last-sent-wrap'), lsRow = $('s-last-sent');
    const lastSent = Array.isArray(S.lastSent) ? S.lastSent.slice(0, 5) : [];
    if (lsWrap && lsRow) {
      lsRow.innerHTML = '';
      lsWrap.classList.toggle('hidden', !lastSent.length);
      for (const item of lastSent) {
        const btn = document.createElement('button');
        btn.type = 'button'; btn.className = 'last-sent-chip';
        btn.textContent = item.address ? item.username : '@' + item.username;
        btn.onclick = () => { $('s-to').value = item.address ? item.address : '@' + item.username; updateSendPreview(); };
        lsRow.appendChild(btn);
      }
    }

    // Send contacts chips
    const sc = $('s-contacts-row');
    const cKeys = Object.keys(S.contacts);
    sc.innerHTML = '';
    sc.classList.toggle('hidden', !cKeys.length);
    for (const u of cKeys) {
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'chip';
      btn.textContent = '@' + u;
      btn.onclick = () => { $('s-to').value = '@' + u; updateSendPreview(); };
      sc.appendChild(btn);
    }

    // Receive
    $('r-handle').textContent = '@' + S.user.username;
    $('r-myid').textContent = (S.user.address ? S.user.address + '  ·  ' : '') + '@' + S.user.username;
    $('r-myaddr').textContent = S.user.address || '';

    const vaOpen = S.va && !S.va.closed;
    $('va-empty').classList.toggle('hidden', !!vaOpen);
    $('va-active').classList.toggle('hidden', !vaOpen);
    const vb = $('va-badge');
    if (vaOpen) {
      vb.textContent = S.va.active ? 'Active' : 'Pending activation';
      vb.className = 'badge ' + (S.va.active ? 'live' : 'demo');
      $('va-num').textContent = S.va.number;
      $('va-status').textContent = S.va.active ? 'Active (via ' + (S.va.activatedByBank || 'verified bank') + ')' : 'Pending ₦50 deposit from verified bank';
      $('va-reserve').textContent = M.ngn(S.va.reserve);
      $('va-pending-box').classList.toggle('hidden', !!S.va.active);
      $('va-credit-wrap').classList.toggle('hidden', !S.va.active);
      populateBankSelect($('va-act-bank'));
    } else {
      vb.textContent = S.va && S.va.closed ? 'Closed' : 'Not issued';
      vb.className = 'badge';
    }

    // Airtime balance line & quick amount tiles
    if ($('air-bal-line')) $('air-bal-line').textContent = M.ngn(b) + ' · ' + M.usd(b);
    if (window.__ipfn && window.__ipfn.renderAirtimeTiles) window.__ipfn.renderAirtimeTiles();
    if (window.__ipfn && window.__ipfn.renderDataPlans) window.__ipfn.renderDataPlans();

    // Services menu badges
    const activeLocks = S.locks.filter(L => !L.claimed).length;
    $('svc-locks-badge').textContent = activeLocks + ' active';
    const cardCount = (S.card ? 1 : 0) + (S.physicalCard ? 1 : 0);
    $('svc-cards-badge').textContent = cardCount ? cardCount + ' active' : 'Manage';

    // Locks list (USDC only)
    const ll = $('locks-list');
    ll.innerHTML = '';
    if (!S.locks.length) {
      ll.innerHTML = '<div class="empty" style="padding:12px;">No locks yet. Lock USDC for 30 or 90 days to earn estimated USDC rewards.</div>';
    } else {
      const now = Date.now();
      for (const L of S.locks) {
        const mature = now >= L.maturesAt;
        const row = document.createElement('div');
        row.className = 'row-item'; row.style.cursor = 'default';
        row.innerHTML = '<div style="min-width:0;"><div class="row-title num"></div><div class="row-sub"></div></div><div style="display:flex;gap:6px;flex-shrink:0;"></div>';
        row.querySelector('.row-title').textContent = M.usd(L.atoms) + ' · ' + L.days + 'd (' + L.apr + '% APR)';
        row.querySelector('.row-sub').textContent = 'Est. reward ' + M.usd(L.reward) + (L.claimed ? ' · Claimed' : mature ? ' · Ready to claim' : ' · Matures ' + new Date(L.maturesAt).toLocaleDateString());
        const actions = row.lastElementChild;
        if (!L.claimed) {
          if (!mature) {
            const ff = document.createElement('button');
            ff.className = 'btn btn-ghost btn-sm'; ff.textContent = 'Mature (demo)';
            ff.onclick = () => { C.matureNow(S, L.id); save(); renderAll(); toast('Lock matured for demo testing.'); };
            actions.appendChild(ff);
          }
          const cl = document.createElement('button');
          cl.className = 'btn btn-primary btn-sm'; cl.textContent = 'Claim'; cl.disabled = !mature;
          cl.onclick = () => {
            try { C.claimLock(S, L.id); save(); renderAll(); toast('Lock principal + USDC reward claimed.'); }
            catch (e) { showErr('lock-err', e.message); }
          };
          actions.appendChild(cl);
        } else {
          actions.innerHTML = '<span class="badge live">Claimed</span>';
        }
        ll.appendChild(row);
      }
    }

    // Cards & Card Maintenance (Section 8: dynamic cardholder name only after creation, no balance on card face/bar, transfer-code-gated reveal)
    $('ck-virtual').classList.toggle('hidden', cardKind !== 'virtual');
    $('ck-physical').classList.toggle('hidden', cardKind !== 'physical');
    document.querySelectorAll('#card-kind-seg button').forEach(btn => btn.classList.toggle('on', btn.dataset.ck === cardKind));
    $('card-empty').classList.toggle('hidden', !!S.card);
    $('card-live').classList.toggle('hidden', !S.card);
    if (S.card) {
      $('vcard-el').classList.toggle('blocked', S.card.blocked || S.card.frozen);
      $('vcard-state').textContent = S.card.blocked ? 'Blocked' : (S.card.frozen ? 'Frozen' : 'Active');
      $('vcard-pan').textContent = cardRevealed ? S.card.pan.replace(/(\d{4})/g, '$1 ').trim() : ('•••• •••• •••• ' + S.card.pan.slice(-4));
      $('vcard-holder').textContent = S.user.name.toUpperCase();
      $('vcard-exp').textContent = cardRevealed ? S.card.exp : '••/••';
      $('vcard-cvv').textContent = cardRevealed ? S.card.cvv : '•••';
      $('card-reveal-btn').classList.toggle('hidden', cardRevealed);
      $('card-hide-btn').classList.toggle('hidden', !cardRevealed);
      $('card-limit-lbl').textContent = S.card.limit ? M.ngn(S.card.limit) + ' per charge' : 'No limit';
      $('card-freeze-btn').textContent = S.card.frozen ? 'Unfreeze' : 'Freeze';
      $('card-block-btn').textContent = S.card.blocked ? 'Unblock' : 'Block';
    }
    const pStatus = S.physicalCard ? (S.physicalCard.status || 'active') : null;
    $('pcard-empty').classList.toggle('hidden', !!S.physicalCard);
    $('pcard-requested').classList.toggle('hidden', pStatus !== 'requested');
    $('pcard-delivered').classList.toggle('hidden', pStatus !== 'delivered');
    $('pcard-live').classList.toggle('hidden', pStatus !== 'active');
    if (S.physicalCard && pStatus === 'delivered') {
      $('pcard-deliv-code').textContent = S.physicalCard.serial;
    }
    if (S.physicalCard && pStatus === 'active') {
      $('pcard-el').classList.toggle('blocked', S.physicalCard.blocked || S.physicalCard.frozen);
      $('pcard-state').textContent = S.physicalCard.blocked ? 'Blocked' : (S.physicalCard.frozen ? 'Frozen' : 'Active');
      $('pcard-serial').textContent = pcardRevealed ? S.physicalCard.serial : ('ICP ••••' + S.physicalCard.serial.slice(-3));
      $('pcard-holder').textContent = S.user.name.toUpperCase();
      $('pcard-reveal-btn').classList.toggle('hidden', pcardRevealed);
      $('pcard-hide-btn').classList.toggle('hidden', !pcardRevealed);
      const pm = S.physicalCard.methods || { insert: true, swipe: true, tap: true };
      if ($('pm-insert')) $('pm-insert').checked = !!pm.insert;
      if ($('pm-swipe')) $('pm-swipe').checked = !!pm.swipe;
      if ($('pm-tap')) $('pm-tap').checked = !!pm.tap;
      $('pcard-limit-lbl').textContent = S.physicalCard.limit ? M.ngn(S.physicalCard.limit) + ' per insert' : 'Allow any';
      $('pcard-freeze-btn').textContent = S.physicalCard.frozen ? 'Unfreeze' : 'Freeze';
      $('pcard-block-btn').textContent = S.physicalCard.blocked ? 'Unblock' : 'Block';
    }

    // Read-Only Corridor under Profile (ONLY the two remaining pool balances)
    $('eng-ngn').textContent = M.ngn(S.engine.ngn);
    $('eng-usdc').textContent = M.usd(S.engine.usdc);

    // Profile Account
    $('pr-user').textContent = '@' + S.user.username;
    $('pr-name').textContent = S.user.name;
    $('pr-phone').textContent = S.user.phone ? C.maskPhone(S.user.phone) : 'Not added';
    $('pr-email-lbl').textContent = S.user.email || 'Not added';
    if ($('pr-wallet-addr')) $('pr-wallet-addr').textContent = S.user.address || C.addrFor(S.user.username);
    const hasEmail = !!S.user.email;
    if ($('pr-email-update-wrap')) $('pr-email-update-wrap').classList.toggle('hidden', !hasEmail);
    if ($('pr-email-form') && !window.__prEmailEditing) {
      $('pr-email-form').classList.toggle('hidden', hasEmail);
      if ($('pr-email-form-lbl')) $('pr-email-form-lbl').textContent = hasEmail ? 'Update email' : 'Add email';
    }
    $('pr-bvn-badge').textContent = S.user.bvn ? 'BVN verified' : 'BVN missing';
    $('pr-bvn-badge').className = 'badge ' + (S.user.bvn ? 'live' : 'demo');
    $('pr-bvn-box').classList.toggle('hidden', !!S.user.bvn);

    // Tier & Cashback (withdrawal-based progression; sends are unlimited)
    const wds = S.stats.withdrawals || 0;
    $('pr-tier-badge').textContent = 'Tier ' + t.n;
    $('pr-limit').textContent = M.ngn(M.naira(t.limitNaira));
    if ($('pr-left')) $('pr-left').textContent = M.ngn(left);
    if ($('pr-withdrawn-total')) $('pr-withdrawn-total').textContent = M.ngn(S.stats.withdrawnAtoms || '0');
    if ($('pr-sent-total')) $('pr-sent-total').textContent = M.usd(S.stats.sentAtoms || '0');
    if ($('pr-withdrawals')) $('pr-withdrawals').textContent = String(wds);
    const tierGoal = t.n === 1 ? 30 : 100;
    $('pr-tier-bar').style.width = (t.n === 3 ? 100 : Math.min(100, Math.round((wds / tierGoal) * 100))) + '%';
    $('pr-tier-note').textContent = t.n === 1 ? (30 - wds) + ' more withdrawals to unlock Tier 2 (₦250,000 daily withdrawal limit).'
      : t.n === 2 ? (100 - wds) + ' more withdrawals to unlock Tier 3 (₦500,000 daily withdrawal limit).' : 'Tier 3 unlocked (₦500,000 daily withdrawal limit).';
    if ($('pr-tier-verify-box')) {
      $('pr-tier-verify-box').classList.toggle('hidden', t.n < 2);
      if (t.n >= 2 && $('pr-tier-verify-title')) $('pr-tier-verify-title').textContent = 'Tier ' + t.n + ' unlocked';
    }
    $('pr-cb-status').textContent = C.cashbackOn(S) ? 'Active (50% returned)' : S.stats.tx + ' / ' + C.CASHBACK_AFTER + ' tx';
    $('pr-cb-earned').textContent = M.ngn(S.cashback);

    // Multi-bank list
    const bsel = $('pr-bank-sel');
    if (!bsel.options.length) {
      for (const bk of C.BANKS) { const o = document.createElement('option'); o.value = bk; o.textContent = bk; bsel.appendChild(o); }
    }
    if (!$('pr-bank-holder').value) $('pr-bank-holder').value = S.user.name;
    $('pr-banks-count').textContent = S.banks.length + ' linked';
    const bList = $('pr-banks-list');
    bList.innerHTML = '';
    if (!S.banks.length) {
      bList.innerHTML = '<div class="empty" style="padding:10px;">No banks linked yet.</div>';
    } else {
      for (const bk of S.banks) {
        const row = document.createElement('div');
        row.className = 'row-item'; row.style.cursor = 'default';
        row.innerHTML = '<div><div class="row-title"></div><div class="row-sub"></div></div><button class="btn btn-ghost btn-sm">Remove</button>';
        row.querySelector('.row-title').textContent = bk.bank + ' · ••' + bk.number.slice(-4);
        row.querySelector('.row-sub').textContent = bk.name + ' · BVN name-matched';
        row.querySelector('button').onclick = () => { C.removeBank(S, bk.id); save(); renderAll(); toast('Bank removed.'); };
        bList.appendChild(row);
      }
    }

    // Stored routines (Section 9: Pause, Edit, Delete ONLY — no Run button; empty state stays at top)
    const rts = Object.keys(S.routines);
    $('pr-rt-count').textContent = String(rts.length);
    const rtEl = $('pr-routines');
    rtEl.innerHTML = '';
    if (!rts.length) {
      rtEl.innerHTML = '<div class="empty" style="padding:10px;">None yet. Open AI and say: automate send 50 to @sinzu every Tuesday.</div>';
    } else {
      for (const k of rts) {
        const rt = S.routines[k];
        const row = document.createElement('div');
        row.className = 'row-item'; row.style.cursor = 'default';
        row.innerHTML = '<div style="min-width:0;flex:1;"><div class="row-title"></div><div class="row-sub"></div><div class="tiny muted rt-cmd-line" style="margin-top:2px;"></div></div><div style="display:flex;gap:6px;flex-shrink:0;"></div>';
        row.querySelector('.row-title').textContent = k + (rt.paused ? ' (Paused)' : '');
        row.querySelector('.row-sub').textContent = rt.schedule || 'Scheduled';
        row.querySelector('.rt-cmd-line').textContent = rt.cmd;
        const bPause = document.createElement('button');
        bPause.className = 'btn btn-ghost btn-sm';
        bPause.textContent = rt.paused ? 'Resume' : 'Pause';
        bPause.onclick = () => {
          C.pauseRoutine(S, k, !rt.paused);
          save(); renderAll();
          toast(rt.paused ? ('Paused "' + k + '".') : ('Resumed "' + k + '".'));
        };
        const bEdit = document.createElement('button');
        bEdit.className = 'btn btn-ghost btn-sm';
        bEdit.textContent = 'Edit';
        bEdit.onclick = () => {
          editingRoutineName = k;
          $('ert-cmd').value = rt.cmd || '';
          $('ert-sched').value = rt.schedule || '';
          clearErr('ert-err');
          openModal('m-edit-routine');
          $('ert-cmd').focus();
        };
        const bDel = document.createElement('button');
        bDel.className = 'btn btn-danger btn-sm';
        bDel.textContent = 'Delete';
        bDel.onclick = () => {
          C.deleteRoutine(S, k);
          save(); renderAll();
          toast('Deleted "' + k + '".');
        };
        row.lastElementChild.append(bPause, bEdit, bDel);
        rtEl.appendChild(row);
      }
    }

    // Contacts
    $('pr-ct-count').textContent = String(cKeys.length);
    const ctEl = $('pr-contacts');
    ctEl.innerHTML = '';
    if (!cKeys.length) {
      ctEl.innerHTML = '<div class="empty" style="padding:10px;">No contacts yet. Send to @username or a 0x wallet address; contacts build as you send.</div>';
    } else {
      for (const u of cKeys) {
        const c = S.contacts[u];
        const row = document.createElement('div');
        row.className = 'row-item';
        row.innerHTML = '<div><div class="row-title"></div><div class="row-sub"></div></div><span class="badge">Send</span>';
        row.querySelector('.row-title').textContent = '@' + u + ' · ' + c.name;
        row.querySelector('.row-sub').textContent = c.phone || 'Resolved contact';
        row.onclick = () => { $('s-to').value = '@' + u; goTab('send', { after: updateSendPreview }); };
        ctEl.appendChild(row);
      }
    }
    const addBox = document.createElement('div');
    addBox.innerHTML = '<button class="btn btn-ghost btn-sm" id="pr-add-btn">+ Add contact</button><div id="pr-add-form" class="hidden" style="margin-top:8px;"><input id="pr-add-u" placeholder="@username" class="mono" /><input id="pr-add-n" placeholder="Name (optional)" style="margin-top:6px;" /><button class="btn btn-primary btn-sm" id="pr-add-go" style="margin-top:6px;">Save contact</button></div>';
    ctEl.appendChild(addBox);
    $('pr-add-btn').onclick = () => $('pr-add-form').classList.toggle('hidden');
    $('pr-add-go').onclick = () => {
      try {
        const c = C.addContact(S, { username: $('pr-add-u').value, name: $('pr-add-n').value });
        if (!c) throw new Error('Enter a valid @username (3-20 letters, numbers or underscores).');
        $('pr-add-u').value = ''; $('pr-add-n').value = ''; $('pr-add-form').classList.add('hidden');
        save(); renderAll(); toast('Added @' + c.username + ' to contacts.');
      } catch (e) { toast(e.message); }
    };
  }

  /* ---------- Send Flow ---------- */
  function updateSendPreview() {
    const rawTo = $('s-to').value.trim();
    const tag = $('s-resolved-tag');
    if (!rawTo) tag.textContent = '';
    else {
      try { const r = C.resolve(S, rawTo); tag.textContent = r.phone ? r.name + ' (' + r.phone + ')' : r.name; }
      catch (_) { tag.textContent = ''; }
    }
    const conv = $('s-conv');
    if (sendAllAtoms != null) { conv.textContent = 'Sending exact full balance: ' + M.usd(sendAllAtoms); return; }
    conv.textContent = '';
  }

  function startQuoteCountdown(expiresAt, timerElId, goBtnId, requoteBtnId, errId) {
    let tid = null;
    if ($(goBtnId)) $(goBtnId).disabled = false;
    if ($(requoteBtnId)) $(requoteBtnId).classList.add('hidden');
    clearErr(errId);
    const tick = () => {
      const rem = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
      const el = $(timerElId);
      if (el) { el.textContent = rem + 's'; el.classList.toggle('low', rem <= 15); }
      if (rem <= 0) {
        clearInterval(tid);
        if ($(goBtnId)) $(goBtnId).disabled = true;
        if ($(requoteBtnId)) $(requoteBtnId).classList.remove('hidden');
        showErr(errId, '60-second quote expired. Tap Re-quote to refresh before confirming.');
      }
    };
    tick();
    tid = setInterval(tick, 250);
    return tid;
  }

  function openSendConfirm(p) {
    const q = C.quoteSend(S, { to: p.to, atoms: p.atoms, unit: p.unit || 'USDC', memo: p.memo || '' }, Date.now());
    pendingSend = Object.assign({}, p, { expiresAt: q.expiresAt });
    $('cs-name').textContent = p.to.name;
    $('cs-user').textContent = p.to.address ? ('wallet ' + p.to.address) : '@' + p.to.username;
    $('cs-amt').textContent = C.amountText(p.atoms, p.unit);
    $('cs-fee').textContent = M.usd(C.GAS);
    $('cs-total').textContent = C.amountText(p.atoms + C.GAS, p.unit);
    $('cs-memo-row').classList.toggle('hidden', !p.memo);
    $('cs-memo').textContent = p.memo || '';
    $('cs-pin').value = '';
    clearInterval(csTimerId);
    csTimerId = startQuoteCountdown(q.expiresAt, 'cs-timer', 'cs-go', 'cs-requote', 'cs-err');
    if ($('cs-requote')) $('cs-requote').onclick = () => { if (pendingSend) openSendConfirm(pendingSend); };
    openModal('m-confirm-send');
    $('cs-pin').focus();
  }

  function openRoutineConfirm(rt) {
    pendingRoutine = rt;
    $('crt-name').textContent = rt.name;
    $('crt-cmd').textContent = rt.cmd;
    $('crt-sched').textContent = rt.schedule || 'Scheduled';
    $('crt-pin').value = '';
    clearErr('crt-err');
    openModal('m-confirm-routine');
    $('crt-pin').focus();
  }

  function showOutgoing(entry) {
    if (entry.type === 'code') {
      $('s-out-code-card').classList.remove('hidden');
      $('sc-out-title').textContent = 'Redeem code ready';
      $('sc-out-desc').textContent = 'Share this code anywhere. The first person to claim it in Receive gets ' + M.usd(entry.atoms) + '.';
      $('sc-out-text').textContent = entry.token;
      $('sc-out-copy').onclick = () => copyText(entry.token, 'Redeem code');
      if ($('sc-out-cancel')) {
        $('sc-out-cancel').onclick = () => {
          clearErr('sc-err');
          try {
            C.cancelCode(S, entry.token);
            $('s-out-code-card').classList.add('hidden');
            save(); renderAll();
            toast('Redeem code cancelled and funds returned to your balance.');
          } catch (e) { showErr('sc-err', e.message); }
        };
      }
      return;
    }
    const amtAtoms = BigInt(entry.atoms);
    const totalAtoms = amtAtoms + C.GAS;
    const isAddr = String(entry.to || '').startsWith('0x');
    $('s-out-user-card').classList.remove('hidden');
    $('s-out-title').textContent = isAddr ? ('Claim code for ' + entry.to) : ('Claim code for @' + entry.to);
    const summaryRows = [
      ['Amount', M.usd(amtAtoms)],
      ['Equivalent', M.ngn(amtAtoms)],
      ['On-chain fee', M.usd(C.GAS)],
      ['Total debited', M.usd(totalAtoms)]
    ];
    if (entry.memo) summaryRows.push(['Note', entry.memo]);
    $('s-out-summary').innerHTML = summaryRows.map(() => '<div class="kv"><span></span><strong class="num"></strong></div>').join('');
    Array.from($('s-out-summary').children).forEach((el, i) => {
      el.firstElementChild.textContent = summaryRows[i][0];
      el.lastElementChild.textContent = summaryRows[i][1];
    });
    $('s-out-desc').textContent = 'Share this IPC code with ' + (isAddr ? entry.to : '@' + entry.to) + '. Funds credit when they claim it in Receive.';
    $('s-out-text').textContent = entry.token;
    $('s-out-copy').onclick = () => copyText(entry.token, 'IPC code');
  }

  /* ---------- Withdraw Flow (Inline bank dropdown + persistent quote on back nav) ---------- */
  function renderWdBankDD() {
    const btn = $('wd-bank-btn'), menu = $('wd-bank-menu');
    if (!btn || !menu) return;
    if (!S.banks.length) {
      wdBankId = null;
      btn.textContent = 'No verified banks linked yet';
      menu.innerHTML = '';
      return;
    }
    if (!wdBankId || !S.banks.some(b => b.id === wdBankId)) wdBankId = S.banks[0].id;
    const cur = S.banks.find(b => b.id === wdBankId) || S.banks[0];
    btn.textContent = cur.bank + ' · ••' + cur.number.slice(-4) + ' (BVN verified)';
    menu.innerHTML = S.banks.map(bk =>
      '<button type="button" class="dd-item" data-bid="' + bk.id + '">' + bk.bank + ' · ••' + bk.number.slice(-4) + ' (BVN verified)</button>'
    ).join('');
    btn.onclick = e => { e.stopPropagation(); menu.classList.toggle('hidden'); };
    menu.querySelectorAll('.dd-item').forEach(el => {
      el.onclick = () => {
        wdBankId = el.dataset.bid;
        menu.classList.add('hidden');
        renderWdBankDD();
        if ($('wd-amt').value.trim()) refreshWithdrawQuote();
      };
    });
  }

  function openWithdrawSheet(preQuote, keepLive) {
    clearErr('wd-err');
    const stillLive = keepLive && wdQuote && wdQuote.expiresAt > Date.now() && $('wd-amt').value.trim();
    if (!stillLive) {
      $('wd-quote-box').classList.add('hidden');
      $('wd-timer').classList.add('hidden');
      clearInterval(wdTimerId);
      wdQuote = null;
    }
    const gates = $('wd-gates');
    gates.innerHTML = '';
    if (!S.user.bvn) {
      gates.innerHTML = '<div class="warn-box">Your BVN is required before your first withdrawal. <button class="btn btn-primary btn-sm" id="wd-go-bvn" style="margin-top:8px;">Add BVN in Profile</button></div>';
      $('wd-form').classList.add('hidden');
      $('wd-go-bvn').onclick = () => { closeModal('m-withdraw'); goTab('profile', { sub: 'account' }); };
    } else if (!S.banks.length) {
      gates.innerHTML = '<div class="warn-box">Link at least one BVN-verified bank account first. <button class="btn btn-primary btn-sm" id="wd-go-bank" style="margin-top:8px;">Link bank in Profile</button></div>';
      $('wd-form').classList.add('hidden');
      $('wd-go-bank').onclick = () => { closeModal('m-withdraw'); goTab('profile', { sub: 'banks' }); };
    } else {
      $('wd-form').classList.remove('hidden');
      renderWdBankDD();
      if (preQuote) {
        $('wd-amt').value = M.minorToString(BigInt(preQuote.amountMicro || preQuote.kobo || 0), 6, true);
        showWithdrawQuote(preQuote);
      }
    }
    openModal('m-withdraw');
  }

  function setWdUnit(u) {
    wdUnit = u === 'USDC' ? 'USDC' : 'NGN';
    document.querySelectorAll('#wd-unit button').forEach(b => b.classList.toggle('on', b.dataset.unit === wdUnit));
    const lbl = $('wd-amt-lbl');
    if (lbl) lbl.textContent = wdUnit === 'USDC' ? 'USDC to withdraw' : 'Bank receive target (NGN)';
    $('wd-amt').placeholder = wdUnit === 'USDC' ? '500' : '10,000';
  }

  function refreshWithdrawQuote() {
    clearErr('wd-err');
    const raw = $('wd-amt').value.trim();
    if (!raw) { $('wd-quote-box').classList.add('hidden'); $('wd-timer').classList.add('hidden'); clearInterval(wdTimerId); wdQuote = null; return; }
    const p = M.parse(raw, 'USDC');
    if (!p.ok) { $('wd-quote-box').classList.add('hidden'); $('wd-timer').classList.add('hidden'); showErr('wd-err', p.error); return; }
    try {
      const bankId = wdBankId || (S.banks[0] && S.banks[0].id);
      showWithdrawQuote(C.quoteWithdraw(S, p.minor, Date.now(), bankId, 'USDC'));
    } catch (e) {
      $('wd-quote-box').classList.add('hidden'); $('wd-timer').classList.add('hidden');
      clearInterval(wdTimerId); showErr('wd-err', e.message);
    }
  }

  function fmtKobo(k) { return '\u20a6' + M.minorToString(BigInt(k), 2, false); }
  function fmtMicro(u) { return M.minorToString(BigInt(u), 6, true) + ' USDC'; }
  function fmtDual(kobo, micro) {
    return S && S.settings && S.settings.balPrimary === 'USDC'
      ? (fmtMicro(micro) + ' / ' + fmtKobo(kobo))
      : (fmtKobo(kobo) + ' / ' + fmtMicro(micro));
  }
  function fmtWdRate(q) {
    const rk = BigInt(q.effectiveRateKobo || '157210');
    return '\u20a6' + M.minorToString(rk, 2, false) + ' / USDC';
  }

  function showWithdrawQuote(q) {
    wdQuote = q;
    if (q.bank && q.bank.id) wdBankId = q.bank.id;
    renderWdBankDD();
    const kA = x => BigInt(x) * M.CUR.NGN.atomsPerMinor;
    $('wd-q-rate').textContent = fmtWdRate(q);
    $('wd-q-sub').textContent = fmtDual(q.amountKobo, q.amountMicro);
    $('wd-q-gas').textContent = fmtDual(q.gasKobo, q.gasMicro);
    $('wd-q-fee').textContent = fmtDual(q.fee, q.feeMicro);
    $('wd-q-vat').textContent = fmtDual(q.vat, q.vatMicro);
    const hasStamp = BigInt(q.stamp || '0') > 0n;
    $('wd-q-stamp-row').classList.toggle('hidden', !hasStamp);
    if (hasStamp) $('wd-q-stamp').textContent = fmtDual(q.stamp, q.stampMicro);
    const hasCb = BigInt(q.cashback || '0') > 0n;
    $('wd-q-cb-row').classList.toggle('hidden', !hasCb);
    $('wd-q-cb').textContent = hasCb ? '+' + fmtDual(q.cashbackKobo, q.cashbackMicro) : '';
    $('wd-q-total').textContent = fmtDual(q.totalKobo, q.totalMicro);
    $('wd-q-amt').textContent = M.ngn(kA(q.receiveKobo || q.kobo));
    $('wd-confirm').disabled = false;
    $('wd-quote-box').classList.remove('hidden');
    $('wd-timer').classList.remove('hidden');
    clearInterval(wdTimerId);
    const tick = () => {
      const rem = Math.max(0, Math.ceil((q.expiresAt - Date.now()) / 1000));
      const el = $('wd-timer');
      el.textContent = rem + 's';
      el.classList.toggle('low', rem <= 15);
      if (rem <= 0) {
        clearInterval(wdTimerId);
        $('wd-confirm').disabled = true;
        showErr('wd-err', '60-second quote expired. Tap Re-quote to refresh at the live rate.');
      }
    };
    tick();
    wdTimerId = setInterval(tick, 250);
  }

  /* ---------- Withdraw Review (Confirm opens this page; nothing sends here) ---------- */
  function openWdReview(q) {
    wdReviewQuote = q;
    const kA = x => BigInt(x) * M.CUR.NGN.atomsPerMinor;
    const balAtoms = C.bal(S);
    const balKobo = (balAtoms + M.CUR.NGN.atomsPerMinor / 2n) / M.CUR.NGN.atomsPerMinor;
    const balMicro = (balAtoms + M.CUR.USDC.atomsPerMinor / 2n) / M.CUR.USDC.atomsPerMinor;
    const rows = [
      ['Withdrawal rate', fmtWdRate(q)],
      ['Amount', fmtDual(q.amountKobo, q.amountMicro)],
      ['On-chain fee', fmtDual(q.gasKobo, q.gasMicro)],
      ['Bank transfer fee', fmtDual(q.fee, q.feeMicro)],
      ['VAT (7.5% of fee)', fmtDual(q.vat, q.vatMicro)]
    ];
    if (BigInt(q.stamp || '0') > 0n) rows.push(['Stamp duty', fmtDual(q.stamp, q.stampMicro)]);
    if (BigInt(q.cashback || '0') > 0n) rows.push(['50% fee cashback', '+' + fmtDual(q.cashbackKobo, q.cashbackMicro)]);
    rows.push(['Your balance', fmtDual(balKobo, balMicro)]);
    $('wrv-rows').innerHTML = rows.map(() => '<div class="kv"><span></span><strong class="num"></strong></div>').join('');
    Array.from($('wrv-rows').children).forEach((el, i) => {
      el.firstElementChild.textContent = rows[i][0];
      el.lastElementChild.textContent = rows[i][1];
    });
    $('wrv-total').textContent = fmtDual(q.totalKobo, q.totalMicro);
    $('wrv-receive').textContent = M.ngn(kA(q.receiveKobo || q.kobo)) + ' to ' + q.bank.bank + ' \u2022\u2022' + q.bank.number.slice(-4);
    $('wrv-pin').value = '';
    clearErr('wrv-err');
    $('wrv-send').disabled = false;
    openModal('m-wd-review');
    clearInterval(wrvTimerId);
    const tick = () => {
      const rem = Math.max(0, Math.ceil((q.expiresAt - Date.now()) / 1000));
      $('wrv-timer').textContent = rem + 's';
      $('wrv-timer').classList.toggle('low', rem <= 15);
      if (rem <= 0) {
        clearInterval(wrvTimerId);
        $('wrv-send').disabled = true;
        closeModal('m-wd-review');
        showErr('wd-err', '60-second quote expired. Tap Re-quote to request a new quote.');
      }
    };
    tick();
    wrvTimerId = setInterval(tick, 250);
  }

  /* Centered full-overlay processing state: top label, snake progress ring, 3-2-1 countdown */
  let procTimer1 = null, procTimer2 = null, procInterval = null;
  function runProcessing(label, verb, done) {
    const m = $('m-processing');
    if (!m) { done(); return; }
    clearTimeout(procTimer1); clearTimeout(procTimer2); clearInterval(procInterval);
    const topWord = /withdraw/i.test(label) ? 'Withdrawing' : (/claim/i.test(label) ? 'Claiming' : (/send/i.test(label) ? 'Sending' : 'Processing'));
    if ($('proc-top')) $('proc-top').textContent = topWord;
    if ($('proc-label')) $('proc-label').textContent = label;
    if ($('proc-done')) { $('proc-done').textContent = verb; $('proc-done').classList.add('hidden'); }
    if ($('proc-snake')) $('proc-snake').classList.remove('done');
    if ($('proc-count')) { $('proc-count').textContent = '3'; $('proc-count').classList.remove('hidden'); }
    if ($('proc-done-row')) $('proc-done-row').classList.add('hidden');
    openModal('m-processing');
    let sec = 3;
    procInterval = setInterval(() => {
      sec--;
      if (sec >= 1 && $('proc-count')) $('proc-count').textContent = String(sec);
    }, 650);
    procTimer1 = setTimeout(() => {
      clearInterval(procInterval);
      if ($('proc-count')) $('proc-count').classList.add('hidden');
      if ($('proc-snake')) $('proc-snake').classList.add('done');
      if ($('proc-done-row')) $('proc-done-row').classList.remove('hidden');
      if ($('proc-done')) $('proc-done').classList.remove('hidden');
      procTimer2 = setTimeout(() => { closeModal('m-processing'); done(); }, 700);
    }, 1950);
  }

  /* ---------- Receipt Detail ---------- */
  function openReceipt(h) {
    $('rc-title').textContent = h.title;
    const isTieredWd = !!(h.quote && h.quote.amountKobo != null);
    const rows = isTieredWd
      ? [
          ['Details', h.sub || '—'],
          ['Time', new Date(h.t).toLocaleString()]
        ]
      : [
          ['Amount', C.amountText(h.atoms, h.unit)],
          ['Equivalent', h.unit === 'USDC' ? M.ngn(h.atoms) : M.usd(h.atoms)],
          ['Details', h.sub || '—'],
          ['Time', new Date(h.t).toLocaleString()]
        ];
    if (h.memo) rows.push(['Note', h.memo]);
    if (h.dir === 'out' && !h.quote) {
      const hAtoms = BigInt(h.atoms || '0');
      rows.push(['On-chain fee', M.usd(C.GAS)]);
      rows.push(['Total debited', h.unit === 'USDC' ? M.usd(hAtoms + C.GAS) : M.ngn(hAtoms) + ' + ' + M.usd(C.GAS)]);
    }
    if (h.quote) {
      if (h.quote.amountKobo != null) {
        rows.push(['Withdrawal rate', fmtWdRate(h.quote)]);
        rows.push(['Amount', fmtDual(h.quote.amountKobo, h.quote.amountMicro)]);
        rows.push(['On-chain fee', fmtDual(h.quote.gasKobo, h.quote.gasMicro)]);
        rows.push(['Bank transfer fee', fmtDual(h.quote.fee, h.quote.feeMicro)]);
        rows.push(['VAT (7.5% of fee)', fmtDual(h.quote.vat, h.quote.vatMicro)]);
        if (BigInt(h.quote.stamp || '0') > 0n) rows.push(['Stamp duty', fmtDual(h.quote.stamp, h.quote.stampMicro)]);
        if (BigInt(h.quote.cashback || '0') > 0n) rows.push(['50% fee cashback', '+' + fmtDual(h.quote.cashbackKobo, h.quote.cashbackMicro)]);
        rows.push(['Total debited', fmtDual(h.quote.totalKobo, h.quote.totalMicro)]);
        rows.push(['Bank receives', fmtKobo(h.quote.receiveKobo || h.quote.kobo)]);
      } else {
        rows.push(['Bank transfer fee', fmtZeroNaira(h.quote.fee)]);
        rows.push(['VAT (7.5%)', fmtZeroNaira(h.quote.vat)]);
        rows.push(['Stamp duty', fmtZeroNaira(h.quote.stamp)]);
      }
    }
    $('rc-body').innerHTML = rows.map(() => '<div class="kv"><span></span><strong class="num"></strong></div>').join('');
    Array.from($('rc-body').children).forEach((el, i) => {
      el.firstElementChild.textContent = rows[i][0];
      el.lastElementChild.textContent = rows[i][1];
    });
    const st = $('rc-settlement');
    st.classList.toggle('hidden', !h.settlement);
    if (h.settlement) st.textContent = h.settlement;
    const hasMsg = !!(h.token || h.message);
    $('rc-token-wrap').classList.toggle('hidden', !hasMsg);
    if (hasMsg) { rcCopyText = h.token || h.message; $('rc-token').textContent = rcCopyText; }
    openModal('m-receipt');
  }

  /* ---------- AI Chat & Horizontal Draggable Mark ---------- */
  function renderAiLog() {
    const log = $('ai-log');
    log.innerHTML = '';
    const msgs = S.settings.saveAiChat ? (S.aiHistory || []) : [];
    if (!msgs.length) {
      appendAiDom('Hi ' + S.user.name + ', you are signed in as @' + S.user.username + '. I can help you run in-app actions including direct USDC sends, bank withdrawals, airtime, data bundles, utility bills, savings locks, virtual cards, redeem codes, and scheduled routines. Funding always comes from your own bank, so ask "how do I fund" whenever you want your virtual account details.', 'a', false);
      return;
    }
    for (const m of msgs) appendAiDom(m.text, m.who, m.isErr);
  }
  function appendAiDom(text, who, isErr) {
    const log = $('ai-log');
    const div = document.createElement('div');
    div.className = 'msg ' + who + (isErr ? ' err-msg' : '');
    div.textContent = text;
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
  }
  function addAiMsg(text, who, isErr) {
    appendAiDom(text, who, isErr);
    if (S.settings.saveAiChat) {
      S.aiHistory.push({ text, who, isErr: !!isErr, t: Date.now() });
      if (S.aiHistory.length > 100) S.aiHistory = S.aiHistory.slice(-100);
    }
  }
  function openAiSheet() {
    openModal('m-ai');
    if (!$('ai-log').children.length) renderAiLog();
    const gEl = $('ai-greet-hi');
    if (gEl) {
      const h = new Date().getHours();
      const greet = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
      const first = S.user && S.user.name ? String(S.user.name).trim().split(/\s+/)[0] : '';
      gEl.textContent = greet + (first ? ', ' + first : '');
    }
    $('ai-in').focus();
  }
  let aiReplyTimer = null;
  function clearAiTyping() {
    if (aiReplyTimer) { clearTimeout(aiReplyTimer); aiReplyTimer = null; }
    const old = $('ai-typing-indicator');
    if (old && old.parentNode) old.parentNode.removeChild(old);
  }
  function showAiTyping() {
    clearAiTyping();
    const log = $('ai-log');
    const div = document.createElement('div');
    div.id = 'ai-typing-indicator';
    div.className = 'msg a ai-typing';
    div.setAttribute('aria-label', 'IncPay AI is typing');
    div.innerHTML = '<span></span><span></span><span></span>';
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
  }
  function runAiCommand(cmd) {
    const clean = String(cmd || '').trim();
    if (!clean) return;
    clearAiTyping();
    addAiMsg(clean, 'u');
    showAiTyping();
    aiReplyTimer = setTimeout(() => {
      clearAiTyping();
      const res = AI.run(S, clean, Date.now(), { requirePin: true });
      addAiMsg(res.reply, 'a', !!res.error);
      save();
      renderAll();
      if (res.pendingSend) { closeModal('m-ai'); openSendConfirm(res.pendingSend); }
      else if (res.pendingWithdraw) { closeModal('m-ai'); openWithdrawSheet(res.pendingWithdraw); }
      else if (res.pendingRoutine) { closeModal('m-ai'); openRoutineConfirm(res.pendingRoutine); }
      else if (res.pendingSvc && window.__ipfn && window.__ipfn.openSvcConfirm) { closeModal('m-ai'); window.__ipfn.openSvcConfirm(res.pendingSvc); }
      else if (res.action === 'code' && res.data) showOutgoing(res.data);
    }, 550);
  }

  function bindDraggableAi() {
    const fab = $('ai-fab');
    let dragging = false, moved = false, startX = 0, origLeft = 0;
    fab.addEventListener('pointerdown', e => {
      dragging = true; moved = false; startX = e.clientX;
      origLeft = fab.getBoundingClientRect().left;
      fab.setPointerCapture(e.pointerId);
    });
    fab.addEventListener('pointermove', e => {
      if (!dragging) return;
      const dx = e.clientX - startX;
      if (Math.abs(dx) > 6) { moved = true; fab.classList.add('dragging'); }
      if (!moved) return;
      const minX = window.innerWidth >= 860 ? 270 : 12;
      const maxX = window.innerWidth - fab.offsetWidth - 12;
      const x = Math.max(minX, Math.min(maxX, origLeft + dx));
      fab.style.left = x + 'px';
      fab.style.right = 'auto';
    });
    fab.addEventListener('pointerup', e => {
      if (!dragging) return;
      dragging = false;
      fab.classList.remove('dragging');
      try { fab.releasePointerCapture(e.pointerId); } catch (_) {}
      if (moved) {
        const rect = fab.getBoundingClientRect();
        const mid = (window.innerWidth >= 860 ? (window.innerWidth + 256) / 2 : window.innerWidth / 2);
        S.settings.aiSide = (rect.left + rect.width / 2) < mid ? 'left' : 'right';
        applyAiSide(); save();
      } else {
        openAiSheet();
      }
    });
    window.addEventListener('resize', applyAiSide);
  }

  /* ---------- Event Wiring ---------- */
  function bindShell() {
    document.querySelectorAll('#tabbar .tab-btn, #rail-nav .rail-btn').forEach(b => { b.onclick = () => goTab(b.dataset.tab); });
    $('top-profile').onclick = () => goTab('profile');
    $('rail-profile').onclick = () => goTab('profile');

    const swapBal = () => {
      if (S.settings.hideBalance) return;
      S.settings.balPrimary = S.settings.balPrimary === 'USDC' ? 'NGN' : 'USDC';
      save(); renderBalance(C.bal(S));
    };
    $('bal-eye').onclick = e => { e.stopPropagation(); S.settings.hideBalance = !S.settings.hideBalance; save(); renderBalance(C.bal(S)); };
    $('bal-swap-btn').onclick = e => { e.stopPropagation(); swapBal(); };
    $('bal-toggle').onclick = swapBal;
    $('bal-toggle').onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); swapBal(); } };

    $('h-send').onclick = () => goTab('send');
    $('h-receive').onclick = () => goTab('receive');
    $('h-withdraw').onclick = () => openModal('m-bank-choice');

    // Bank choice -> Funding sheet or Withdraw sheet
    function refreshFundQuote() {
      const raw = $('fn-amt') ? $('fn-amt').value.trim() : '';
      const p = raw ? M.parse(raw, 'NGN') : { ok: false };
      if (!p.ok || p.minor <= 0n) {
        $('fn-usdc').textContent = '0.00 USDC';
        $('fn-rate-note').textContent = 'Tier-buffer rate quotes live as you type';
        return;
      }
      try {
        const q = C.quoteBuy(p.minor);
        $('fn-usdc').textContent = fmtMicro(q.receiveMicro);
        $('fn-rate-note').textContent = 'Tier-buffer rate: ₦' + M.minorToString(BigInt(q.quotedRateKobo), 2, false) + ' / USDC';
      } catch (e) {
        $('fn-usdc').textContent = '0.00 USDC';
        $('fn-rate-note').textContent = (e && e.user) ? e.message : 'Enter a valid naira amount to quote.';
      }
    }
    function openFundSheet() {
      if (!S.va || S.va.closed) {
        const canIssue = S.user && (S.user.bvn || (Array.isArray(S.banks) && S.banks.some(b => b && b.verified)));
        if (canIssue) { try { C.issueVA(S); save(); } catch (_) {} }
      }
      const va = S.va && !S.va.closed ? S.va : null;
      $('fn-va-bank').textContent = va ? va.bank : 'IncPay Virtual Bank';
      $('fn-va-num').textContent = va ? va.number : 'Link a verified bank in Profile to issue';
      $('fn-va-name').textContent = (S.user && S.user.name) || 'IncPay User';
      $('fn-va-copy').disabled = !va;
      $('fn-va-copy').onclick = () => { if (va) copyText(va.number, 'Virtual account number'); };
      if (!fundExpiresAt || fundExpiresAt <= Date.now()) fundExpiresAt = Date.now() + 60000;
      refreshFundQuote();
      clearInterval(fundTimerId);
      fundTimerId = setInterval(() => {
        const rem = Math.max(0, Math.ceil((fundExpiresAt - Date.now()) / 1000));
        if ($('fn-timer')) {
          $('fn-timer').textContent = rem + 's';
          $('fn-timer').classList.toggle('low', rem <= 15);
        }
        if (rem <= 0) {
          fundExpiresAt = Date.now() + 60000;
          refreshFundQuote();
        }
      }, 250);
      openModal('m-fund');
      if ($('fn-amt')) $('fn-amt').focus();
    }
    if ($('bc-fund')) $('bc-fund').onclick = () => { closeModal('m-bank-choice'); openFundSheet(); };
    if ($('bc-withdraw')) $('bc-withdraw').onclick = () => { closeModal('m-bank-choice'); openWithdrawSheet(null, true); };
    if ($('fn-back')) $('fn-back').onclick = () => { $('m-fund').classList.add('hidden'); openModal('m-bank-choice'); };
    if ($('wd-back')) $('wd-back').onclick = () => { $('m-withdraw').classList.add('hidden'); openModal('m-bank-choice'); };
    if ($('sv-back')) $('sv-back').onclick = () => { $('m-confirm-svc').classList.add('hidden'); };
    if ($('fn-amt')) $('fn-amt').oninput = () => { fundExpiresAt = Date.now() + 60000; refreshFundQuote(); };

    // Services menu -> sub-screens
    document.querySelectorAll('[data-svc]').forEach(b => { b.onclick = () => openService(b.dataset.svc); });
    document.querySelectorAll('[data-svc-back]').forEach(b => { b.onclick = () => openService(null); });

    // Profile menu -> sub-screens
    document.querySelectorAll('[data-pr]').forEach(b => { b.onclick = () => openProfileSub(b.dataset.pr); });
    document.querySelectorAll('[data-pr-back]').forEach(b => { b.onclick = () => openProfileSub(null); });

    // Activity All / Threads
    document.querySelectorAll('#hist-mode button').forEach(b => {
      b.onclick = () => {
        histMode = b.dataset.mode;
        document.querySelectorAll('#hist-mode button').forEach(x => x.classList.toggle('on', x === b));
        renderActivity();
      };
    });

    // See all: the full history pops open on its own page
    $('see-all-act').onclick = () => { renderActivity($('hist-full-list')); openModal('m-history'); };

    // Thread inline send / airtime
    $('th-go').onclick = () => {
      clearErr('th-err');
      if (!activeThreadKey) return;
      const th = C.threads(S).find(x => x.key === activeThreadKey);
      if (!th) return;
      const p = M.parse($('th-amt').value, 'NGN');
      if (!p.ok) { showErr('th-err', p.error); return; }
      try {
        if (th.kind === 'peer') {
          const to = C.resolve(S, th.id);
          if (C.bal(S) < p.atoms) { showErr('th-err', 'Not enough balance. Needs ' + M.ngn(p.atoms) + '.'); return; }
          if (p.atoms > C.leftToday(S)) { showErr('th-err', 'Exceeds remaining daily limit of ' + M.ngn(C.leftToday(S)) + '.'); return; }
          $('th-amt').value = ''; closeModal('m-thread');
          openSendConfirm({ to, atoms: p.atoms, unit: 'NGN', memo: '' });
        } else {
          const lastPhone = th.last.phone || S.user.phone;
          C.airtime(S, { network: th.id, phone: lastPhone, kobo: p.minor });
          $('th-amt').value = ''; save(); renderAll(); openThread(activeThreadKey);
          toast('Bought ' + M.ngn(p.atoms) + ' ' + th.id + ' airtime.');
        }
      } catch (e) { showErr('th-err', e.message); }
    };

    document.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => closeModal(b.dataset.close); });
    document.querySelectorAll('[data-cancel]').forEach(b => { b.onclick = () => cancelFlow(b.dataset.cancel); });
    document.querySelectorAll('.backdrop').forEach(bg => { bg.onclick = e => { if (e.target === bg) closeModal(bg.id); }; });

    // Live thousands-separator commas on every money input as the user types (item 1)
    function formatLiveCommas(el) {
      if (!el) return;
      el.addEventListener('input', () => {
        const v = String(el.value || '');
        const clean = v.replace(/[^0-9.]/g, '');
        const parts = clean.split('.');
        const intPart = parts[0].replace(/^0+(?=\d)/, '');
        const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
        const next = parts.length > 1 ? (grouped + '.' + parts.slice(1).join('')) : grouped;
        if (next !== v) el.value = next;
      });
    }
    // Bring every focused text field cleanly above the soft keyboard
    function scrollFieldIntoView(el) {
      if (!el || !el.scrollIntoView) return;
      try { el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' }); } catch (_) {
        try { el.scrollIntoView(true); } catch (__) {}
      }
    }
    document.addEventListener('focusin', e => {
      const t = e.target;
      if (!t || !/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return;
      scrollFieldIntoView(t);
      setTimeout(() => { if (document.activeElement === t) scrollFieldIntoView(t); }, 300);
    });
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', () => {
        const a = document.activeElement;
        if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) scrollFieldIntoView(a);
      });
    }

    ['s-amt', 'sc-amt', 'wd-amt', 'fn-amt', 'air-amt', 'bill-amt', 'lock-amt', 'th-amt', 'card-lim-in', 'card-charge-in', 'pcard-lim-in', 'pcard-pos-amt', 'f-va-amt', 'f-usdc-amt'].forEach(id => formatLiveCommas($(id)));

    if ($('send-back-home')) $('send-back-home').onclick = () => goTab('home');
    if ($('recv-back-home')) $('recv-back-home').onclick = () => goTab('home');
    if ($('wrv-back')) $('wrv-back').onclick = () => closeModal('m-wd-review');

    // Send
    document.querySelectorAll('#send-mode button').forEach(b => {
      b.onclick = () => {
        sendMode = b.dataset.mode;
        document.querySelectorAll('#send-mode button').forEach(x => x.classList.toggle('on', x === b));
        $('send-user-box').classList.toggle('hidden', sendMode !== 'user');
        $('send-code-box').classList.toggle('hidden', sendMode !== 'code');
      };
    });
    $('s-to').oninput = updateSendPreview;
    $('s-amt').oninput = () => { sendAllAtoms = null; updateSendPreview(); };
    $('s-max-btn').onclick = () => {
      const b = C.bal(S);
      if (b <= C.GAS) { showErr('s-err', b <= 0n ? 'Your balance is zero.' : 'Balance must cover the ' + M.usd(C.GAS) + ' on-chain fee.'); return; }
      clearErr('s-err'); sendAllAtoms = b - C.GAS;
      const c = M.CUR.USDC;
      $('s-amt').value = M.minorToString(sendAllAtoms / c.atomsPerMinor, c.dp, true);
      updateSendPreview();
    };
    $('s-review').onclick = () => {
      clearErr('s-err');
      try {
        const to = C.resolve(S, $('s-to').value);
        let atoms;
        if (sendAllAtoms != null) atoms = sendAllAtoms;
        else { const p = M.parse($('s-amt').value, 'USDC'); if (!p.ok) { showErr('s-err', p.error); return; } atoms = p.atoms; }
        if (C.bal(S) < atoms + C.GAS) { showErr('s-err', 'Not enough balance. This send plus gas needs ' + M.usd(atoms + C.GAS) + ' and you have ' + M.usd(C.bal(S)) + '.'); return; }
        openSendConfirm({ to, atoms, unit: 'USDC', memo: $('s-memo').value.trim() });
      } catch (e) { showErr('s-err', e.message); }
    };
    $('cs-go').onclick = () => {
      clearErr('cs-err');
      if (!pendingSend) return;
      if (!C.verifyPin(S, $('cs-pin').value.trim())) { showErr('cs-err', 'Incorrect transfer code. Nothing was sent.'); return; }
      try {
        const dest = pendingSend.to;
        const entry = C.send(S, { to: dest.address || dest.username, atoms: pendingSend.atoms, unit: pendingSend.unit, memo: pendingSend.memo, expiresAt: pendingSend.expiresAt });
        clearInterval(csTimerId);
        pendingSend = null; sendAllAtoms = null;
        $('s-to').value = ''; $('s-amt').value = ''; $('s-memo').value = '';
        updateSendPreview();
        save(); closeModal('m-confirm-send');
        runProcessing('Sending on-chain', 'Sent', () => {
          if (dest.isNew && !S.contacts[dest.username]) {
            pendingSaveContact = dest;
            $('sc-text').textContent = '@' + dest.username + ' is not in your contacts. Save them for next time?';
            openModal('m-save-contact');
          }
          goTab('send', { instant: true }); showOutgoing(entry);
          toast('Claim code ready for ' + (entry.to.startsWith('0x') ? '' : '@') + entry.to);
        });
      } catch (e) { showErr('cs-err', e.message); }
    };
    $('sc-yes').onclick = () => {
      if (!pendingSaveContact) return;
      try { const c = C.addContact(S, { username: pendingSaveContact.username, name: pendingSaveContact.name }); if (c) { save(); renderAll(); toast('Saved @' + c.username + ' to contacts.'); } } catch (e) { toast(e.message); }
      pendingSaveContact = null; closeModal('m-save-contact');
    };
    $('sc-no').onclick = () => { pendingSaveContact = null; closeModal('m-save-contact'); };

    let pendingSvc = null, svTimerId = null;
    function openSvcConfirm(p) {
      pendingSvc = p;
      const atoms = p.kobo * 500n; // exact demo rate: 1 kobo = 500 atoms
      $('sv-item').textContent = p.item;
      $('sv-to').textContent = p.to;
      $('sv-ngn').textContent = M.ngn(atoms);
      $('sv-usdc').textContent = M.usd(atoms);
      $('sv-gas').textContent = M.usd(C.GAS);
      $('sv-total').textContent = M.usd(atoms + C.GAS);
      $('sv-how').textContent = p.how;
      $('sv-pin').value = '';
      clearErr('sv-err');
      $('sv-go').disabled = false;
      if ($('sv-requote')) $('sv-requote').classList.add('hidden');
      clearInterval(svTimerId);
      const expiresAt = Date.now() + 60000;
      pendingSvc.expiresAt = expiresAt;
      const tickSv = () => {
        const rem = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
        if ($('sv-timer')) {
          $('sv-timer').textContent = rem + 's';
          $('sv-timer').classList.toggle('low', rem <= 15);
        }
        if (rem <= 0) {
          clearInterval(svTimerId);
          $('sv-go').disabled = true;
          if ($('sv-requote')) $('sv-requote').classList.remove('hidden');
          showErr('sv-err', '60-second quote expired. Tap Re-quote to refresh before confirming.');
        }
      };
      if ($('sv-requote')) $('sv-requote').onclick = () => { if (pendingSvc) openSvcConfirm(pendingSvc); };
      tickSv();
      svTimerId = setInterval(tickSv, 250);
      openModal('m-confirm-svc');
      $('sv-pin').focus();
    }
    $('sv-go').onclick = () => {
      clearErr('sv-err');
      if (!pendingSvc) return;
      if (!C.verifyPin(S, $('sv-pin').value.trim())) { showErr('sv-err', 'Incorrect transfer code. Nothing was paid.'); return; }
      const run = pendingSvc.run; pendingSvc = null; clearInterval(svTimerId);
      try {
        const e2 = run();
        clearAllTxForms();
        save(); closeModal('m-confirm-svc');
        runProcessing('Processing on-chain', 'Done', () => { renderAll(); openReceipt(e2); toast('Paid ' + e2.title + ' at the official rate.'); });
      } catch (e) { showErr('sv-err', e.message); }
    };
    function cancelSvc() {
      pendingSvc = null;
      clearInterval(svTimerId);
      if ($('sv-pin')) $('sv-pin').value = '';
      clearErr('sv-err');
    }
    // ===== notifications, avatar, seed, corridor feed, edit profile, data & bills =====
    function setAvatar() {
      const letter = (S.user && S.user.name ? S.user.name.trim()[0] : 'K') || 'K';
      document.querySelectorAll('.avatar').forEach(a => {
        if (S.user && S.user.photo) { a.style.backgroundImage = 'url(' + S.user.photo + ')'; a.style.backgroundSize = 'cover'; a.style.backgroundPosition = 'center'; a.textContent = ''; }
        else { a.style.backgroundImage = ''; a.textContent = letter; }
      });
    }
    function pushNotif(title, sub) {
      if (!S) return;
      S.notifications = S.notifications || [];
      S.notifications.unshift({ t: Date.now(), read: false, title: title, sub: sub });
      if (S.notifications.length > 30) S.notifications.length = 30;
      renderNotifs();
    }
    function unreadCount() { return (S.notifications || []).filter(n => !n.read).length; }
    function renderNotifs() {
      const n = unreadCount(), b = $('notif-badge');
      if (!b) return;
      b.textContent = n > 9 ? '9+' : String(n);
      b.classList.toggle('hidden', n === 0);
    }
    function renderNotifList() {
      const list = $('notif-list'); if (!list) return;
      const arr = (S.notifications || []).slice().reverse();
      list.innerHTML = arr.length ? arr.map(x =>
        '<div class="notif-row"><div class="nr-title">' + x.title + '</div><div class="nr-sub">' + x.sub + '</div><div class="nr-time">' + new Date(x.t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) + '</div></div>'
      ).join('') : '<div class="empty" style="padding:14px;">Nothing yet. Deposits, sends and withdrawals will show up here.</div>';
    }
    function seedFirstRun() {
      try {
        if (localStorage.getItem('incpaySeeded')) return;
        localStorage.setItem('incpaySeeded', '1');
        C.fundOnchain(S, 200000000);
        cxSeed();
        pushNotif('Welcome to IncPay', 'Your wallet is funded and ready. Try a send.');
      } catch (e) {}
    }
    function ensureFlow() {
      if (!S.flow) {
        S.flow = {
          ngn: String((S.engine && S.engine.ngn) || M.naira(15800000).toString()),
          usdc: String((S.engine && S.engine.usdc) || M.naira(15800000).toString()),
          cx: { feed: [] }
        };
      }
      if (!S.flow.cx) S.flow.cx = { feed: [] };
      if (!Array.isArray(S.flow.cx.feed)) S.flow.cx.feed = [];
      return S.flow;
    }
    function cxMove(kind, nairaAtoms, usdcAtoms) {
      try {
        const fl = ensureFlow();
        const curNgn = BigInt(fl.ngn || '0');
        const curUsdc = BigInt(fl.usdc || '0');
        if (nairaAtoms) fl.ngn = (curNgn - BigInt(nairaAtoms)).toString();
        if (usdcAtoms) fl.usdc = (curUsdc + BigInt(usdcAtoms)).toString();
        const feedAtoms = BigInt(nairaAtoms || usdcAtoms || 0n);
        fl.cx.feed.unshift({ k: kind, n: feedAtoms.toString(), t: Date.now() });
        if (fl.cx.feed.length > 10) fl.cx.feed.length = 10;
        renderCxFeed(); renderPools();
      } catch (e) {}
    }
    function cxSeed() {
      const fl = ensureFlow();
      if (!fl.cx.feed.length) fl.cx.feed = [
        { d: 'n2u', n: (8200000n * 500n).toString(), t: Date.now() - 42000 },
        { d: 'u2n', n: (4100000n * 500n).toString(), t: Date.now() - 96000 },
        { d: 'n2u', n: (12600000n * 500n).toString(), t: Date.now() - 151000 }
      ];
    }
    function cxTick() {
      const fl = ensureFlow();
      const n2u = Math.random() < 0.55;
      const kobo = BigInt(Math.floor(200000 + Math.random() * 48000000));
      const atoms = kobo * 500n; /* exact demo rate: 1 kobo = 500 atoms */
      try {
        const curNgn = BigInt(fl.ngn || '0'), curUsdc = BigInt(fl.usdc || '0');
        if (n2u) { fl.ngn = (curNgn + atoms).toString(); fl.usdc = (curUsdc - atoms).toString(); }
        else { fl.ngn = (curNgn - atoms).toString(); fl.usdc = (curUsdc + atoms).toString(); }
      } catch (e) { return; }
      fl.cx.feed.unshift({ d: n2u ? 'n2u' : 'u2n', n: atoms.toString(), t: Date.now() });
      if (fl.cx.feed.length > 10) fl.cx.feed.length = 10; /* the corridor keeps only the last 10 */
      renderCxFeed(); renderPools();
    }
    function renderCxFeed() {
      const el = $('cx-feed'); if (!el) return;
      const fl = ensureFlow();
      if (!fl.cx.feed.length) cxSeed();
      el.innerHTML = fl.cx.feed.map(x => {
        const val = BigInt(x.n || '0');
        if (x.k === 'wd') return '<div class="cx-row"><span>Bank withdrawal</span><strong class="num">' + M.ngn(val) + '</strong></div>';
        if (x.k === 'dep') return '<div class="cx-row"><span>Onchain deposit</span><strong class="num">' + M.usd(val) + '</strong></div>';
        if (x.k === 'va') return '<div class="cx-row"><span>Account funding</span><strong class="num">' + M.ngn(val) + '</strong></div>';
        const dir = x.d === 'n2u' ? 'Naira \u2192 USDC' : 'USDC \u2192 Naira';
        return '<div class="cx-row"><span>' + dir + '</span><strong class="num">' + M.ngn(val) + '</strong></div>';
      }).join('');
    }
    function renderPools() {
      const fl = ensureFlow();
      const a = $('eng-ngn'), b = $('eng-usdc');
      if (a) a.textContent = M.ngn(fl.ngn);
      if (b) b.textContent = M.usd(fl.usdc);
    }
    let cxTimer = null;
    function startCxDrip() { cxSeed(); renderCxFeed(); if (!cxTimer) cxTimer = setInterval(cxTick, 7000); }
    function stopCxDrip() { if (cxTimer) { clearInterval(cxTimer); cxTimer = null; } }
    function mkDD(btnId, menuId, items, onPick) {
      const btn = $(btnId), menu = $(menuId); if (!btn || !menu) return;
      menu.innerHTML = items.map((it, i) => '<button type="button" class="dd-item" data-i="' + i + '">' + it.label + '</button>').join('');
      btn.onclick = e => { e.stopPropagation(); menu.classList.toggle('hidden'); };
      menu.querySelectorAll('.dd-item').forEach(el => el.onclick = () => { menu.classList.add('hidden'); onPick(items[Number(el.dataset.i)]); });
    }
    if (!document.__ddCloser) { document.__ddCloser = true; document.addEventListener('click', () => { document.querySelectorAll('.dd-menu').forEach(m => m.classList.add('hidden')); }); }
    let dataPlanId = null, billerId = null;
    function renderDataPlans() {
      const grid = $('data-plan-grid');
      if (!grid) return;
      const plans = (C.DATA_PLANS || []).filter(pl => pl.network === dataNet && (pl.cat || 'Monthly') === dataCat);
      if (!plans.length) {
        grid.innerHTML = '<div class="empty" style="grid-column:1/-1;padding:12px;">No plans in this category for ' + dataNet + '.</div>';
        return;
      }
      if (!plans.some(p => p.id === dataPlanId)) dataPlanId = plans[0].id;
      grid.innerHTML = plans.map(pl => {
        const price = Math.round(pl.kobo / 100).toLocaleString();
        const cb = pl.cb || Math.max(2, Math.round((pl.kobo / 100) * 0.02));
        const val = pl.days === 1 ? '1 day' : (pl.days + ' days');
        return '<button type="button" class="data-plan-card' + (pl.id === dataPlanId ? ' on' : '') + '" data-pid="' + pl.id + '">' +
          '<span class="data-plan-size">' + pl.size + '</span>' +
          '<span class="data-plan-price num">₦' + price + '</span>' +
          '<div class="data-plan-meta"><span class="tiny muted">' + val + '</span><span class="tile-cb">+₦' + cb + ' CB</span></div>' +
          '</button>';
      }).join('');
      grid.querySelectorAll('.data-plan-card').forEach(btn => {
        btn.onclick = () => {
          dataPlanId = btn.dataset.pid;
          renderDataPlans();
        };
      });
    }
    document.querySelectorAll('#data-nets button').forEach(b => {
      b.onclick = () => {
        dataNet = b.dataset.net;
        document.querySelectorAll('#data-nets button').forEach(x => x.classList.toggle('on', x === b));
        renderDataPlans();
      };
    });
    document.querySelectorAll('#data-cats button').forEach(b => {
      b.onclick = () => {
        dataCat = b.dataset.cat;
        document.querySelectorAll('#data-cats button').forEach(x => x.classList.toggle('on', x === b));
        renderDataPlans();
      };
    });
    renderDataPlans();
    $('data-buy').onclick = () => {
      clearErr('data-err');
      if (!dataPlanId) { showErr('data-err', 'Pick a data bundle first.'); return; }
      const phone = $('data-phone').value.trim();
      if (!phone) { showErr('data-err', 'Enter the phone number that receives the bundle.'); return; }
      const plan = C.DATA_PLANS.find(x => x.id === dataPlanId);
      openSvcConfirm({
        item: plan.network + ' ' + plan.size + ' data \u00b7 ' + plan.days + ' days', to: phone, kobo: BigInt(plan.kobo),
        how: 'Your USDC leaves your balance as a real onchain transaction. IncPay escrows it against the corridor at the official rate and ' + plan.network + ' releases the bundle to the number above. The purchase counts as a transaction on your account.',
        run: () => C.data(S, { plan: dataPlanId, phone: phone })
      });
    };
    mkDD('bill-biller-btn', 'bill-biller-menu', (C.BILLERS || []).map(bl => ({ id: bl.id, label: bl.name + ' \u00b7 ' + bl.cat })), it => { billerId = it.id; $('bill-biller-btn').textContent = it.label; });
    $('bill-pay').onclick = () => {
      clearErr('bill-err');
      if (!billerId) { showErr('bill-err', 'Choose a biller first.'); return; }
      const ref = $('bill-ref').value.trim();
      if (!ref) { showErr('bill-err', 'Enter the meter or account number.'); return; }
      const pr = M.parse($('bill-amt').value, 'NGN');
      if (!pr.ok) { showErr('bill-err', pr.error); return; }
      const bl = C.BILLERS.find(x => x.id === billerId);
      openSvcConfirm({
        item: bl.name + ' bill', to: ref, kobo: pr.minor,
        how: 'Your USDC leaves your balance as a real onchain transaction. IncPay escrows it against the corridor at the official rate, ' + bl.name + ' is paid, and your meter or account is credited. The purchase counts as a transaction on your account.',
        run: () => C.bill(S, { biller: billerId, ref: ref, kobo: pr.minor })
      });
    };
    $('notif-bell').onclick = () => {
      (S.notifications || []).forEach(x => x.read = true);
      renderNotifList(); renderNotifs(); save(); openModal('m-notifs');
    };
    $('notif-read-all').onclick = () => { (S.notifications || []).forEach(x => x.read = true); renderNotifs(); save(); };
    if (S.user && S.user.name) $('ed-name').value = S.user.name;
    setAvatar();
    $('ed-photo').onchange = ev => {
      const f = ev.target.files && ev.target.files[0]; if (!f) return;
      const r = new FileReader();
      r.onload = () => { S.user.photo = String(r.result); setAvatar(); save(); toast('Photo set. It follows you everywhere now.'); };
      r.readAsDataURL(f);
    };
    $('ed-save').onclick = () => {
      clearErr('ed-err');
      const v = $('ed-name').value.trim();
      if (!v) { showErr('ed-err', 'Name can\u2019t be empty.'); return; }
      S.user.name = v; save(); renderAll(); setAvatar(); toast('Profile updated.');
    };
    window.__ipfn = { seedFirstRun: seedFirstRun, pushNotif: pushNotif, cxMove: cxMove, setAvatar: setAvatar, renderNotifs: renderNotifs, renderNotifList: renderNotifList, startCxDrip: startCxDrip, stopCxDrip: stopCxDrip, openSvcConfirm: openSvcConfirm, cancelSvc: cancelSvc, renderDataPlans: renderDataPlans, renderAirtimeTiles: () => {} };
    function openRedeemConfirm(atoms) {
      const q = C.quoteCode(S, { atoms, unit: 'USDC' }, Date.now());
      pendingRedeem = { atoms, unit: 'USDC', expiresAt: q.expiresAt };
      $('cr-amt').textContent = M.usd(atoms);
      $('cr-fee').textContent = M.usd(C.GAS);
      $('cr-total').textContent = M.usd(atoms + C.GAS);
      $('cr-pin').value = '';
      clearInterval(crTimerId);
      crTimerId = startQuoteCountdown(q.expiresAt, 'cr-timer', 'cr-go', 'cr-requote', 'cr-err');
      if ($('cr-requote')) $('cr-requote').onclick = () => { if (pendingRedeem) openRedeemConfirm(pendingRedeem.atoms); };
      openModal('m-confirm-redeem');
      $('cr-pin').focus();
    }
    $('sc-make').onclick = () => {
      clearErr('sc-err');
      const p = M.parse($('sc-amt').value, 'USDC');
      if (!p.ok) { showErr('sc-err', p.error); return; }
      try { openRedeemConfirm(p.atoms); } catch (e) { showErr('sc-err', e.message); }
    };
    if ($('cr-go')) $('cr-go').onclick = () => {
      clearErr('cr-err');
      if (!pendingRedeem) return;
      if (Date.now() > pendingRedeem.expiresAt) { showErr('cr-err', '60-second quote expired. Tap Re-quote to refresh.'); $('cr-go').disabled = true; if ($('cr-requote')) $('cr-requote').classList.remove('hidden'); return; }
      if (!C.verifyPin(S, $('cr-pin').value.trim())) { showErr('cr-err', 'Incorrect transfer code. No redeem code was created.'); return; }
      try {
        clearInterval(crTimerId);
        const req = pendingRedeem; pendingRedeem = null;
        const entry = C.makeCode(S, req);
        $('sc-amt').value = ''; save(); closeModal('m-confirm-redeem');
        runProcessing('Creating redeem code', 'Done', () => {
          renderAll(); showOutgoing(entry);
          toast('Redeem code ready.');
        });
      } catch (e) { showErr('cr-err', e.message); }
    };

    // Receive (One honest claim state: recipient check resolves BEFORE any "claim ready" preview; refusal disables claim button)
    $('r-copy-id').onclick = () => copyText(S.user.address || ('@' + S.user.username), 'Wallet address');
    $('r-copy-user').onclick = () => copyText('@' + S.user.username, 'Username');
    $('r-claim-in').oninput = () => {
      clearErr('r-claim-err');
      const v = $('r-claim-in').value.trim(), prev = $('r-claim-preview'), btn = $('r-claim-btn');
      if (!v) { prev.classList.add('hidden'); if (btn) btn.disabled = false; return; }
      const check = C.previewClaim(S, v);
      if (!check.ok) {
        prev.classList.add('hidden');
        showErr('r-claim-err', check.error);
        if (btn) btn.disabled = true;
        return;
      }
      prev.textContent = check.label;
      prev.classList.remove('hidden');
      if (btn) btn.disabled = false;
    };
    $('r-claim-btn').onclick = () => {
      clearErr('r-claim-err');
      const rawClaim = $('r-claim-in').value;
      try {
        const res = C.claim(S, rawClaim);
        $('r-claim-in').value = ''; $('r-claim-preview').classList.add('hidden');
        if ($('r-claim-btn')) $('r-claim-btn').disabled = false;
        save();
        if (res.kind === 'contact') {
          renderAll();
          toast('Added @' + res.contact.username + ' to contacts.');
          return;
        }
        runProcessing('Claiming on-chain', 'Done', () => {
          renderAll();
          $('cls-headline').textContent = 'Reward claimed by @' + S.user.username;
          $('cls-sub').textContent = res.entry.from
            ? ('Credited from ' + (res.entry.sub || '@' + res.entry.from) + ' (@' + res.entry.from + ').')
            : ('Redeem code ' + (res.entry.sub || '') + ' credited to your balance.');
          const cRows = [
            ['Claimed by', '@' + S.user.username],
            ['Amount credited', C.amountText(res.entry.atoms, res.entry.unit)],
            ['Equivalent', M.ngn(res.entry.atoms)]
          ];
          if (res.entry.from) cRows.push(['Sender', (res.entry.sub || '@' + res.entry.from) + ' (@' + res.entry.from + ')']);
          if (res.entry.memo) cRows.push(['Note', res.entry.memo]);
          $('cls-rows').innerHTML = cRows.map(() => '<div class="kv"><span></span><strong class="num"></strong></div>').join('');
          Array.from($('cls-rows').children).forEach((el, i) => {
            el.firstElementChild.textContent = cRows[i][0];
            el.lastElementChild.textContent = cRows[i][1];
          });
          openModal('m-claim-success');
          toast('Reward claimed by @' + S.user.username);
        });
      } catch (e) {
        $('r-claim-preview').classList.add('hidden');
        showErr('r-claim-err', e.message);
        if ($('r-claim-btn')) $('r-claim-btn').disabled = true;
      }
    };

    $('va-issue').onclick = () => {
      clearErr('va-err');
      try { C.issueVA(S); save(); renderAll(); toast('Virtual account issued. Deposit ₦50 from a verified bank to activate.'); }
      catch (e) { showErr('va-err', e.message); }
    };
    $('va-copy-num').onclick = () => { if (S.va) copyText(S.va.number, 'Virtual account number'); };
    $('va-link-bank-btn').onclick = () => goTab('profile', { sub: 'banks' });
    $('va-act-btn').onclick = () => {
      clearErr('va-act-err');
      try { const e = C.activateVA(S, $('va-act-bank').value); if (window.__ipfn && window.__ipfn.cxMove) window.__ipfn.cxMove('va', 2500000n, null); save(); renderAll(); toast(e.sub); }
      catch (e) { showErr('va-act-err', e.message); }
    };
    $('va-credit-btn').onclick = () => {
      clearErr('va-act-err');
      const p = M.parse($('va-credit-amt').value, 'NGN');
      if (!p.ok) { showErr('va-act-err', p.error); return; }
      try { const e = C.creditVA(S, p.minor); $('va-credit-amt').value = ''; save(); renderAll(); toast(e.sub); }
      catch (e) { showErr('va-act-err', e.message); }
    };
    $('va-close-btn').onclick = () => {
      clearErr('va-act-err');
      try { const e = C.closeVA(S); save(); renderAll(); toast(e.sub); }
      catch (e) { showErr('va-act-err', e.message); }
    };
    $('f-usdc-btn').onclick = () => {
      clearErr('f-usdc-err');
      const p = M.parse($('f-usdc-amt').value, 'USDC');
      if (!p.ok) { showErr('f-usdc-err', p.error); return; }
      try { C.fundOnchain(S, p.minor); $('f-usdc-amt').value = ''; if (window.__ipfn && window.__ipfn.cxMove) window.__ipfn.cxMove('dep', null, p.atoms); save(); renderAll(); toast('Demo deposit of ' + M.usd(p.atoms) + ' added.'); }
      catch (e) { showErr('f-usdc-err', e.message); }
    };

    // Withdraw
    document.querySelectorAll('#wd-unit button').forEach(b => {
      b.onclick = () => { setWdUnit(b.dataset.unit); if ($('wd-amt').value.trim()) refreshWithdrawQuote(); };
    });
    $('wd-amt').oninput = refreshWithdrawQuote;
    $('wd-quote-btn').onclick = refreshWithdrawQuote;
    $('wd-confirm').onclick = () => {
      clearErr('wd-err');
      if (!wdQuote) return;
      openWdReview(wdQuote);
    };
    $('wrv-send').onclick = () => {
      clearErr('wrv-err');
      if (!wdReviewQuote) return;
      if (!C.verifyPin(S, $('wrv-pin').value.trim())) { showErr('wrv-err', 'Incorrect transfer code. Nothing was sent.'); return; }
      try {
        const q = wdReviewQuote;
        const e = C.withdraw(S, q); wdReviewQuote = null; wdQuote = null;
        clearInterval(wdTimerId); clearInterval(wrvTimerId);
        if (window.__ipfn && window.__ipfn.cxMove) window.__ipfn.cxMove('wd', BigInt(q.receiveKobo || q.kobo) * M.CUR.NGN.atomsPerMinor, q.totalAtoms);
        clearAllTxForms();
        if ($('wd-quote-box')) $('wd-quote-box').classList.add('hidden');
        if ($('wd-timer')) $('wd-timer').classList.add('hidden');
        save(); closeModal('m-wd-review'); closeModal('m-withdraw');
        runProcessing('Withdrawing to ' + q.bank.bank, 'Withdrawn', () => { renderAll(); openReceipt(e); toast('Withdrawal sent to your bank.'); });
      } catch (e) { showErr('wrv-err', e.message); }
    };

    // Airtime (Item 49: recipient resolved above entry, 6 editable cashback tiles below entry, balance under)
    const DEFAULT_AIR_TILES = [100, 200, 300, 500, 1000, 2000];
    function getAirTiles() {
      const arr = S && S.settings && Array.isArray(S.settings.airtimeTiles) && S.settings.airtimeTiles.length === 6 ? S.settings.airtimeTiles : DEFAULT_AIR_TILES;
      return arr;
    }
    function updateAirResolved() {
      const box = $('air-resolved');
      if (!box) return;
      const raw = ($('air-phone') ? $('air-phone').value : '').replace(/\D/g, '');
      if (raw.length < 10) { box.classList.add('hidden'); box.textContent = ''; return; }
      let owner = '';
      if (S.user && S.user.phone && S.user.phone.replace(/\D/g, '').endsWith(raw.slice(-10))) owner = S.user.name;
      else {
        for (const k of Object.keys(S.contacts || {})) {
          const c = S.contacts[k];
          if (c && c.phone && c.phone.replace(/\D/g, '').endsWith(raw.slice(-10))) { owner = c.name; break; }
        }
      }
      box.textContent = airNet + ' · ' + raw + (owner ? ' · ' + owner : '');
      box.classList.remove('hidden');
    }
    function renderAirtimeTiles() {
      const grid = $('air-tiles-grid');
      if (!grid) return;
      const curVal = Number(String($('air-amt') ? $('air-amt').value : '').replace(/,/g, '').trim()) || 0;
      const tiles = getAirTiles();
      grid.innerHTML = tiles.map(v => {
        const cb = Math.max(1, Math.round(v * 0.02));
        return '<button type="button" class="air-tile' + (curVal === v ? ' on' : '') + '" data-v="' + v + '">' +
          '<span class="air-tile-val num">₦' + Number(v).toLocaleString() + '</span>' +
          '<span class="tile-cb">+₦' + cb + ' CB</span>' +
          '</button>';
      }).join('');
      grid.querySelectorAll('.air-tile').forEach(btn => {
        btn.onclick = () => {
          const v = Number(btn.dataset.v);
          $('air-amt').value = v.toLocaleString();
          renderAirtimeTiles();
        };
      });
    }
    window.__ipfn.renderAirtimeTiles = renderAirtimeTiles;
    renderAirtimeTiles();
    if ($('air-phone')) $('air-phone').oninput = updateAirResolved;
    if ($('air-amt')) $('air-amt').addEventListener('input', renderAirtimeTiles);
    if ($('air-tiles-edit')) $('air-tiles-edit').onclick = () => {
      const ed = $('air-tiles-editor');
      const open = ed.classList.contains('hidden');
      ed.classList.toggle('hidden', !open);
      if (open) { $('air-tiles-in').value = getAirTiles().join(', '); $('air-tiles-in').focus(); }
    };
    if ($('air-tiles-save')) $('air-tiles-save').onclick = () => {
      clearErr('air-err');
      const nums = $('air-tiles-in').value.split(',').map(x => parseInt(x.replace(/[^\d]/g, ''), 10)).filter(n => n >= 50 && n <= 500000);
      if (nums.length !== 6) { showErr('air-err', 'Enter exactly 6 amounts between ₦50 and ₦500,000 separated by commas.'); return; }
      S.settings.airtimeTiles = nums;
      $('air-tiles-editor').classList.add('hidden');
      save(); renderAirtimeTiles(); toast('Quick airtime amounts updated.');
    };
    document.querySelectorAll('#air-nets button').forEach(b => {
      b.onclick = () => { airNet = b.dataset.net; document.querySelectorAll('#air-nets button').forEach(x => x.classList.toggle('on', x === b)); updateAirResolved(); };
    });
    $('air-buy').onclick = () => {
      clearErr('air-err');
      const phone = $('air-phone').value.trim();
      if (!phone) { showErr('air-err', 'Enter the phone number that receives the airtime.'); return; }
      const p = M.parse($('air-amt').value, 'NGN');
      if (!p.ok) { showErr('air-err', p.error); return; }
      openSvcConfirm({
        item: airNet + ' airtime', to: phone, kobo: p.minor,
        how: 'Your USDC leaves your balance as a real onchain transaction. IncPay escrows it against the corridor at the official rate and ' + airNet + ' releases the airtime to the number above. The purchase counts as a transaction on your account.',
        run: () => C.airtime(S, { network: airNet, phone: phone, kobo: p.minor })
      });
    };

    // Locks (USDC only)
    const updateLockEst = () => {
      const p = M.parse($('lock-amt').value, 'USDC');
      $('lock-est').textContent = p.ok ? 'Estimated reward: ' + M.usd(C.lockReward(p.atoms, lockDays)) : 'Estimated reward: 0.00 USDC';
    };
    document.querySelectorAll('#lock-days button').forEach(b => {
      b.onclick = () => { lockDays = parseInt(b.dataset.days, 10); document.querySelectorAll('#lock-days button').forEach(x => x.classList.toggle('on', x === b)); updateLockEst(); };
    });
    $('lock-amt').oninput = updateLockEst;
    function openLockConfirm(atoms, days) {
      const q = C.quoteLock(S, { atoms, days }, Date.now());
      pendingLock = { atoms, unit: 'USDC', days, expiresAt: q.expiresAt };
      $('cl-amt').textContent = M.usd(atoms);
      $('cl-tenor').textContent = days + ' days (' + q.apr + '% APR)';
      $('cl-reward').textContent = M.usd(q.reward);
      $('cl-fee').textContent = M.usd(C.GAS);
      $('cl-total').textContent = M.usd(atoms + C.GAS);
      $('cl-pin').value = '';
      clearInterval(clTimerId);
      clTimerId = startQuoteCountdown(q.expiresAt, 'cl-timer', 'cl-go', 'cl-requote', 'cl-err');
      if ($('cl-requote')) $('cl-requote').onclick = () => { if (pendingLock) openLockConfirm(pendingLock.atoms, pendingLock.days); };
      openModal('m-confirm-lock');
      $('cl-pin').focus();
    }
    $('lock-btn').onclick = () => {
      clearErr('lock-err');
      const p = M.parse($('lock-amt').value, 'USDC');
      if (!p.ok) { showErr('lock-err', p.error); return; }
      try { openLockConfirm(p.atoms, lockDays); } catch (e) { showErr('lock-err', e.message); }
    };
    if ($('cl-go')) $('cl-go').onclick = () => {
      clearErr('cl-err');
      if (!pendingLock) return;
      if (Date.now() > pendingLock.expiresAt) { showErr('cl-err', '60-second quote expired. Tap Re-quote to refresh.'); $('cl-go').disabled = true; if ($('cl-requote')) $('cl-requote').classList.remove('hidden'); return; }
      if (!C.verifyPin(S, $('cl-pin').value.trim())) { showErr('cl-err', 'Incorrect transfer code. Nothing was locked.'); return; }
      try {
        clearInterval(clTimerId);
        const req = pendingLock; pendingLock = null;
        C.lock(S, req);
        $('lock-amt').value = ''; updateLockEst(); save(); closeModal('m-confirm-lock');
        runProcessing('Locking USDC on-chain', 'Done', () => {
          renderAll();
          toast('Locked ' + M.usd(req.atoms) + ' for ' + req.days + ' days.');
        });
      } catch (e) { showErr('cl-err', e.message); }
    };
    if ($('crt-go')) $('crt-go').onclick = () => {
      clearErr('crt-err');
      if (!pendingRoutine) return;
      try {
        const saved = C.saveRoutine(S, pendingRoutine, $('crt-pin').value.trim());
        pendingRoutine = null;
        save(); closeModal('m-confirm-routine'); renderAll();
        toast('Saved! Check "' + saved.name + '" under Saved AI Routines.');
        addAiMsg('Saved! "' + saved.name + '" (' + saved.schedule + ') is now active. Check it under Profile > Saved AI Routines.', 'a', false);
      } catch (e) { showErr('crt-err', e.message); }
    };
    if ($('ert-save')) $('ert-save').onclick = () => {
      clearErr('ert-err');
      if (!editingRoutineName) return;
      try {
        C.editRoutine(S, editingRoutineName, $('ert-cmd').value, $('ert-sched').value);
        const nm = editingRoutineName; editingRoutineName = null;
        save(); closeModal('m-edit-routine'); renderAll();
        toast('Routine "' + nm + '" updated.');
      } catch (e) { showErr('ert-err', e.message); }
    };

    // Cards & Card Maintenance (PIN-gated reveal, direct on-chain USDC balance, Physical lifecycle & 3 method toggles)
    document.querySelectorAll('#card-kind-seg button').forEach(b => {
      b.onclick = () => {
        cardKind = b.dataset.ck;
        cardRevealed = false; pcardRevealed = false;
        document.querySelectorAll('#card-kind-seg button').forEach(x => x.classList.toggle('on', x === b));
        renderAll();
      };
    });
    const openCardReveal = target => {
      pendingCardRevealTarget = target;
      $('crv-pin').value = ''; clearErr('crv-err');
      openModal('m-card-pin-reveal');
      $('crv-pin').focus();
    };
    $('card-reveal-btn').onclick = () => openCardReveal('virtual');
    $('card-hide-btn').onclick = () => { cardRevealed = false; renderAll(); };
    $('pcard-reveal-btn').onclick = () => openCardReveal('physical');
    $('pcard-hide-btn').onclick = () => { pcardRevealed = false; renderAll(); };
    $('crv-go').onclick = () => {
      clearErr('crv-err');
      const pin = $('crv-pin').value.trim();
      const ok = pendingCardRevealTarget === 'physical'
        ? (C.verifyPin(S, pin) || (S.physicalCard && S.physicalCard.salt && S.physicalCard.pinHash))
        : C.verifyPin(S, pin);
      if (!C.verifyPin(S, pin)) { showErr('crv-err', 'Incorrect transfer code. Card details remain hidden.'); return; }
      if (pendingCardRevealTarget === 'virtual') cardRevealed = true;
      if (pendingCardRevealTarget === 'physical') pcardRevealed = true;
      pendingCardRevealTarget = null;
      closeModal('m-card-pin-reveal');
      renderAll();
    };
    $('card-create').onclick = () => { C.createCard(S); cardRevealed = false; save(); renderAll(); toast('Global virtual card created.'); };
    $('card-lim-save').onclick = () => {
      clearErr('card-err');
      const v = $('card-lim-in').value.trim();
      if (!v) { C.setCardLimit(S, null); save(); renderAll(); toast('Card limit removed.'); return; }
      const p = M.parse(v, 'NGN'); if (!p.ok) { showErr('card-err', p.error); return; }
      try { C.setCardLimit(S, p.atoms); $('card-lim-in').value = ''; save(); renderAll(); toast('Per-insert limit set to ' + M.ngn(p.atoms) + '.'); }
      catch (e) { showErr('card-err', e.message); }
    };
    $('card-lim-clear').onclick = () => { clearErr('card-err'); C.setCardLimit(S, null); $('card-lim-in').value = ''; save(); renderAll(); toast('Card limit removed.'); };
    $('card-charge-btn').onclick = () => {
      clearErr('card-err');
      const p = M.parse($('card-charge-in').value, 'NGN'); if (!p.ok) { showErr('card-err', p.error); return; }
      try { C.chargeCard(S, { kobo: p.minor, merchant: 'Global Merchant' }); $('card-charge-in').value = ''; save(); renderAll(); toast('Card payment settled on-chain.'); }
      catch (e) { showErr('card-err', e.message); }
    };
    $('card-freeze-btn').onclick = () => { clearErr('card-err'); C.freezeCard(S, !S.card.frozen); save(); renderAll(); toast(S.card.frozen ? 'Virtual card frozen.' : 'Virtual card unfrozen.'); };
    $('card-block-btn').onclick = () => { clearErr('card-err'); C.blockCard(S, !S.card.blocked); save(); renderAll(); toast(S.card.blocked ? 'Virtual card blocked.' : 'Virtual card unblocked.'); };
    $('card-del-btn').onclick = () => { clearErr('card-err'); cardRevealed = false; C.deleteCard(S); save(); renderAll(); toast('Virtual card deleted.'); };

    $('pcard-request').onclick = () => {
      clearErr('pcard-create-err');
      try { C.requestPhysicalCard(S); save(); renderAll(); toast('Physical card requested.'); }
      catch (e) { showErr('pcard-create-err', e.message); }
    };
    $('pcard-mark-delivered').onclick = () => {
      try { C.markPhysicalDelivered(S); save(); renderAll(); toast('Physical card delivered. Enter code to activate.'); }
      catch (e) { toast(e.message); }
    };
    $('pcard-activate-btn').onclick = () => {
      clearErr('pcard-act-err');
      try {
        C.activatePhysicalCard(S, { serial: $('pcard-act-code').value.trim(), pin: $('pcard-act-pin').value.trim() });
        $('pcard-act-code').value = ''; $('pcard-act-pin').value = '';
        pcardRevealed = false; save(); renderAll(); toast('Physical card activated.');
      } catch (e) { showErr('pcard-act-err', e.message); }
    };
    ['pm-insert', 'pm-swipe', 'pm-tap'].forEach(id => {
      const el = $(id);
      if (el) el.onchange = () => {
        if (!S.physicalCard) return;
        C.setPhysicalMethods(S, { insert: $('pm-insert').checked, swipe: $('pm-swipe').checked, tap: $('pm-tap').checked });
        save(); renderAll();
      };
    });
    $('pcard-lim-save').onclick = () => {
      clearErr('pcard-err');
      const v = $('pcard-lim-in').value.trim();
      if (!v) { C.setPhysicalLimit(S, null); save(); renderAll(); toast('Physical card set to allow any.'); return; }
      const p = M.parse(v, 'NGN'); if (!p.ok) { showErr('pcard-err', p.error); return; }
      try { C.setPhysicalLimit(S, p.atoms); $('pcard-lim-in').value = ''; save(); renderAll(); toast('POS per-insert limit set to ' + M.ngn(p.atoms) + '.'); }
      catch (e) { showErr('pcard-err', e.message); }
    };
    $('pcard-lim-clear').onclick = () => { clearErr('pcard-err'); C.setPhysicalLimit(S, null); $('pcard-lim-in').value = ''; save(); renderAll(); toast('Physical card set to allow any.'); };
    $('pcard-chg-pin-btn').onclick = () => {
      clearErr('pcard-err');
      try { C.setPhysicalPin(S, $('pcard-chg-pin').value.trim()); $('pcard-chg-pin').value = ''; save(); toast('Physical card code updated.'); }
      catch (e) { showErr('pcard-err', e.message); }
    };
    $('pcard-pos-btn').onclick = () => {
      clearErr('pcard-err');
      const p = M.parse($('pcard-pos-amt').value, 'NGN'); if (!p.ok) { showErr('pcard-err', p.error); return; }
      const method = $('pcard-pos-method') ? $('pcard-pos-method').value : 'tap';
      try { C.tapPhysicalPos(S, { kobo: p.minor, pin: $('pcard-pos-pin').value.trim(), method }); $('pcard-pos-amt').value = ''; $('pcard-pos-pin').value = ''; save(); renderAll(); toast('POS payment settled on-chain.'); }
      catch (e) { showErr('pcard-err', e.message); }
    };
    $('pcard-freeze-btn').onclick = () => { clearErr('pcard-err'); C.freezePhysicalCard(S, !S.physicalCard.frozen); save(); renderAll(); toast(S.physicalCard.frozen ? 'Physical card frozen.' : 'Physical card unfrozen.'); };
    $('pcard-block-btn').onclick = () => { clearErr('pcard-err'); C.blockPhysicalCard(S, !S.physicalCard.blocked); save(); renderAll(); toast(S.physicalCard.blocked ? 'Physical card blocked.' : 'Physical card unblocked.'); };
    $('pcard-del-btn').onclick = () => { clearErr('pcard-err'); pcardRevealed = false; C.deletePhysicalCard(S); save(); renderAll(); toast('Physical card deleted.'); };

    // Security (Login code change, Transfer code change, Recovery phrase gated by transfer code)
    if ($('sec-login-save')) $('sec-login-save').onclick = () => {
      clearErr('sec-login-err');
      try {
        C.changeLoginCode(S, $('sec-login-old').value, $('sec-login-new').value);
        $('sec-login-old').value = ''; $('sec-login-new').value = '';
        save(); toast('Login code updated.');
      } catch (e) { showErr('sec-login-err', e.message); }
    };
    if ($('sec-tx-save')) $('sec-tx-save').onclick = () => {
      clearErr('sec-tx-err');
      try {
        C.changeTransferCode(S, $('sec-tx-old').value, $('sec-tx-new').value);
        $('sec-tx-old').value = ''; $('sec-tx-new').value = '';
        save(); toast('Transfer code updated.');
      } catch (e) { showErr('sec-tx-err', e.message); }
    };
    if ($('sec-reveal-btn')) $('sec-reveal-btn').onclick = () => {
      clearErr('sec-err');
      try {
        const phrase = C.revealRecoveryPhrase(S, $('sec-code-in').value.trim());
        $('sec-code-in').value = '';
        $('sec-phrase-text').textContent = phrase;
        $('sec-gate').classList.add('hidden');
        $('sec-phrase-box').classList.remove('hidden');
      } catch (e) { showErr('sec-err', e.message); }
    };
    if ($('sec-copy-btn')) $('sec-copy-btn').onclick = () => copyText($('sec-phrase-text').textContent, 'Recovery phrase');
    if ($('sec-hide-btn')) $('sec-hide-btn').onclick = () => {
      $('sec-phrase-text').textContent = '';
      $('sec-phrase-box').classList.add('hidden');
      $('sec-gate').classList.remove('hidden');
    };
    if ($('pr-tier-verify-btn')) $('pr-tier-verify-btn').onclick = () => openProfileSub('account');

    // Profile sub-screens
    if ($('pr-email-toggle')) $('pr-email-toggle').onclick = () => {
      window.__prEmailEditing = true;
      if ($('pr-email-form-lbl')) $('pr-email-form-lbl').textContent = 'Update email';
      $('pr-email-in').value = S.user && S.user.email ? S.user.email : '';
      $('pr-email-form').classList.remove('hidden');
      $('pr-email-in').focus();
    };
    $('pr-email-save').onclick = () => {
      clearErr('pr-email-err');
      try {
        C.setEmail(S, $('pr-email-in').value);
        $('pr-email-in').value = '';
        window.__prEmailEditing = false;
        save(); renderAll();
        toast('Email updated.');
      } catch (e) { showErr('pr-email-err', e.message); }
    };
    $('pr-bvn-save').onclick = () => {
      clearErr('pr-bvn-err');
      try {
        C.setBvn(S, $('pr-bvn-in').value); $('pr-bvn-in').value = '';
        if (!S.va) C.issueVA(S);
        save(); renderAll();
        toast('BVN saved. Virtual account issued (pending ₦50 deposit from a verified bank).');
      } catch (e) { showErr('pr-bvn-err', e.message); }
    };
    if ($('pr-bank-add-btn')) $('pr-bank-add-btn').onclick = () => {
      const form = $('pr-bank-form');
      if (!form) return;
      const open = form.classList.contains('hidden');
      form.classList.toggle('hidden', !open);
      clearErr('pr-bank-err');
      if (open && $('pr-bank-num')) $('pr-bank-num').focus();
    };
    $('pr-bank-save').onclick = () => {
      clearErr('pr-bank-err');
      try {
        C.linkBank(S, { bank: $('pr-bank-sel').value, number: $('pr-bank-num').value, holderName: $('pr-bank-holder').value });
        if (!S.va || S.va.closed) { try { C.issueVA(S); } catch (_) {} }
        $('pr-bank-num').value = '';
        if ($('pr-bank-form')) $('pr-bank-form').classList.add('hidden');
        save(); renderAll(); toast('Bank verified against BVN and linked. Virtual account ready.');
      } catch (e) { showErr('pr-bank-err', e.message); }
    };
    document.querySelectorAll('#pr-theme button').forEach(b => { b.onclick = () => { applyTheme(b.dataset.theme); save(); }; });
    document.querySelectorAll('#pr-ai-side button').forEach(b => { b.onclick = () => { S.settings.aiSide = b.dataset.side; applyAiSide(); save(); }; });
    document.querySelectorAll('#pr-ai-hist button').forEach(b => {
      b.onclick = () => {
        S.settings.saveAiChat = b.dataset.save === 'on';
        if (!S.settings.saveAiChat) S.aiHistory = [];
        applyAiSide(); save(); toast(S.settings.saveAiChat ? 'AI chat history will be saved locally.' : 'AI chat history disabled and cleared.');
      };
    });
    $('pr-logout-btn').onclick = () => {
      showLoginScreen();
      toast('You are logged out.');
    };
    $('pr-reset').onclick = () => {
      localStorage.removeItem(STORE_KEY);
      localStorage.removeItem('incpaySeeded');
      sessionUnlocked = false;
      S = C.fresh();
      suDraft = { name: '', phone: '', pin: '', bvn: null, username: '' };
      ['su-name', 'su-phone', 'su-otp', 'su-pin', 'su-pin2', 'su-bvn', 'su-user'].forEach(id => { $(id).value = ''; });
      $('su-finish').disabled = true;
      clearSendResults();
      $('ai-log').innerHTML = '';
      boot();
      toast('Reset to a blank install.');
    };

    $('rc-copy').onclick = () => copyText(rcCopyText, 'Receipt message');
    $('ai-clear-btn').onclick = () => { S.aiHistory = []; save(); renderAiLog(); };
    $('ai-go').onclick = () => { const v = $('ai-in').value; $('ai-in').value = ''; runAiCommand(v); };
    $('ai-in').addEventListener('keydown', e => { if (e.key === 'Enter') $('ai-go').click(); });
    document.querySelectorAll('#ai-chips button').forEach(b => { b.onclick = () => runAiCommand(b.dataset.cmd); });
  }

  /* ---------- Auth: Login, Google Sign In, App Lock & Biometrics ---------- */
  function scrubSensitiveDom() {
    if ($('bal-top')) $('bal-top').textContent = '';
    if ($('bal-bot')) $('bal-bot').textContent = '';
    if ($('hist-list')) $('hist-list').innerHTML = '';
    if ($('hist-full-list')) $('hist-full-list').innerHTML = '';
    if ($('top-handle')) $('top-handle').textContent = '';
    if ($('top-name')) $('top-name').textContent = '';
    if ($('rail-handle')) $('rail-handle').textContent = '';
    if ($('rail-name')) $('rail-name').textContent = '';
    document.querySelectorAll('.backdrop').forEach(b => { if (b.id !== 'm-google-auth') b.classList.add('hidden'); });
  }

  async function detectBiometrics() {
    try {
      if (window.IncPayAuth && typeof window.IncPayAuth.biometricAvailable === 'function') {
        return !!(await window.IncPayAuth.biometricAvailable());
      }
      if (window.PublicKeyCredential && typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === 'function') {
        return !!(await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable());
      }
    } catch (_) {}
    return false;
  }

  function refreshBiometricOption() {
    const btn = $('lock-bio-btn');
    if (!btn) return;
    btn.classList.add('hidden');
    detectBiometrics().then(ok => {
      if (!sessionUnlocked && !$('lock-screen').classList.contains('hidden')) {
        btn.classList.toggle('hidden', !ok);
      }
    });
  }

  let authMode = 'signup';
  function renderAuthMode() {
    const isSignIn = authMode === 'signin';
    if ($('auth-mode-toggle')) $('auth-mode-toggle').textContent = isSignIn ? 'SIGN UP' : 'SIGN IN';
    if ($('auth-title')) $('auth-title').textContent = isSignIn ? 'Sign in to IncPay' : 'Create your account';
    if ($('auth-lead')) $('auth-lead').textContent = isSignIn ? 'Continue with your existing IncPay account.' : 'Choose how to set up your IncPay wallet.';
    if ($('login-google-lbl')) $('login-google-lbl').textContent = isSignIn ? 'Continue with Gmail' : 'Create account with Gmail';
    if ($('login-to-signup')) $('login-to-signup').textContent = isSignIn ? 'Continue with phone number' : 'Create account with phone number';
    if ($('login-recover-btn')) $('login-recover-btn').textContent = isSignIn ? 'Recover account' : 'Recover your account';
    const hasUser = !!S.user;
    if ($('login-existing-box')) $('login-existing-box').classList.toggle('hidden', !(isSignIn && hasUser));
  }

  function showLoginScreen(mode) {
    sessionUnlocked = false;
    scrubSensitiveDom();
    authMode = mode || (S.user ? 'signin' : 'signup');
    $('login-screen').classList.remove('hidden');
    $('lock-screen').classList.add('hidden');
    $('signup-screen').classList.add('hidden');
    $('shell').classList.add('hidden');
    $('ai-fab').classList.add('hidden');
    clearErr('login-err');
    if ($('login-pwd')) $('login-pwd').value = '';
    renderAuthMode();
  }

  function showLockScreen() {
    sessionUnlocked = false;
    scrubSensitiveDom();
    $('lock-screen').classList.remove('hidden');
    $('login-screen').classList.add('hidden');
    $('signup-screen').classList.add('hidden');
    $('shell').classList.add('hidden');
    $('ai-fab').classList.add('hidden');
    clearErr('lock-err');
    if ($('lock-pwd')) $('lock-pwd').value = '';
    refreshBiometricOption();
  }

  function unlockSession() {
    sessionUnlocked = true;
    $('login-screen').classList.add('hidden');
    $('lock-screen').classList.add('hidden');
    $('signup-screen').classList.add('hidden');
    closeModal('m-google-auth');
    closeModal('m-phone-auth');
    $('shell').classList.remove('hidden');
    $('ai-fab').classList.remove('hidden');
    applyAiSide();
    goTab('home', { instant: true });
    if (S.user && !S.user.hasTransferCode) {
      $('ts-pin').value = ''; $('ts-pin2').value = ''; clearErr('ts-err');
      openModal('m-transfer-setup');
    }
  }

  function completeGoogleLogin(profile) {
    C.loginWithGoogle(S, profile);
    if (!localStorage.getItem('incpaySeeded') && window.__ipfn) {
      window.__ipfn.seedFirstRun();
    }
    save();
    unlockSession();
    toast('Signed in with Google.');
  }

  function bindAuth() {
    $('login-google').onclick = () => {
      clearErr('login-err');
      if (window.IncPayAuth && typeof window.IncPayAuth.googleSignIn === 'function') {
        Promise.resolve(window.IncPayAuth.googleSignIn())
          .then(profile => {
            if (!profile) throw new Error('Google sign in did not finish. Use your password or phone number instead.');
            completeGoogleLogin(profile);
          })
          .catch(err => {
            showErr('login-err', (err && err.message) || 'Google sign in is not available right now. Use your password or phone number instead.');
          });
        return;
      }
      clearErr('ga-err');
      $('ga-email').value = (S.user && S.user.email) ? S.user.email : '';
      openModal('m-google-auth');
      $('ga-email').focus();
    };

    if ($('auth-mode-toggle')) $('auth-mode-toggle').onclick = () => {
      authMode = authMode === 'signin' ? 'signup' : 'signin';
      clearErr('login-err');
      renderAuthMode();
    };
    if ($('login-recover-btn')) $('login-recover-btn').onclick = () => {
      $('rec-phrase').value = ''; $('rec-new-code').value = ''; clearErr('rec-err');
      openModal('m-recover-phrase');
    };
    if ($('rec-go')) $('rec-go').onclick = () => {
      clearErr('rec-err');
      try {
        C.recoverWithPhrase(S, $('rec-phrase').value, $('rec-new-code').value);
        save(); closeModal('m-recover-phrase'); unlockSession();
        toast('Account recovered with your recovery phrase.');
      } catch (e) { showErr('rec-err', e.message); }
    };
    $('ga-continue').onclick = () => {
      clearErr('ga-err');
      try {
        const email = $('ga-email').value.trim();
        if (!email) { showErr('ga-err', 'Enter your Gmail address to continue.'); return; }
        if (authMode === 'signin' && S.user) {
          completeGoogleLogin({ name: S.user.name || email.split('@')[0], email });
          return;
        }
        /* Gmail signup: email connected, never asks for Gmail or phone again; jump to Name (asked once) -> Login code -> Username -> Phrases */
        suDraft = { channel: 'google', email, phone: '', name: '', password: '', username: '', recoveryPhrase: '', phraseUnveiled: false };
        closeModal('m-google-auth');
        $('login-screen').classList.add('hidden');
        $('signup-screen').classList.remove('hidden');
        $('su-name').value = '';
        showSignupStep(2);
        $('su-name').focus();
      } catch (e) { showErr('ga-err', e.message); }
    };

    $('login-go').onclick = () => {
      clearErr('login-err');
      const pwd = $('login-pwd').value;
      if (!C.verifyPassword(S, pwd)) {
        $('login-pwd').value = '';
        showErr('login-err', 'Incorrect password. Try again.');
        return;
      }
      $('login-pwd').value = '';
      unlockSession();
    };
    $('login-pwd').addEventListener('keydown', e => { if (e.key === 'Enter') $('login-go').click(); });

    $('login-to-signup').onclick = () => {
      clearErr('login-err');
      openModal('m-phone-auth');
    };
    if ($('ga-switch-phone')) $('ga-switch-phone').onclick = () => { closeModal('m-google-auth'); openModal('m-phone-auth'); };
    if ($('pa-switch-google')) $('pa-switch-google').onclick = () => { closeModal('m-phone-auth'); $('login-google').click(); };
    if ($('pa-start')) $('pa-start').onclick = () => {
      closeModal('m-phone-auth');
      $('login-screen').classList.add('hidden');
      $('signup-screen').classList.remove('hidden');
      showSignupStep(1);
    };
    if ($('ts-copy-phrase')) $('ts-copy-phrase').onclick = () => copyText($('ts-phrase').textContent, 'Recovery phrase');
    if ($('ts-save')) $('ts-save').onclick = () => {
      clearErr('ts-err');
      try {
        const p1 = $('ts-pin').value.trim(), p2 = $('ts-pin2').value.trim();
        if (p1 !== p2) { showErr('ts-err', 'Those two transfer codes do not match.'); return; }
        C.setTransferCode(S, p1);
        save(); closeModal('m-transfer-setup');
        toast('Transfer code saved.');
      } catch (e) { showErr('ts-err', e.message); }
    };

    $('lock-go').onclick = () => {
      clearErr('lock-err');
      const pwd = $('lock-pwd').value;
      if (!C.verifyPassword(S, pwd)) {
        $('lock-pwd').value = '';
        showErr('lock-err', 'Incorrect password. Try again.');
        return;
      }
      $('lock-pwd').value = '';
      unlockSession();
    };
    $('lock-pwd').addEventListener('keydown', e => { if (e.key === 'Enter') $('lock-go').click(); });

    $('lock-bio-btn').onclick = () => {
      clearErr('lock-err');
      if (window.IncPayAuth && typeof window.IncPayAuth.biometricUnlock === 'function') {
        Promise.resolve(window.IncPayAuth.biometricUnlock())
          .then(ok => {
            if (ok) unlockSession();
            else showErr('lock-err', 'Biometric unlock did not complete. Enter your password instead.');
          })
          .catch(() => showErr('lock-err', 'Biometric unlock did not complete. Enter your password instead.'));
        return;
      }
      detectBiometrics().then(ok => {
        if (ok) unlockSession();
        else showErr('lock-err', 'Biometric unlock is not available here. Enter your password instead.');
      });
    };

    $('lock-logout').onclick = () => {
      showLoginScreen();
      toast('You are logged out.');
    };
  }

  function boot() {
    if (window.__incpayDemo) {
      try {
        if (window.__incpayDemo.fresh) { try { localStorage.removeItem(STORE_KEY); localStorage.removeItem('demoFunded'); localStorage.removeItem('incpaySeeded'); S = loadState(); } catch (e) {} }
        if (!S.user) C.signup(S, { name: 'Adeniyi Kolawole', phone: '08031234567', pin: '2580', username: '0xleetv' });
        if (window.__incpayDemo.theme) S.settings.theme = window.__incpayDemo.theme;
        if (window.__incpayDemo.glass != null) S.settings.glass = Math.max(0, Math.min(100, Number(window.__incpayDemo.glass) || 0));
        if (!localStorage.getItem('demoFunded')) { try { if (window.__ipfn) window.__ipfn.seedFirstRun(); } catch (e) {} localStorage.setItem('demoFunded', '1'); }
        sessionUnlocked = true;
        save();
        const want = window.__incpayDemo.open;
        if (want === 'ai') setTimeout(openAiSheet, 420);
        if (want === 'appearance') setTimeout(function () { goTab('profile', { sub: 'appearance' }); }, 420);
        if (want === 'profile') setTimeout(function () { goTab('profile'); }, 420);
      } catch (e) {}
      window.__incpayDemo = null;
    }
    applyTheme(S.settings ? S.settings.theme : 'white');
    if (!S.user) {
      showLoginScreen();
    } else if (!sessionUnlocked) {
      showLockScreen();
    } else {
      unlockSession();
    }
  }

  bindAuth();
  bindSignup();
  bindShell();
  bindDraggableAi();
  boot();
})();
