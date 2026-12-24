"use strict";

const { EmailProvider } = require("./providers/email");
const { TelegramProvider } = require("./providers/telegram");
const { DiscordProvider } = require("./providers/discord");
const { SlackProvider } = require("./providers/slack");
const { WebhookProvider } = require("./providers/webhook");
const { PushoverProvider } = require("./providers/pushover");
const { GotifyProvider } = require("./providers/gotify");
const { NtfyProvider } = require("./providers/ntfy");
const { TeamsProvider } = require("./providers/teams");
const { SignalProvider } = require("./providers/signal");
const { PagerDutyProvider } = require("./providers/pagerduty");
const { TwilioProvider } = require("./providers/twilio");
const { MatrixProvider } = require("./providers/matrix");
const { GoogleChatProvider } = require("./providers/googlechat");
const { AppriseProvider } = require("./providers/apprise");

const PROVIDERS = {
  email: EmailProvider,
  telegram: TelegramProvider,
  discord: DiscordProvider,
  slack: SlackProvider,
  webhook: WebhookProvider,
  pushover: PushoverProvider,
  gotify: GotifyProvider,
  ntfy: NtfyProvider,
  teams: TeamsProvider,
  signal: SignalProvider,
  pagerduty: PagerDutyProvider,
  twilio: TwilioProvider,
  matrix: MatrixProvider,
  googlechat: GoogleChatProvider,
  apprise: AppriseProvider,
};

const EVENT_MAP = {
  bypass_activate: "on_bypass_activate",
  bypass_deactivate: "on_bypass_deactivate",
  error: "on_error",
  feed_stale: "on_feed_stale",
  update: null, // every active channel
};

class NotificationManager {
  constructor(db) {
    this.db = db;
    this.lastSent = {};
    this.throttleMs = 120000;
  }

  static getProviderTypes() {
    return Object.keys(PROVIDERS).map((type) => ({
      type,
      name: PROVIDERS[type].displayName,
      icon: PROVIDERS[type].icon,
      configFields: PROVIDERS[type].configFields,
    }));
  }

  async send(event, data) {
    const notifications = (await this.db.getNotifications()).filter((n) => n.enabled);
    const column = EVENT_MAP[event];
    if (column === undefined) return 0;
    let sent = 0;

    const now = Date.now();

    for (const notif of notifications) {
      if (column && !notif[column]) continue;

      const throttleKey = `${notif.id}:${event}`;
      if (this.lastSent[throttleKey] && now - this.lastSent[throttleKey] < this.throttleMs) {
        continue;
      }

      const ProviderClass = PROVIDERS[notif.type];
      if (!ProviderClass) continue;

      try {
        const provider = new ProviderClass(notif.config);
        await provider.send(data);
        this.lastSent[throttleKey] = now;
        sent++;
        await this.db.addLog("notification", `Notificación ${notif.type} enviada: ${notif.name}`, {
          event,
          provider: notif.type,
        });
      } catch (err) {
        await this.db.addLog("error", `Notificación ${notif.type} fallida: ${err.message}`, {
          provider: notif.type,
          name: notif.name,
        });
      }
    }

    return sent;
  }

  async test(type, config) {
    const ProviderClass = PROVIDERS[type];
    if (!ProviderClass) throw new Error(`Tipo de notificación desconocido: ${type}`);
    const provider = new ProviderClass(config);
    return provider.send({
      title: "[CFB] Notificación de prueba",
      message: "Si recibes esto, la notificación está configurada correctamente.",
      domains: ["example.com"],
      reason: "test",
    });
  }
}

module.exports = { NotificationManager };
