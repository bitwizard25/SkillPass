import {
  createOutboxEventsTable,
  createProcessedEventsTable,
} from "@skillpass/contracts";
import { verifiedCertificates } from "../modules/certificates/schema.js";
import {
  partnerApiKeys,
  partnerCertLookups,
} from "../modules/partners/schema.js";

export const outboxEvents = createOutboxEventsTable();
export const processedEvents = createProcessedEventsTable();

export const verificationSchema = {
  verifiedCertificates,
  partnerApiKeys,
  partnerCertLookups,
  outboxEvents,
  processedEvents,
};

export {
  verifiedCertificates,
  partnerApiKeys,
  partnerCertLookups,
};
