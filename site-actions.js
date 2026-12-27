import { IncPayBridge } from "./incpay-bridge.js";

class SiteActions {
  static registerActions(actions) {
    actions.register({
      name: "read_balance",
      description: "Read the visitor's current IncPay demo wallet balance (USDC and NGN equivalent), daily limit remaining, active card count, and active savings lock count. Call this before answering any balance question.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false
      },
      execute: () => IncPayBridge.readBalance()
    });

    actions.register({
      name: "send_to_username",
      description: "Send demo USDC to an @username in the IncPay demo. Working demo only — no real funds move. The browser asks the visitor to confirm before executing.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["username", "amount_usdc"],
        properties: {
          username: {
            type: "string",
            minLength: 2,
            maxLength: 32,
            description: "Recipient @username (with or without leading @)."
          },
          amount_usdc: {
            type: "number",
            minimum: 0.01,
            description: "Amount of demo USDC to send."
          },
          memo: {
            type: "string",
            maxLength: 120,
            description: "Optional short note."
          }
        }
      },
      execute: (args) => IncPayBridge.sendToUsername(args)
    });

    actions.register({
      name: "airtime_topup",
      description: "Purchase a demo mobile airtime top-up (MTN, Airtel, Glo, or 9mobile) in NGN from the IncPay demo balance. Working demo only — no real funds move. The browser asks the visitor to confirm before executing.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["network", "phone", "amount_ngn"],
        properties: {
          network: {
            type: "string",
            enum: ["MTN", "AIRTEL", "GLO", "9MOBILE"],
            description: "Mobile network operator."
          },
          phone: {
            type: "string",
            minLength: 10,
            maxLength: 15,
            description: "Recipient phone number."
          },
          amount_ngn: {
            type: "number",
            minimum: 50,
            description: "Airtime amount in NGN."
          }
        }
      },
      execute: (args) => IncPayBridge.airtimeTopup(args)
    });

    actions.register({
      name: "create_demo_card",
      description: "Create a demo global virtual card in the IncPay demo. Working demo only — no real card is issued. The browser asks the visitor to confirm before executing.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false
      },
      execute: () => IncPayBridge.createDemoCard()
    });

    actions.register({
      name: "create_savings_lock",
      description: "Lock demo USDC for 30, 90, or 180 days in the IncPay demo. Working demo only — no real funds move. The browser asks the visitor to confirm before executing.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["amount_usdc", "days"],
        properties: {
          amount_usdc: {
            type: "number",
            minimum: 0.01,
            description: "Amount of demo USDC to lock."
          },
          days: {
            type: "integer",
            enum: [30, 90, 180],
            description: "Lock duration in days (30, 90, or 180)."
          }
        }
      },
      execute: (args) => IncPayBridge.createSavingsLock(args)
    });

    actions.register({
      name: "fund_demo_balance",
      description: "Add demo USDC to the IncPay demo balance as a simulated on-chain deposit. Funding carries no limit and no confirmation in IncPay. Working demo only — no real funds move.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["amount_usdc"],
        properties: {
          amount_usdc: {
            type: "number",
            minimum: 0.01,
            maximum: 10000,
            description: "Amount of demo USDC to add to the demo balance."
          }
        }
      },
      execute: (args) => IncPayBridge.fundDemoBalance(args)
    });

    actions.register({
      name: "list_saved_routines",
      description: "List the visitor's saved automated routines in the IncPay demo.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false
      },
      execute: () => IncPayBridge.listSavedRoutines()
    });

    actions.register({
      name: "get_funding_guide",
      description: "Show the step-by-step deposit and virtual account guide for the IncPay demo.",
      effect: "read",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false
      },
      execute: () => IncPayBridge.getFundingGuide()
    });
  }
}

export const registerActions = SiteActions.registerActions;
