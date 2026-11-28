import {
  createOutboxEventsTable,
  createProcessedEventsTable,
} from "@skillpass/contracts";
import { certificateDeliveries } from "../modules/deliveries/schema.js";
import { webhookDeliveries } from "../modules/webhooks/schema.js";

export const outboxEvents = createOutboxEventsTable();
export const processedEvents = createProcessedEventsTable();

export const notificationSchema = {
  certificateDeliveries,
  webhookDeliveries,
  outboxEvents,
  processedEvents,
};

export { certificateDeliveries, webhookDeliveries };
