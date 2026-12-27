/* IncPay v1.3 AI: offline command engine that memorizes its user, performs the exact
 * same moves a person can (send, withdraw, lock, fund, airtime, card, claim, routines),
 * answers only what a finance app can do, and NEVER collects BVN, card PINs, or bank
 * credentials in chat. */
(function (root) {
  'use strict';
  const M = root.Money || require('./money.js');
  const C = root.Core || require('./core.js');

  function parseAmtToken(numStr, unitHint) {
    let raw = String(numStr || '').replace(/,/g, '').trim();
    let mult = 1n;
    if (/k$/i.test(raw)) { raw = raw.slice(0, -1); mult = 1000n; }
    const cur = /usdc|usd|\$/i.test(unitHint || '') ? 'USDC' : 'NGN';
    const p = M.parse(raw, cur);
    if (!p.ok) return p;
    return { ok: true, atoms: p.atoms * mult, minor: p.minor * mult, cur };
  }

  function extractAmount(text, defaultCur) {
    const m = /(?:(₦|ngn|naira|\$|usdc|usd)\s*)?(\d[\d,]*(?:\.\d+)?k?)(?:\s*(ngn|naira|usdc|usd))?/i.exec(text);
    if (!m) return null;
    const explicit = m[1] || m[3] || '';
    const hint = explicit || defaultCur || 'NGN';
    const parsed = parseAmtToken(m[2], hint);
    if (parsed.ok) parsed.explicitCur = explicit ? parsed.cur : null;
    return parsed;
  }

  /* Hard security rule: AI never collects BVN, card PINs or bank credentials in chat. */
  function containsSensitiveData(raw) {
    const low = raw.toLowerCase();
    if (/\bbvn\b/.test(low) && /\d{6,}/.test(low)) return 'BVN';
    if (/\b(?:my\s+)?(?:card\s+)?pin\b/.test(low) && /\b\d{4}\b/.test(low)) return 'PIN';
    if (/\b(?:nuban|account\s*number|bank\s*login|bank\s*password|cvv)\b/.test(low) && /\d{3,}/.test(low)) return 'bank or card credentials';
    if (/\b(?:add|set|save|link)\s+(?:my\s+)?bvn\b/.test(low)) return 'BVN';
    if (/\b(?:set|change|my)\s+(?:card\s+)?pin\b/.test(low)) return 'PIN';
    return null;
  }

  function humanRoutineName(cmd, schedule) {
    const low = String(cmd || '').toLowerCase();
    const cad = /every\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday|week)/i.test(schedule || '') ? 'weekly'
      : (/daily|every\s+day/i.test(schedule || '') ? 'daily' : (/month/i.test(schedule || '') ? 'monthly' : 'scheduled'));
    const toM = /@([a-z0-9_]{3,20})/i.exec(cmd);
    if (toM) {
      const cap = toM[1][0].toUpperCase() + toM[1].slice(1);
      return cap + ' ' + cad + ' send';
    }
    const netM = /\b(mtn|airtel|glo|9mobile)\b/i.exec(low);
    if (netM && /\b(airtime|recharge)\b/i.test(low)) return netM[1].toUpperCase() + ' ' + cad + ' airtime';
    if (/\bwithdraw\b/i.test(low)) return cad[0].toUpperCase() + cad.slice(1) + ' bank withdrawal';
    if (/\block\b/i.test(low)) return cad[0].toUpperCase() + cad.slice(1) + ' USDC lock';
    if (/\bbill\b/i.test(low)) return cad[0].toUpperCase() + cad.slice(1) + ' bill payment';
    return cad[0].toUpperCase() + cad.slice(1) + ' routine';
  }

  function run(s, input, now, opts) {
    now = now || Date.now();
    opts = opts || {};
    const requirePin = !!opts.requirePin && !opts.fromRoutine;
    const raw = String(input || '').trim();
    if (!raw) return { reply: 'Ask me to send USDC, withdraw, buy airtime, data or bills, lock USDC, manage your card, claim a redeem code, or schedule a routine.' };
    const low = raw.toLowerCase();

    if (!s.user) return { reply: 'Finish creating your account first, then I can run in-app actions for you.' };

    // 0. Never collect BVN, PINs or bank credentials in chat
    const sens = containsSensitiveData(raw);
    if (sens) {
      return {
        reply: 'I never collect ' + sens + ' in chat. Enter identity, PINs, and bank accounts on the native Profile, Withdraw, or Card screens only.',
        error: true
      };
    }

    // 0.5 Plain factual product story matching full About-page depth (no founder trivia)
    if (/(what is incpay|what'?s incpay|what is this app|tell me about incpay)/.test(low)) {
      return { reply: 'IncPay is an onchain payment app on the Incentiv network that holds no customer funds on its own servers. Your balance lives onchain as real USDC, and naira is displayed as a live view of those same dollars at the official rate of ₦1,580.00 per USDC. From your wallet you can send USDC directly to any @username or 0x wallet address at the exact amount you type, create and claim redeem codes, withdraw USDC to any verified bank with a 60 second live quote and itemized fees, buy airtime, fixed data bundles and utility bills in naira, lock USDC for 30 or 90 days, use virtual and physical IncPay cards, and automate scheduled routines. To add funds you never buy from the app: you enter your naira amount, see the live tier-quoted USDC you will receive with zero fee and no confirm press, and transfer naira from your banking app to your virtual account where escrow releases your USDC automatically.' };
    }
    if (/(how (does|do) (withdraw|buy|fees?|rates?)|fee model|fee schedule|what are the fees|explain fees|explain rate|stamp duty|vat\b)/.test(low)) {
      return { reply: 'Every corridor transaction uses one live quoted rate based on the official rate of ₦1,580.00 per USDC adjusted by the amount tier spread. For withdrawals, the quoted rate is the official rate minus the tier spread, and every fee comes off your balance rather than the bank payout: Onchain fee is ₦41.08 / 0.026 USDC, Bank transfer fee is ₦10.00 / 0.006329 USDC, VAT is 7.5% of the Bank transfer fee only at ₦0.75 / 0.000475 USDC, and Stamp duty is ₦50.00 / 0.031646 USDC on withdrawals of ₦10,000 or more. Buying USDC with naira mirrors the rule using the official rate plus the tier spread. After 100 transactions, 50% fee cashback unlocks automatically on the Bank transfer fee, VAT, and onchain fee.' };
    }
    if (/(what can (i|you) (do|use)|what does incpay do|what can this app do|what can i do|features)/.test(low)) {
      return { reply: 'IncPay handles your in-app actions directly from your onchain USDC balance:\n' +
        '\u2022 Send USDC directly wallet to wallet to any @username or 0x wallet address.\n' +
        '\u2022 Create and claim redeem codes, or receive straight to your @username or 0x wallet address.\n' +
        '\u2022 Withdraw USDC to any verified bank with a 60 second live quote and itemized fees.\n' +
        '\u2022 Buy airtime, fixed data bundles, and pay electricity, cable TV, and internet bills in naira.\n' +
        '\u2022 Lock USDC for 30 or 90 days, manage virtual and physical cards, and schedule routines.\n' +
        '\u2022 Ask me in plain sentences to prepare any of these in-app actions for you.' };
    }

    // 1. User memory / greeting / help
    if (/^(hi|hello|hey|who am i|what do you know about me)$/.test(low)) {
      const b = C.bal(s), t = C.tier(s), bkCount = (s.banks || []).length, left = C.leftToday(s, now);
      return {
        reply: 'Hello ' + s.user.name + ', you are signed in as @' + s.user.username + '. Your current onchain balance is ' + M.ngn(b) + ' (' + M.usd(b) + ') on Tier ' + t.n + ', with ' + M.ngn(left) + ' left on your daily withdrawal limit and ' + bkCount + ' verified bank' + (bkCount === 1 ? '' : 's') + ' linked. Tell me what in-app action you want to prepare, or type "help" to see examples.'
      };
    }
    if (/^(help|what can you do|commands|\?)$/.test(low)) {
      return {
        reply: 'I can prepare and run your in-app actions:\n' +
          '\u2022 Send USDC: try "send 10 to @0xleetv" or "send 2.5 usdc to @ada".\n' +
          '\u2022 Redeem codes: try "make redeem code 5 usdc" or "claim IP-...".\n' +
          '\u2022 Bank withdrawals (USDC): try "withdraw 20" to open a 60 second live quote.\n' +
          '\u2022 Buy airtime, data bundles or bills (naira): try "buy airtime glo to 08152436785 500 naira" or "buy mtn 1gb data".\n' +
          '\u2022 Locks and cards: try "lock 50 usdc for 30 days" or "create card".\n' +
          '\u2022 Routines: try "create a routine to send 50 to @sinzu every tuesday" or "save routine payday: lock 10 usdc for 30 days".\n' +
          '\u2022 Account info: ask about your "balance", "tier", "cashback", "fees", or "how do I fund".'
      };
    }

    // 2. Stored & natural-language scheduled routines (automate / repeat / create routine / every-X)
    let m = /^(?:save|add|create)\s+routine\s+([a-z0-9_-]{2,24})\s*(?::|as|=)\s*(.+)$/i.exec(raw);
    if (m) {
      const name = m[1].toLowerCase(), cmd = m[2].trim();
      if (/^(?:save|add|create|delete|remove|run)\s+routine/i.test(cmd)) {
        return { reply: 'A saved routine needs to store a real in-app action such as a send, airtime recharge, bill payment, withdrawal, or lock.' };
      }
      if (requirePin) {
        return {
          reply: 'Confirm saving routine "' + name + '" (' + cmd + ') with your transfer code in the pop-up.',
          action: 'confirm-routine',
          pendingRoutine: { name, cmd, schedule: 'Scheduled' }
        };
      }
      s.routines[name] = { cmd, schedule: 'On demand', paused: false, createdAt: now };
      return { reply: 'I saved your routine "' + name + '" to run "' + cmd + '". Check it under Profile > Saved AI Routines where you can pause, edit, or delete it.', action: 'routine-saved' };
    }
    // Natural phrasing: "create a routine to...", "automate...", "repeat...", or "... every tuesday"
    let nm = /(?:create|set\s*up|make|schedule|add)\s+(?:a\s+)?routine\s+(?:to\s+)?(.+)/i.exec(raw)
      || /^(?:automate|repeat)\s+(?:this\s+)?(?:transfer\s+to\s+|sending\s+to\s+|to\s+)?(.+)/i.exec(raw)
      || (/^(.+\bevery\s+(?:day|daily|week|weekly|month|monthly|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b.*)$/i.exec(raw));
    if (nm) {
      const fullAction = nm[1].trim();
      const schedM = /\b(every\s+(?:day|daily|week|weekly|month|monthly|monday|tuesday|wednesday|thursday|friday|saturday|sunday)[^.,;]*)$/i.exec(fullAction);
      const schedule = schedM ? schedM[1].trim() : 'Scheduled';
      const cmd = schedM ? fullAction.slice(0, schedM.index).trim() : fullAction;
      let name = humanRoutineName(cmd, schedule), nIdx = 2;
      while (s.routines[name]) { name = humanRoutineName(cmd, schedule) + ' ' + (nIdx++); }
      if (requirePin) {
        return {
          reply: 'I prepared the scheduled routine "' + name + '" (' + cmd + ', ' + schedule + '). Confirm it with your transfer code in the pop-up to save it.',
          action: 'confirm-routine',
          pendingRoutine: { name, cmd, schedule }
        };
      }
      s.routines[name] = { cmd, schedule, paused: false, createdAt: now };
      return {
        reply: 'Saved routine "' + name + '": "' + cmd + '" (' + schedule + '). Nothing was sent right now. Check it under Profile > Saved AI Routines where you can pause, edit, or delete it.',
        action: 'routine-saved'
      };
    }
    m = /^(?:delete|remove)\s+routine\s+([a-z0-9_-]{2,24})$/i.exec(raw);
    if (m) {
      const name = m[1].toLowerCase();
      if (!s.routines[name]) return { reply: 'I could not find a saved routine named "' + name + '". Say "routines" to see the routines currently saved on your account.' };
      delete s.routines[name];
      return { reply: 'I deleted the saved routine "' + name + '" from your account. You can create a new routine whenever you need one.', action: 'routine-deleted' };
    }
    m = /^(pause|resume)\s+routine\s+([a-z0-9_-]{2,24})$/i.exec(raw);
    if (m) {
      const name = m[2].toLowerCase();
      if (!s.routines[name]) return { reply: 'No saved routine named "' + name + '".' };
      s.routines[name].paused = m[1].toLowerCase() === 'pause';
      return { reply: (s.routines[name].paused ? 'Paused routine "' + name + '". It will not run until you resume it.' : 'Resumed routine "' + name + '". It runs on its schedule again.'), action: (s.routines[name].paused ? 'routine-paused' : 'routine-resumed') };
    }
    if (/^(?:list\s+)?routines$/i.test(low)) {
      const names = Object.keys(s.routines);
      if (!names.length) return { reply: 'You do not have any saved routines yet. Try "create a routine to send 50 to @sinzu every tuesday" or "save routine savings: lock 50 usdc for 30 days".' };
      return { reply: 'Here are the routines saved on your account:\n' + names.map(k => '\u2022 ' + k + ': ' + s.routines[k].cmd + (s.routines[k].schedule ? ' (' + s.routines[k].schedule + ')' : '')).join('\n') + '\nSay "run" followed by the routine name to trigger any of them.' };
    }
    m = /^(?:run|do|execute)\s+(?:routine\s+)?([a-z0-9_-]{2,24})$/i.exec(raw);
    if (m && s.routines[m[1].toLowerCase()]) {
      const name = m[1].toLowerCase();
      const res = run(s, s.routines[name].cmd, now, { fromRoutine: true });
      res.reply = 'Running routine "' + name + '": ' + res.reply;
      return res;
    }
    if (s.routines[low]) {
      const res = run(s, s.routines[low].cmd, now, { fromRoutine: true });
      res.reply = 'Running routine "' + low + '": ' + res.reply;
      return res;
    }

    try {
      // 3. Balance / Tier / Cashback
      if (/\b(balance|how much|wallet|summary)\b/.test(low) && !/\b(send|withdraw|lock|fund|airtime|card)\b/.test(low)) {
        const b = C.bal(s), t = C.tier(s), left = C.leftToday(s, now);
        return {
          reply: 'Your current onchain balance is ' + M.ngn(b) + ' (' + M.usd(b) + '), calculated at the official rate of ₦1,580.00 per USDC. You are on Tier ' + t.n + ' with ' + M.ngn(left) + ' remaining out of your ' + M.ngn(M.naira(t.limitNaira)) + ' daily limit. ' +
            (C.cashbackOn(s) ? 'Your 50% fee cashback is active and has returned ' + M.ngn(s.cashback) + ' so far.' : 'You have completed ' + s.stats.tx + ' of ' + C.CASHBACK_AFTER + ' transactions toward unlocking automatic 50% fee cashback.')
        };
      }
      if (/\b(tier|limit|cashback)\b/.test(low) && !/\bcard\b/.test(low)) {
        const t = C.tier(s), left = C.leftToday(s, now), wds = s.stats.withdrawals || 0;
        const nxt = t.n === 1 ? 'Tier 2 (₦250,000 daily withdrawal limit) unlocks at 30 withdrawals and you are currently at ' + wds + ' of 30.' : t.n === 2 ? 'Tier 3 (₦500,000 daily withdrawal limit) unlocks at 100 withdrawals and you are currently at ' + wds + ' of 100.' : 'You have reached the highest tier.';
        return {
          reply: 'You are on Tier ' + t.n + ' with a daily withdrawal limit of ' + M.ngn(M.naira(t.limitNaira)) + ' and ' + M.ngn(left) + ' remaining today. Direct USDC sends carry no daily limit. ' + nxt + ' ' +
            (C.cashbackOn(s) ? 'Automatic 50% fee cashback is active on your account (' + M.ngn(s.cashback) + ' returned so far) covering Bank transfer fee, VAT, and onchain fee.' : 'Automatic 50% fee cashback unlocks after your 100th transaction; you have completed ' + s.stats.tx + ' of ' + C.CASHBACK_AFTER + ' transactions so far.')
        };
      }

      // 4. Claim
      if (/^(?:claim|redeem)\s+/i.test(raw) || /\b(?:IPC|IPID|IP)-[0-9A-Za-z]/i.test(raw)) {
        const res = C.claim(s, raw, now);
        if (res.kind === 'contact') return { reply: 'I added @' + res.contact.username + ' (' + res.contact.name + ') to your IncPay contacts so you can send to them directly in one tap.', action: 'claimed' };
        return { reply: 'I claimed ' + C.amountText(res.entry.atoms, res.entry.unit) + ' (' + res.entry.title + ') into your wallet. Your updated balance is ' + M.ngn(C.bal(s)) + ' (' + M.usd(C.bal(s)) + ').', action: 'claimed', data: res.entry };
      }

      // 5. Make redeem code
      if (/\b(?:make|create|generate)\s+(?:redeem|transfer)?\s*code\b/i.test(low)) {
        const p = extractAmount(raw, 'USDC');
        if (!p) return { reply: 'Tell me the USDC amount you want to load into the redeem code, for example "make redeem code 5 usdc".' };
        if (!p.ok) return { reply: p.error };
        const e = C.makeCode(s, { atoms: p.atoms, unit: 'USDC' }, now);
        return { reply: 'Your redeem code for ' + M.usd(e.atoms) + ' is ready:\n' + e.token + '\nI saved it to your Activity history so you can copy and share it whenever you like. The first person to claim it receives the exact amount.', action: 'code', data: e };
      }

      // 6. Send by username -> USDC ONLY (item 16 & 17: bare digits = USDC; naira fund sends refused; balance checked)
      if (/^(?:send|pay|transfer)\b/i.test(low)) {
        const toM = /(?:to\s+)?(@[a-z0-9_]{3,20})\b/i.exec(raw) || /\bto\s+([a-z0-9_]{3,20})\b/i.exec(raw);
        if (!toM) return { reply: 'Include the recipient username so I know where to send, for example "send 10 to @0xleetv" or "send 2.5 usdc to @ada".' };
        const handle = toM[1].replace(/^@/, '').toLowerCase();
        const withoutTo = raw.replace(toM[0], ' ');
        const p = extractAmount(withoutTo, 'USDC');
        if (!p) return { reply: 'Include the USDC amount you want to send to @' + handle + ', for example "send 10 to @' + handle + '".' };
        if (!p.ok) return { reply: p.error };
        if (p.explicitCur === 'NGN') {
          return {
            reply: 'Fund sends are USDC only, never naira. A naira claim code removes USDC at today\u2019s rate, and if the rate drops before it is claimed the receiver would get the wrong value. Type the amount in USDC instead, such as "send 10 usdc to @' + handle + '". Naira stays supported for airtime, bills, and bank withdrawals.',
            error: true
          };
        }
        const resolved = C.resolve(s, handle, now);
        const need = p.atoms + C.GAS;
        if (C.bal(s) < need) {
          return {
            reply: 'Your balance is not up to sending ' + M.usd(p.atoms) + ' plus the ' + M.usd(C.GAS) + ' onchain fee. You need ' + M.usd(need) + ' and your current balance is ' + M.usd(C.bal(s)) + '.',
            error: true
          };
        }
        const memoM = /\b(?:for|memo)\s+(.+)$/i.exec(withoutTo);
        const memo = memoM ? memoM[1].trim().slice(0, 60) : '';
        return {
          reply: 'I prepared a direct onchain transfer of ' + M.usd(p.atoms) + ' to ' + resolved.name + ' (@' + resolved.username + ') plus the ' + M.usd(C.GAS) + ' onchain fee. Review the details and enter your transfer code in the confirmation sheet to complete it.',
          action: 'confirm-send',
          pendingSend: { to: resolved, atoms: p.atoms, unit: 'USDC', memo }
        };
      }

      // 7. Withdraw -> USDC only, live 60s quote (section 2 & 4)
      if (/^(?:withdraw|cash\s*out)\b/i.test(low)) {
        const p = extractAmount(raw, 'USDC');
        if (!p) return { reply: 'Tell me the USDC amount you want to withdraw to your bank, for example "withdraw 20".' };
        if (!p.ok) return { reply: p.error };
        const q = p.explicitCur === 'NGN'
          ? C.quoteWithdraw(s, p.minor, now, null, 'NGN')
          : C.quoteWithdraw(s, p.minor, now, null, 'USDC');
        const rateStr = '\u20a6' + M.minorToString(BigInt(q.effectiveRateKobo), 2, false) + ' / USDC';
        const payoutStr = '\u20a6' + M.minorToString(BigInt(q.receiveKobo), 2, false);
        const totalStr = M.minorToString(BigInt(q.totalMicro), 6, true) + ' USDC / \u20a6' + M.minorToString(BigInt(q.totalKobo), 2, false);
        return {
          reply: 'Your 60 second withdrawal quote is ready for ' + payoutStr + ' to ' + q.bank.bank + ' at the quoted rate of ' + rateStr + '. The total debit from your balance including all itemized fees is ' + totalStr + '. Review every line and confirm with your transfer code in the Withdraw sheet.',
          action: 'confirm-withdraw',
          pendingWithdraw: q
        };
      }

      // 8. Funding guide ONLY: AI never funds (funding comes from the user's own bank)
      if (/\b(?:fund|deposit|top\s*up|add\s+money)\b/i.test(low)) {
        if (s.va && !s.va.closed) {
          const statusLine = s.va.active
            ? 'Your virtual account is active, so any transfer you send from your bank will update your balance once the credit lands.'
            : 'Your virtual account is pending activation. Send ₦50 from one of your BVN verified linked banks first to activate it.';
          return {
            reply: 'I cannot fund your wallet directly because funding always comes from your own bank. Send a transfer to your virtual account details below:\n' +
              '\u2022 Account number: ' + s.va.number + '\n' +
              '\u2022 Bank: ' + s.va.bank + '\n' +
              '\u2022 Account name: ' + s.va.name + '\n' +
              statusLine + ' Once the deposit arrives, your balance updates automatically.',
            action: 'guide-fund'
          };
        }
        return {
          reply: 'I cannot fund your wallet directly because funding always comes from your own bank. Open Receive and then Virtual account to issue your personal account number, then transfer from one of your BVN verified banks. Once the credit lands, your balance updates automatically.',
          action: 'guide-fund'
        };
      }

      // 9. Lock (USDC only)
      if (/^(?:lock|stake|save)\b/i.test(low)) {
        const daysM = /\b(30|90)\s*(?:d|day|days)?\b/i.exec(raw);
        const days = daysM ? parseInt(daysM[1], 10) : (/\b3\s*month/i.test(low) ? 90 : 30);
        const withoutDays = daysM ? raw.replace(daysM[0], ' ') : raw;
        const p = extractAmount(withoutDays, 'USDC');
        if (!p) return { reply: 'Tell me how much USDC you want to lock and whether you prefer 30 or 90 days, for example "lock 50 usdc for 30 days".' };
        if (!p.ok) return { reply: p.error };
        const L = C.lock(s, { atoms: p.atoms, unit: 'USDC', days }, now);
        return { reply: 'I locked ' + M.usd(L.atoms) + ' for ' + L.days + ' days at ' + L.apr + '% APR. Your estimated reward at maturity is ' + M.usd(L.reward) + ', and you can claim it in app under Services once the lock matures.', action: 'locked', data: L };
      }

      // 10. Airtime (buy = naira by intent; strips phone number FIRST; requires quote + PIN in chat)
      if (/\b(?:airtime|recharge)\b/i.test(low)) {
        const netM = /\b(mtn|airtel|glo|9mobile)\b/i.exec(low);
        const net = netM ? C.NETWORKS.find(n => n.toLowerCase() === netM[1]) : 'MTN';
        const phoneM = /\b(0[789][01]\d{8})\b/.exec(raw);
        const phone = phoneM ? phoneM[1] : (s.user.phone || '');
        const withoutPhone = phoneM ? raw.replace(phoneM[0], ' ') : raw;
        const p = extractAmount(withoutPhone, 'NGN');
        if (!p) return { reply: 'Tell me the naira amount you want to recharge, for example "buy airtime glo to 08152436785 500 naira".' };
        if (!p.ok) return { reply: p.error };
        if (!phone) return { reply: 'Tell me the mobile number to receive the ' + M.ngn(p.atoms) + ' ' + net + ' airtime.' };
        if (p.cur !== 'NGN') return { reply: 'Airtime is bought in naira from ₦50 to ₦50,000, so try something like "buy airtime glo to 08152436785 500 naira".' };
        if (requirePin) {
          const usdcCost = M.usd(p.atoms + C.GAS);
          return {
            reply: 'Quote ready for ' + M.ngn(p.atoms) + ' ' + net + ' airtime to ' + phone + ' (total debit ' + usdcCost + ' including the ' + M.usd(C.GAS) + ' onchain fee). Review the quote and enter your transfer code to confirm.',
            action: 'confirm-svc',
            pendingSvc: {
              item: net + ' airtime',
              to: phone,
              kobo: p.minor,
              how: 'Your USDC leaves your balance onchain, settles through the corridor at the official rate, and ' + net + ' delivers the airtime to ' + phone + '.',
              run: () => C.airtime(s, { network: net, phone, kobo: p.minor }, Date.now())
            }
          };
        }
        const e = C.airtime(s, { network: net, phone, kobo: p.minor }, now);
        return { reply: 'I completed your ' + M.ngn(e.atoms) + ' ' + net + ' airtime purchase (' + e.sub + ') onchain plus the ' + M.usd(C.GAS) + ' onchain fee. Your updated balance is ' + M.ngn(C.bal(s)) + ' (' + M.usd(C.bal(s)) + ').', action: 'airtime', data: e };
      }

      // 10b. Data bundles (fixed bundles only; never invent a custom size; requires quote + PIN in chat)
      if (/\b(?:data|bundle|gb|mb)\b/i.test(low) && /\b(?:buy|get|purchase|need|want|mtn|airtel|glo|9mobile|data|bundle)\b/i.test(low)) {
        const netM = /\b(mtn|airtel|glo|9mobile)\b/i.exec(low);
        const net = netM ? C.NETWORKS.find(n => n.toLowerCase() === netM[1]) : null;
        const phoneM = /\b(0[789][01]\d{8})\b/.exec(raw);
        const phone = phoneM ? phoneM[1] : (s.user.phone || '');
        const withoutPhone = phoneM ? raw.replace(phoneM[0], ' ') : raw;
        const sizeM = /\b(\d+)\s*gb\b/i.exec(withoutPhone);
        const amt = sizeM ? null : extractAmount(withoutPhone, 'NGN');
        const pool = net ? C.DATA_PLANS.filter(pl => pl.network === net) : C.DATA_PLANS;
        let match = null;
        if (sizeM) {
          const wantSize = sizeM[1] + 'GB';
          match = pool.find(pl => pl.size.toUpperCase() === wantSize);
        } else if (amt && amt.ok) {
          match = pool.find(pl => BigInt(pl.kobo) === amt.minor);
        }
        if (!match) {
          const listStr = pool.map(pl => pl.network + ' ' + pl.size + ' (' + M.ngn(BigInt(pl.kobo) * 500n) + ', ' + pl.days + ' days)').join(', ');
          return {
            reply: 'The data for this particular amount is not available. Data sells in fixed bundles only. Available ' + (net ? net + ' ' : '') + 'bundles: ' + listStr + '.',
            error: true
          };
        }
        if (!phone) return { reply: 'Tell me the phone number to receive the ' + match.network + ' ' + match.size + ' bundle (' + M.ngn(BigInt(match.kobo) * 500n) + ').' };
        const atoms = BigInt(match.kobo) * 500n;
        if (requirePin) {
          return {
            reply: 'Quote ready for ' + match.network + ' ' + match.size + ' data (' + M.ngn(atoms) + ') to ' + phone + ' (total debit ' + M.usd(atoms + C.GAS) + ' including the ' + M.usd(C.GAS) + ' onchain fee). Review the quote and enter your transfer code to confirm.',
            action: 'confirm-svc',
            pendingSvc: {
              item: match.network + ' ' + match.size + ' data \u00b7 ' + match.days + ' days',
              to: phone,
              kobo: BigInt(match.kobo),
              how: 'Your USDC leaves your balance onchain, settles through the corridor at the official rate, and ' + match.network + ' delivers the data bundle to ' + phone + '.',
              run: () => C.data(s, { plan: match.id, phone }, Date.now())
            }
          };
        }
        const e = C.data(s, { plan: match.id, phone }, now);
        return { reply: 'I completed your ' + match.network + ' ' + match.size + ' data purchase to ' + phone + '. Your updated balance is ' + M.ngn(C.bal(s)) + '.', action: 'data', data: e };
      }

      // 10c. Partial buy request (e.g. "buy for 500naira") -> ask for missing pieces, never generic refusal
      if (/^(?:buy|purchase|pay\s+for)\b/i.test(low)) {
        const p = extractAmount(raw, 'NGN');
        if (p && p.ok) {
          return { reply: 'I read ' + M.ngn(p.atoms) + ' for your purchase. Tell me what you want to buy (airtime, a data bundle, or a biller), along with the network and phone or meter number, and I will prepare the live quote.' };
        }
        return { reply: 'Tell me what you want to buy (airtime, a data bundle, or a bill), the naira amount, and the phone or meter number, and I will quote it for you.' };
      }

      // 11. Virtual card
      if (/\bcard\b/i.test(low)) {
        if (/\b(create|new|issue|get)\b/i.test(low)) {
          const c = C.createCard(s, now);
          return { reply: 'I created your free global virtual card ending in ' + c.pan.slice(-4) + ' (expires ' + c.exp + '). It has no per charge limit by default, and you can set a limit, fund it, or block it from here or under Services.', action: 'card' };
        }
        if (/\b(unblock|unfreeze|resume)\b/i.test(low)) { C.blockCard(s, false); return { reply: 'Your virtual card is now unblocked and ready for new charges again.', action: 'card' }; }
        if (/\b(block|freeze|lock)\b/i.test(low)) { C.blockCard(s, true); return { reply: 'I blocked your virtual card so every new charge will be declined until you unblock it.', action: 'card' }; }
        if (/\b(delete|cancel|remove|destroy)\b/i.test(low) && !/\blimit\b/i.test(low)) { C.deleteCard(s); return { reply: 'I permanently deleted your virtual card from this account. You can issue a fresh virtual card for free whenever you need one.', action: 'card' }; }
        if (/\blimit\b/i.test(low)) {
          if (/\b(none|no|clear|remove|unlimited|off)\b/i.test(low)) { C.setCardLimit(s, null); return { reply: 'I removed the per charge limit on your virtual card, so it now has no per transaction cap.', action: 'card' }; }
          const p = extractAmount(raw, 'NGN');
          if (!p) return { reply: 'Tell me the per charge limit you want to set on your virtual card, for example "card limit 5000" or "remove card limit".' };
          if (!p.ok) return { reply: p.error };
          C.setCardLimit(s, p.atoms);
          return { reply: 'I updated your virtual card per charge limit to ' + M.ngn(p.atoms) + '. Any single charge above that amount will be declined automatically.', action: 'card' };
        }
        if (!s.card) return { reply: 'You do not have a virtual card yet. Say "create card" and I will issue a free global virtual card for you right away.' };
        return { reply: 'Your virtual card ending in ' + s.card.pan.slice(-4) + ' is currently ' + (s.card.blocked ? 'blocked' : (s.card.frozen ? 'frozen' : 'active')) + ', drawing directly from your onchain USDC balance with ' + (s.card.limit ? 'a ' + M.ngn(s.card.limit) + ' per charge limit' : 'no per charge limit') + '.' };
      }

      // 12. Two-way Corridor engine status
      if (/\b(corridor|pool|rebalance|escrow)\b/i.test(low)) {
        const e = s.engine;
        return { reply: 'The transparent escrow corridor currently holds ' + M.ngn(e.ngn) + ' (' + C.pct(e.ngn, e.start) + ' of its starting level) on the naira side and ' + M.usd(e.usdc) + ' on the USDC side at equal value. So far it has processed ' + e.payouts + ' payouts, ' + (e.inflows || 0) + ' inflows, and ' + e.rebalances + ' rebalances.' };
      }

      // 13. Non-finance guardrail
      return {
        reply: 'I only handle in-wallet IncPay actions and account questions, including direct sends, transfer codes, claiming, bank withdrawals, savings locks, airtime, virtual cards, fees, rates, funding guidance, and saved routines. Type "help" and I will show you examples.'
      };
    } catch (err) {
      if (err && err.user) return { reply: err.message, error: true };
      return { reply: 'Something went wrong running that action.', error: true };
    }
  }

  const api = { run, containsSensitiveData };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.AI = api;
})(typeof window !== 'undefined' ? window : globalThis);
