import { IncPayBridge } from "./incpay-bridge.js";

export class AssistantMount {
  static GREETING = "Hi — I'm the IncPay Demo Assistant. This is a working demo with no real funds. I can check your demo balance, prepare a demo send to an @username, buy demo airtime, create a demo virtual card, lock demo savings, top up the demo balance, list saved routines, or show the funding guide.";

  static DIALOGS = {
    send_to_username: {
      title: "Confirm demo USDC send?",
      sentence: "This is a working demo with no real funds. Confirming will deduct demo USDC from your demo balance.",
      confirm: "Send demo USDC",
      decline: "Keep demo balance",
      pin: true
    },
    airtime_topup: {
      title: "Confirm demo airtime top-up?",
      sentence: "This is a working demo with no real funds. Confirming will deduct the demo airtime cost from your demo balance.",
      confirm: "Buy demo airtime",
      decline: "Skip airtime",
      pin: true
    },
    create_demo_card: {
      title: "Create a demo virtual card?",
      sentence: "This is a working demo with no real funds. Confirming will issue a demo virtual card on this session.",
      confirm: "Create demo card",
      decline: "Don't create card",
      pin: true
    },
    create_savings_lock: {
      title: "Confirm demo savings lock?",
      sentence: "This is a working demo with no real funds. Confirming will lock demo USDC for the selected duration.",
      confirm: "Lock demo USDC",
      decline: "Keep unlocked",
      pin: true
    }
  };

