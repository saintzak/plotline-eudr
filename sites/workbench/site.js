import { App, BUYER_BRIDGE_URL } from "./script.js";
import { t } from "./i18n.js";

export class AssistantMount {
  static GREETING = "I can inspect the active coffee export lot, focus flagged plots, rebalance excluded plots, consult the evidence and buyer peers, or send the minimal dossier after your confirmation.";

  static DIALOGS = {
    send_dossier: {
      title: "Send minimal EUDR dossier to buyer?",
      sentence: "Only Article 9 geolocation and lot fields leave your browser; farmer rosters and prices remain withheld locally.",
      confirm: "Open Buyer Intake Window",
      decline: "Don't send",
    },
  };

  static async start() {
    const siteBase = new URL("./", import.meta.url).href;
    try {
      const { boot } = await import("./runtime/index.js");
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      AssistantMount.engine = booted.engine;
      AssistantMount.defaultReview = booted.engine.onActionConfirm;
      booted.engine.onActionConfirm = AssistantMount.review;
      AssistantMount.defaultConsent = booted.engine.onConsent;
      booted.engine.onConsent = AssistantMount.consent;
      App.page.setHooks({
        onConsent: AssistantMount.consent,
        onReview: AssistantMount.review,
      });
      const needsKey = AssistantMount.needsKey(booted.engine);
      App.page.setAssistantState(needsKey ? "status_needs_key" : "status_connected");
      if (!needsKey) {
        AssistantMount.greet();
      }
      return booted.engine;
    } catch (error) {
      App.page.setAssistantState("status_error");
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
          throw new Error(`Nothing ran. "${AssistantMount.DIALOGS[item.action].confirm}" needs its own confirmation.`);
        }
      }
    }
    const own = items.length === 1 && items[0].origin === pageOrigin;
    if (own && Object.hasOwn(AssistantMount.DIALOGS, items[0].action)) {
      const content = AssistantMount.dialogContent(items[0]);
      if (content.refusal) {
        throw new Error(content.refusal);
      }
      confirmed = await new Promise((resolve) => AssistantMount.openDialog(items[0], content, resolve));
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
      console.error("Could not build review details", error);
    }
    return {
      ...AssistantMount.DIALOGS[item.action],
      details,
      refusal: details.refusal,
      exact: `${item.action} on ${item.origin} (${item.effect})\n${JSON.stringify(item.arguments || {}, null, 2)}`,
    };
  }

  static reviewDetails(action, args) {
    if (action === "send_dossier") {
      return App.page.getDossierDetails(args || {});
    }
    return {};
  }

  static openDialog(item, content, resolve) {
    const lang = App.page.lang || "en";
    const lotState = App.page.getLot();
    const isSendBlocked = item.action === "send_dossier" && (lotState.risk_refs.length > 0 || lotState.pending_refs.length > 0);
    const dialog = document.createElement("dialog");
    dialog.className = "assistant-review";
    dialog.setAttribute("aria-labelledby", "assistant-review-title");

    const heading = document.createElement("h2");
    heading.id = "assistant-review-title";
    heading.textContent = item.action === "send_dossier" ? t(lang, "review_title") : content.title;
    heading.tabIndex = -1;
    heading.autofocus = true;

    const sentence = document.createElement("p");
    sentence.textContent = item.action === "send_dossier" ? t(lang, "review_sentence") : content.sentence;
    dialog.append(heading, sentence);

    if (isSendBlocked) {
      const warn = document.createElement("p");
      warn.className = "review-blocked-warn";
      warn.textContent = lotState.risk_refs.length > 0
        ? t(lang, "review_blocked_warn", { refs: lotState.risk_refs.join(", ") })
        : t(lang, "review_pending_warn", { refs: lotState.pending_refs.join(", ") });
      dialog.append(warn);
    }

    if (item.action === "send_dossier") {
      const split = document.createElement("div");
      split.className = "review-split";

      const disclosedItems = [
        [t(lang, "field_disclosed_meta"), "lot_id, commodity, hs_code"],
        [t(lang, "field_disclosed_net"), "harvest_window, total_net_kg"],
        [t(lang, "field_disclosed_geo"), "plots_article9_geolocation"],
        [t(lang, "field_disclosed_sha"), "evidence_sha256"],
      ];
      const withheldItems = App.page.getWithheldFieldKeys().map((key) => [t(lang, `field_${key}`), key]);

      const buildCol = (cls, headKey, itemsList) => {
        const col = document.createElement("div");
        col.className = `review-col ${cls}`;
        const h3 = document.createElement("h3");
        h3.textContent = t(lang, headKey);
        const ul = document.createElement("ul");
        for (const [label, key] of itemsList) {
          const li = document.createElement("li");
          li.append(document.createTextNode(`${label} `));
          const keyParts = String(key).split(/,\s*/);
          keyParts.forEach((part, idx) => {
            const code = document.createElement("code");
            code.className = "mono key-cap";
            code.textContent = part;
            if (idx > 0) li.append(document.createTextNode(" "));
            li.append(code);
          });
          ul.append(li);
        }
        col.append(h3, ul);
        return col;
      };

      split.append(
        buildCol("disclosed", "review_disclosed_head", disclosedItems),
        buildCol("withheld", "review_withheld_head", withheldItems),
      );
      dialog.append(split);
    }

    const exact = document.createElement("details");
    const exactLabel = document.createElement("summary");
    exactLabel.textContent = t(lang, "review_tech_details");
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
    confirmButton.className = isSendBlocked ? "secondary" : "accent";
    confirmButton.textContent = item.action === "send_dossier" ? t(lang, "review_confirm") : content.confirm;
    confirmButton.addEventListener("click", () => {
      // Do not open buyer popup when lot is still blocked so zero flagged coords leave the browser.
      if (item.action === "send_dossier" && !isSendBlocked) {
        const popup = window.open(BUYER_BRIDGE_URL, "plotline-buyer-intake", "popup,width=760,height=700");
        App.page.setPendingBuyerPopup(popup);
      }
      dialog.close("confirm");
    });

    const declineButton = document.createElement("button");
    declineButton.className = "assistant-decline";
    declineButton.setAttribute("data-d", "decline");
    declineButton.textContent = item.action === "send_dossier" ? t(lang, "review_decline") : content.decline;
    declineButton.addEventListener("click", () => dialog.close("decline"));

    dialog.addEventListener("close", () => {
      const ok = dialog.returnValue === "confirm";
      dialog.remove();
      resolve(ok);
    });

    dialog.append(exact, confirmButton, declineButton);
    document.body.append(dialog);
    dialog.showModal();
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
