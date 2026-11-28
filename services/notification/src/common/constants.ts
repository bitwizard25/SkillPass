export const DELIVERY_STATUS = {
  PENDING: "PENDING",
  WHATSAPP_ATTEMPTING: "WHATSAPP_ATTEMPTING",
  SMS_ATTEMPTING: "SMS_ATTEMPTING",
  DELIVERED: "DELIVERED",
  DLQ: "DLQ",
} as const;

export type DeliveryStatus =
  (typeof DELIVERY_STATUS)[keyof typeof DELIVERY_STATUS];

export const DELIVERY_CHANNEL = {
  WHATSAPP: "WHATSAPP",
  SMS: "SMS",
} as const;

export type DeliveryChannel =
  (typeof DELIVERY_CHANNEL)[keyof typeof DELIVERY_CHANNEL];

export const WEBHOOK_STATUS = {
  PENDING: "PENDING",
  DELIVERED: "DELIVERED",
  FAILED: "FAILED",
  RETRYING: "RETRYING",
} as const;

export type WebhookStatus =
  (typeof WEBHOOK_STATUS)[keyof typeof WEBHOOK_STATUS];
