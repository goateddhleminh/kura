import nodemailer from "nodemailer";
import type { ServerConfig } from "../config.js";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  sentAt: string;
}

export interface EmailAdapter {
  sendLoginAlert(params: {
    to: string;
    deviceName: string;
    platform: string;
    deviceType: string;
    timestamp: Date;
  }): Promise<void>;
  getMockOutbox(): EmailMessage[];
  clearMockOutbox(): void;
}

export function createEmailAdapter(config: ServerConfig): EmailAdapter {
  const mockOutbox: EmailMessage[] = [];
  const transporter =
    config.emailMode === "smtp"
      ? nodemailer.createTransport({
          host: config.smtpHost,
          port: config.smtpPort,
          secure: false,
        })
      : null;

  return {
    async sendLoginAlert(params) {
      const subject = "New VaultKey Sign-In Detected";
      const text = [
        "A new sign-in to your VaultKey account was detected.",
        `Device: ${params.deviceName} (${params.deviceType} / ${params.platform})`,
        `Time (UTC): ${params.timestamp.toISOString()}`,
        "If this was not you, revoke the session immediately from Settings -> Sessions and change your master password.",
      ].join("\n");

      if (config.emailMode === "mock" || !transporter) {
        mockOutbox.push({
          to: params.to,
          subject,
          text,
          sentAt: new Date().toISOString(),
        });
        return;
      }

      await transporter.sendMail({
        from: config.smtpFrom,
        to: params.to,
        subject,
        text,
      });
    },
    getMockOutbox() {
      return [...mockOutbox];
    },
    clearMockOutbox() {
      mockOutbox.length = 0;
    },
  };
}
