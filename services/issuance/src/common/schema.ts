import {
  createOutboxEventsTable,
  createProcessedEventsTable,
} from "@skillpass/contracts";
import {
  certificateEvents,
  certificates,
  correctionIntents,
} from "../modules/certificates/schema.js";
import { issuanceJobs } from "../modules/jobs/schema.js";

export const outboxEvents = createOutboxEventsTable();
export const processedEvents = createProcessedEventsTable();

export const issuanceSchema = {
  certificates,
  certificateEvents,
  correctionIntents,
  issuanceJobs,
  outboxEvents,
  processedEvents,
};

export {
  certificates,
  certificateEvents,
  correctionIntents,
  issuanceJobs,
};
