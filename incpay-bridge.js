// Additive bridge between the Open Agentic Web runtime and the approved Dec 25 IncPay demo.
// Reads and updates the exact localStorage state ('incpay_v1_state') via window.Core & window.Money.

const STORE_KEY = 'incpay_v1_state';
const DEMO_NOTICE = 'Working demo only — no real funds are moved.';

function getCore() {
  return (typeof window !== 'undefined' && window.Core) ? window.Core : null;
}

function getMoney() {
  return (typeof window !== 'undefined' && window.Money) ? window.Money : null;
}

function loadDemoState() {
  const C = getCore();
  if (!C) return null;
  let S = null;
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) S = C.migrate(JSON.parse(raw));
  } catch (_) {}
  if (!S) S = C.fresh();
  if (!S.user) {
    C.signup(S, { name: 'Demo Visitor', phone: '08031234567', pin: '2580', username: '0xleetv' });
    C.fundOnchain(S, 200000000); // 200.00 USDC demo balance
    try { localStorage.setItem('incpaySeeded', '1'); } catch (_) {}
    saveDemoState(S);
  }
  return S;
}

function saveDemoState(S) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(S));
  } catch (_) {}
}

function formatUsdc(atoms) {
  const M = getMoney();
  if (M && typeof M.usd === 'function') return M.usd(BigInt(atoms || 0));
  const val = Number(BigInt(atoms || 0)) / 79000000;
  return val.toFixed(2) + ' USDC';
}

