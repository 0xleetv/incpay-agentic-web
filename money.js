/* IncPay money: every amount is an integer count of "atoms" held as BigInt.
 *
 * The demo rate is fixed at NGN 1,580 per USDC. One atom is chosen so that both
 * smallest units are whole numbers of atoms:
 *   1 USDC  = 79,000,000 atoms
 *   1 micro-USDC (0.000001) = 79 atoms
 *   1 kobo (NGN 0.01)       = 500 atoms
 * Any amount entered in either currency is therefore an exact atom count, and
 * nothing in the ledger or on the transfer rails is ever rounded.
 */
(function (root) {
  'use strict';

  const RATE_NGN_PER_USDC = 1580n;
  const ATOMS_PER_USDC = 79000000n;
  const CUR = {
    NGN:  { code: 'NGN',  dp: 2, atomsPerMinor: 500n, minorName: 'kobo' },
    USDC: { code: 'USDC', dp: 6, atomsPerMinor: 79n,  minorName: 'micro-USDC' }
  };
  const ATOMS_PER_NAIRA = 50000n;

  function A(x) { return typeof x === 'bigint' ? x : BigInt(x || 0); }
  function naira(n) { return A(n) * ATOMS_PER_NAIRA; }
  function kobo(n) { return A(n) * CUR.NGN.atomsPerMinor; }
  function usdc(n) { return A(n) * ATOMS_PER_USDC; }

  /* Parse what a person typed. Returns {ok, atoms, minor, cur} or {ok:false, error}. */
  function parse(input, cur) {
    const c = CUR[cur];
    if (!c) return { ok: false, error: 'Unknown currency.' };
    let s = String(input == null ? '' : input).trim().replace(/[\s,₦$]/g, '');
    if (/usdc$/i.test(s)) s = s.slice(0, -4);
    if (s === '') return { ok: false, error: 'Enter an amount.' };
    if (s.startsWith('.')) s = '0' + s;
    if (!/^\d+(\.\d*)?$/.test(s)) return { ok: false, error: 'Use digits only, with one decimal point.' };
    let [whole, frac = ''] = s.split('.');
    if (frac.length > c.dp) {
      return { ok: false, error: c.code === 'NGN'
        ? 'Naira goes to 2 decimal places (kobo). Remove the extra digits.'
        : 'USDC goes to 6 decimal places. Remove the extra digits.' };
    }
    frac = frac.padEnd(c.dp, '0');
    const minor = BigInt(whole) * (10n ** BigInt(c.dp)) + BigInt(frac || '0');
    if (minor === 0n) return { ok: false, error: 'Amount must be more than zero.' };
    return { ok: true, minor, atoms: minor * c.atomsPerMinor, cur };
  }

  function group(intStr) { return intStr.replace(/\B(?=(\d{3})+(?!\d))/g, ','); }

  function minorToString(minor, dp, trim) {
    minor = A(minor);
    const neg = minor < 0n; if (neg) minor = -minor;
    const base = 10n ** BigInt(dp);
    const whole = group((minor / base).toString());
    let frac = (minor % base).toString().padStart(dp, '0');
    if (trim) { frac = frac.replace(/0+$/, ''); if (dp === 6 && frac.length < 2) frac = frac.padEnd(2, '0'); }
    return (neg ? '-' : '') + whole + (frac ? '.' + frac : '');
  }

  /* Format atoms in a currency. exact=false when the atom count sits between two
   * minor units of that currency (it is still held exactly in the ledger). */
  function fmt(atoms, cur, opts) {
    opts = opts || {};
    const c = CUR[cur];
    atoms = A(atoms);
    const neg = atoms < 0n; const abs = neg ? -atoms : atoms;
    const minor = abs / c.atomsPerMinor;
    const exact = abs % c.atomsPerMinor === 0n;
    const num = minorToString(minor, c.dp, cur === 'USDC' && opts.trim !== false);
    const sign = neg ? '-' : (opts.plus ? '+' : '');
    const approx = !exact && opts.approx !== false ? '≈' : '';
    const text = cur === 'NGN' ? sign + approx + '₦' + num : sign + approx + num + (opts.noCode ? '' : ' USDC');
    return opts.detail ? { text, exact } : text;
  }
  const ngn = (a, o) => fmt(a, 'NGN', o);
  const usd = (a, o) => fmt(a, 'USDC', o);

  /* Charge a share of an amount, rounded down to whole atoms. Used only for
   * estimates (lock rewards), never for moving money between installs. */
  function mulDivFloor(a, num, den) { return (A(a) * A(num)) / A(den); }

  const api = { RATE_NGN_PER_USDC, ATOMS_PER_USDC, ATOMS_PER_NAIRA, CUR, A, naira, kobo, usdc, parse, fmt, ngn, usd, minorToString, mulDivFloor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Money = api;
})(typeof window !== 'undefined' ? window : globalThis);