  static async start() {
    const status = document.querySelector("#assistant-status");
    const siteBase = new URL("./", import.meta.url).href;
    try {
      const { boot } = await import("./runtime/index.js");
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href
      });
      AssistantMount.engine = booted.engine;
      AssistantMount.defaultReview = booted.engine.onActionConfirm;
      booted.engine.onActionConfirm = AssistantMount.review;
      AssistantMount.defaultConsent = booted.engine.onConsent;
      booted.engine.onConsent = AssistantMount.consent;
      const needsKey = AssistantMount.needsKey(booted.engine);
      if (status) {
        status.textContent = needsKey
          ? "Assistant needs your AI provider key. Add it in AI model settings below (Otari default or OpenRouter)."
          : "Assistant connected to this page.";
      }
      if (!needsKey) {
        AssistantMount.greet();
      }
      return booted.engine;
    } catch (error) {
      if (status) {
        status.textContent = "The assistant could not load. You can still use the IncPay demo directly.";
      }
      console.error("Assistant startup failed", error);
      return null;
    }
  }

  static needsKey(engine) {
    return !engine.mockLLM
      && !engine.publisherFundedLLM
      && (!engine.byokKey || engine.byokKey === "demo");
  }

  static greet() {
    const first = document.querySelector("#ns-msgs .ns-msg.bot");
    if (first) {
      first.textContent = AssistantMount.GREETING;
    }
  }

  static async review(items) {
    let confirmed = false;
    const pageOrigin = new URL(document.URL).origin;
    if (items.length > 1) {
      for (const item of items) {
        if (item.origin === pageOrigin && Object.hasOwn(AssistantMount.DIALOGS, item.action)) {
          throw new Error(`Nothing ran. "${AssistantMount.DIALOGS[item.action].confirm}" needs its own confirmation, so ask the assistant to do that on its own.`);
        }
      }
    }
    const own = items.length === 1 && items[0].origin === pageOrigin;
    if (own && Object.hasOwn(AssistantMount.DIALOGS, items[0].action)) {
      const content = AssistantMount.dialogContent(items[0]);
      if (content.refusal) {
        throw new Error(content.refusal);
      }
      confirmed = await new Promise(AssistantMount.openDialog.bind(null, content));
    } else {
      confirmed = await AssistantMount.defaultReview(items);
    }
    AssistantMount.keepFocusInChat();
    return confirmed;
  }

  static async consent(info) {
    const answer = AssistantMount.defaultConsent(info);
    AssistantMount.focusConsentCard();
    const decision = await answer;
    AssistantMount.keepFocusInChat();
    return decision;
  }

  static focusConsentCard() {
    const cards = document.querySelectorAll("#ns-msgs .ns-consent");
    const card = cards[cards.length - 1];
    const title = card ? card.querySelector(".ns-consent-title") : null;
    if (!title) return;
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", title.textContent);
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest("#agent-app")) return;
    title.tabIndex = -1;
    title.focus();
  }

  static dialogContent(item) {
    let details = {};
    try {
      details = AssistantMount.reviewDetails(item.action, item.arguments) || {};
    } catch (error) {
      console.error("Could not add details to the confirmation dialog", error);
    }
    return {
      ...AssistantMount.DIALOGS[item.action],
      details,
      refusal: details.refusal,
      exact: `${item.action} on ${item.origin} (${item.effect})\n${JSON.stringify(item.arguments, null, 2)}`
    };
  }

  static reviewDetails(action, args) {
    if (action === "send_to_username") {
      const check = IncPayBridge.checkSend(args || {});
      if (!check.ok) return { refusal: check.reason };
      const out = {
        "Mode": check.demo_notice,
        "Recipient": check.recipient,
        "Amount": check.amount_usdc,
        "Demo fee": check.fee_usdc,
        "Total debit": check.total_usdc
      };
      if (check.memo) out["Note"] = check.memo;
      return out;
    }
    if (action === "airtime_topup") {
      const check = IncPayBridge.checkAirtime(args || {});
      if (!check.ok) return { refusal: check.reason };
      return {
        "Mode": check.demo_notice,
        "Network": check.network,
        "Phone": check.phone,
        "Amount": check.amount_ngn,
        "Demo cost": check.cost_usdc
      };
    }
    if (action === "create_demo_card") {
      const check = IncPayBridge.checkCreateDemoCard();
      if (!check.ok) return { refusal: check.reason };
      return {
        "Mode": check.demo_notice,
        "Cardholder": check.cardholder,
        "Type": check.card_type
      };
    }
    if (action === "create_savings_lock") {
      const check = IncPayBridge.checkSavingsLock(args || {});
      if (!check.ok) return { refusal: check.reason };
      return {
        "Mode": check.demo_notice,
        "Lock amount": check.amount_usdc,
        "Duration": `${check.days} days`,
        "Demo fee": check.fee_usdc
      };
    }
    return {};
  }

  static openDialog(content, resolve) {
    const dialog = document.createElement("dialog");
    dialog.className = "assistant-review";
    dialog.setAttribute("aria-labelledby", "assistant-review-title");
    const heading = document.createElement("h2");
    heading.id = "assistant-review-title";
    heading.textContent = content.title;
    heading.tabIndex = -1;
    heading.autofocus = true;
    const sentence = document.createElement("p");
    sentence.textContent = content.sentence;
    dialog.append(heading, sentence);
    const exact = document.createElement("details");
    const exactLabel = document.createElement("summary");
    exactLabel.textContent = "Technical details";
    const exactText = document.createElement("pre");
    exactText.textContent = content.exact;
    exact.append(exactLabel, exactText);
    const entries = Object.entries(content.details);
    if (entries.length) {
      const list = document.createElement("dl");
      for (const [label, value] of entries) {
        const term = document.createElement("dt");
        term.textContent = label;
        const description = document.createElement("dd");
        description.textContent = String(value);
        list.append(term, description);
      }
      dialog.append(list);
    } else {
      exact.open = true;
    }
    const confirmButton = document.createElement("button");
    confirmButton.textContent = content.confirm;
    confirmButton.addEventListener("click", dialog.close.bind(dialog, "confirm"));
    let pinWrap = null;
    if (content.pin) {
      confirmButton.disabled = true;
      pinWrap = document.createElement("div");
      pinWrap.className = "assistant-pin";
      const pinLabel = document.createElement("label");
      pinLabel.textContent = "Enter your PIN to confirm";
      const pinInput = document.createElement("input");
      pinInput.type = "password";
      pinInput.inputMode = "numeric";
      pinInput.maxLength = 4;
      pinInput.autocomplete = "off";
      pinInput.placeholder = "\u2022\u2022\u2022\u2022";
      const pinHint = document.createElement("small");
      pinHint.textContent = "Working demo: type any 4 digits.";
      pinWrap.append(pinLabel, pinInput, pinHint);
      pinInput.addEventListener("input", () => {
        confirmButton.disabled = !/^\d{4}$/.test(pinInput.value);
      });
    }
    const declineButton = document.createElement("button");
    declineButton.className = "assistant-decline";
    declineButton.textContent = content.decline;
    declineButton.addEventListener("click", dialog.close.bind(dialog, "decline"));
    dialog.addEventListener("close", AssistantMount.finishDialog.bind(null, dialog, resolve));
    dialog.append(exact);
    if (pinWrap) {
      dialog.append(pinWrap);
    }
    dialog.append(confirmButton, declineButton);
    document.body.append(dialog);
    dialog.showModal();
    if (pinWrap) {
      pinWrap.querySelector("input")?.focus();
    }
  }

  static finishDialog(dialog, resolve) {
    dialog.remove();
    resolve(dialog.returnValue === "confirm");
  }

  static keepFocusInChat() {
    if (document.activeElement === document.body || document.activeElement === null) {
      document.querySelector("#ns-input")?.focus();
    }
  }
}

if (typeof window !== "undefined") {
  await AssistantMount.start();
}