function formatNgn(atoms) {
  const M = getMoney();
  if (M && typeof M.ngn === 'function') return M.ngn(BigInt(atoms || 0));
  const val = Number(BigInt(atoms || 0)) / 50000;
  return '₦' + val.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export const IncPayBridge = {
  readBalance() {
    const C = getCore();
    const S = loadDemoState();
    if (!C || !S) return { ok: false, reason: 'IncPay demo state is not initialized yet.' };
    const balAtoms = C.bal(S);
    const leftAtoms = C.leftToday(S);
    return {
      ok: true,
      demo_notice: DEMO_NOTICE,
      username: '@' + S.user.username,
      balance_usdc: formatUsdc(balAtoms),
      balance_ngn_equivalent: formatNgn(balAtoms),
      daily_limit_remaining: formatNgn(leftAtoms),
      cards_active: S.card ? 1 : 0,
      savings_locks_active: (S.locks || []).filter(l => l.status === 'active').length
    };
  },

  fundDemoBalance({ amount_usdc }) {
    const C = getCore();
    const M = getMoney();
    const S = loadDemoState();
    if (!C || !M || !S) return { ok: false, reason: 'IncPay demo state is not ready.' };
    const parsed = M.parse(String(amount_usdc ?? ''), 'USDC');
    if (!parsed.ok || parsed.atoms <= 0n) {
      return { ok: false, reason: parsed.error || 'Enter a valid positive USDC amount.' };
    }
    try {
      C.fundOnchain(S, parsed.atoms);
      saveDemoState(S);
      return {
        ok: true,
        demo_notice: DEMO_NOTICE,
        added_usdc: formatUsdc(parsed.atoms),
        new_balance_usdc: formatUsdc(C.bal(S))
      };
    } catch (e) {
      return { ok: false, reason: (e && e.message) || 'Demo funding could not complete.' };
    }
  },

  checkSend({ username, amount_usdc, memo = '' }) {
    const C = getCore();
    const M = getMoney();
    const S = loadDemoState();
    if (!C || !M || !S) return { ok: false, reason: 'IncPay demo state is not ready.' };
    const cleanUser = String(username || '').trim().replace(/^@+/, '');
    if (!cleanUser) return { ok: false, reason: 'Provide a recipient @username.' };
    const parsed = M.parse(String(amount_usdc ?? ''), 'USDC');
    if (!parsed.ok || parsed.atoms <= 0n) {
      return { ok: false, reason: parsed.error || 'Enter a valid positive USDC amount.' };
    }
    const bal = C.bal(S);
    const total = parsed.atoms + C.GAS;
    if (bal < total) {
      return {
        ok: false,
        reason: `Insufficient demo balance. Needs ${formatUsdc(total)} (including ${formatUsdc(C.GAS)} fee), available ${formatUsdc(bal)}.`
      };
    }
    return {
      ok: true,
      demo_notice: DEMO_NOTICE,
      recipient: '@' + cleanUser,
      amount_usdc: formatUsdc(parsed.atoms),
      fee_usdc: formatUsdc(C.GAS),
      total_usdc: formatUsdc(total),
      memo: String(memo || '').trim(),
      atoms: parsed.atoms
    };
  },

  sendToUsername({ username, amount_usdc, memo = '' }) {
    const check = this.checkSend({ username, amount_usdc, memo });
    if (!check.ok) return check;
    const C = getCore();
    const S = loadDemoState();
    try {
      const entry = C.send(S, {
        to: check.recipient.slice(1),
        atoms: check.atoms,
        unit: 'USDC',
        memo: check.memo
      });
      saveDemoState(S);
      return {
        ok: true,
        demo_notice: DEMO_NOTICE,
        recipient: check.recipient,
        amount_usdc: check.amount_usdc,
        fee_usdc: check.fee_usdc,
        new_balance_usdc: formatUsdc(C.bal(S)),
        claim_code: entry.token || ''
      };
    } catch (e) {
      return { ok: false, reason: (e && e.message) || 'Demo send could not complete.' };
    }
  },

  checkAirtime({ network, phone, amount_ngn }) {
    const C = getCore();
    const M = getMoney();
    const S = loadDemoState();
    if (!C || !M || !S) return { ok: false, reason: 'IncPay demo state is not ready.' };
    const net = String(network || 'MTN').trim().toUpperCase();
    const allowed = ['MTN', 'AIRTEL', 'GLO', '9MOBILE'];
    if (!allowed.includes(net)) {
      return { ok: false, reason: `Unsupported network "${net}". Choose MTN, Airtel, Glo, or 9mobile.` };
    }
    const digits = String(phone || '').replace(/\D/g, '');
    if (digits.length < 10) return { ok: false, reason: 'Enter a valid 10 or 11 digit phone number.' };
    const parsed = M.parse(String(amount_ngn ?? ''), 'NGN');
    if (!parsed.ok || parsed.minor < 5000n) {
      return { ok: false, reason: parsed.error || 'Minimum demo airtime amount is ₦50.' };
    }
    const total = parsed.atoms + C.GAS;
    if (C.bal(S) < total) {
      return { ok: false, reason: `Insufficient demo balance for ${formatNgn(parsed.atoms)} airtime.` };
    }
    return {
      ok: true,
      demo_notice: DEMO_NOTICE,
      network: net,
      phone: digits,
      amount_ngn: formatNgn(parsed.atoms),
      cost_usdc: formatUsdc(total),
      kobo: parsed.minor
    };
  },

  airtimeTopup({ network, phone, amount_ngn }) {
    const check = this.checkAirtime({ network, phone, amount_ngn });
    if (!check.ok) return check;
    const C = getCore();
    const S = loadDemoState();
    try {
      const entry = C.airtime(S, { network: check.network, phone: check.phone, kobo: check.kobo });
      saveDemoState(S);
      return {
        ok: true,
        demo_notice: DEMO_NOTICE,
        title: entry.title,
        network: check.network,
        phone: check.phone,
        amount_ngn: check.amount_ngn,
        new_balance_usdc: formatUsdc(C.bal(S))
      };
    } catch (e) {
      return { ok: false, reason: (e && e.message) || 'Demo airtime top-up failed.' };
    }
  },

  checkCreateDemoCard() {
    const S = loadDemoState();
    if (!S) return { ok: false, reason: 'IncPay demo state is not ready.' };
    if (S.card) {
      return { ok: false, reason: `A demo virtual card already exists ending in ${S.card.last4 || '****'}.` };
    }
    return {
      ok: true,
      demo_notice: DEMO_NOTICE,
      cardholder: S.user.name,
      card_type: 'Global Virtual Card (Demo)'
    };
  },

  createDemoCard() {
    const check = this.checkCreateDemoCard();
    if (!check.ok) return check;
    const C = getCore();
    const S = loadDemoState();
    try {
      const card = C.createCard(S);
      saveDemoState(S);
      return {
        ok: true,
        demo_notice: DEMO_NOTICE,
        card_last4: card.last4 || String(card.number || '').slice(-4),
        cardholder: S.user.name,
        status: 'Active (demo virtual card)'
      };
    } catch (e) {
      return { ok: false, reason: (e && e.message) || 'Could not create demo card.' };
    }
  },

  checkSavingsLock({ amount_usdc, days }) {
    const C = getCore();
    const M = getMoney();
    const S = loadDemoState();
    if (!C || !M || !S) return { ok: false, reason: 'IncPay demo state is not ready.' };
    const d = Number(days);
    if (![30, 90, 180].includes(d)) {
      return { ok: false, reason: 'Choose a lock duration of 30, 90, or 180 days.' };
    }
    const parsed = M.parse(String(amount_usdc ?? ''), 'USDC');
    if (!parsed.ok || parsed.atoms <= 0n) {
      return { ok: false, reason: parsed.error || 'Enter a valid positive USDC amount to lock.' };
    }
    const total = parsed.atoms + C.GAS;
    if (C.bal(S) < total) {
      return { ok: false, reason: `Insufficient demo balance. Needs ${formatUsdc(total)}, available ${formatUsdc(C.bal(S))}.` };
    }
    return {
      ok: true,
      demo_notice: DEMO_NOTICE,
      amount_usdc: formatUsdc(parsed.atoms),
      days: d,
      fee_usdc: formatUsdc(C.GAS),
      atoms: parsed.atoms
    };
  },

  createSavingsLock({ amount_usdc, days }) {
    const check = this.checkSavingsLock({ amount_usdc, days });
    if (!check.ok) return check;
    const C = getCore();
    const S = loadDemoState();
    try {
      C.lock(S, { atoms: check.atoms, unit: 'USDC', days: check.days });
      saveDemoState(S);
      return {
        ok: true,
        demo_notice: DEMO_NOTICE,
        locked_usdc: check.amount_usdc,
        days: check.days,
        new_balance_usdc: formatUsdc(C.bal(S))
      };
    } catch (e) {
      return { ok: false, reason: (e && e.message) || 'Could not create demo savings lock.' };
    }
  },

  listSavedRoutines() {
    const S = loadDemoState();
    if (!S) return { ok: false, reason: 'IncPay demo state is not ready.' };
    const routines = (S.routines || []).map(r => ({
      name: r.name,
      command: r.cmd,
      schedule: r.schedule || 'Scheduled',
      paused: !!r.paused
    }));
    return {
      ok: true,
      demo_notice: DEMO_NOTICE,
      count: routines.length,
      routines
    };
  },

  getFundingGuide() {
    const S = loadDemoState();
    const va = S && S.va && !S.va.closed ? S.va : null;
    return {
      ok: true,
      demo_notice: DEMO_NOTICE,
      steps: [
        'Open Receive or Bank -> Add money in the IncPay demo.',
        'Copy your assigned demo virtual account number.',
        'In the real product, transfers come from your own bank app; here in demo mode no real funds are moved.'
      ],
      virtual_account: va
        ? { bank: va.bank, account_number: va.number, account_name: S.user.name }
        : { status: 'Not issued yet in this demo session. Link a verified bank in Profile to issue a demo virtual account.' }
    };
  }
};
