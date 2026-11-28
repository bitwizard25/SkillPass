import {
  createOutboxEventsTable,
  createProcessedEventsTable,
} from "@skillpass/contracts";
import { users } from "../modules/auth/schema.js";
import {
  batchApprovals,
  auditLogs,
} from "../modules/approvals/schema.js";
import { batches, batchCandidates } from "../modules/batches/schema.js";
import {
  certificateCancellations,
  corrections,
} from "../modules/corrections/schema.js";
import {
  courseRuleVersions,
  courses,
} from "../modules/courses/schema.js";
import { officerDelegations } from "../modules/delegations/schema.js";

export const outboxEvents = createOutboxEventsTable();
export const processedEvents = createProcessedEventsTable();

export const workflowSchema = {
  users,
  courses,
  courseRuleVersions,
  batches,
  batchCandidates,
  batchApprovals,
  officerDelegations,
  auditLogs,
  corrections,
  certificateCancellations,
  outboxEvents,
  processedEvents,
};

export {
  users,
  courses,
  courseRuleVersions,
  batches,
  batchCandidates,
  batchApprovals,
  officerDelegations,
  auditLogs,
  corrections,
  certificateCancellations,
};
