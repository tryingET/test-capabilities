import type { MutationReceipt } from "../receipt-store.js";
import type { RunContext } from "../run-context.js";
import type { DoctorCheck } from "./types.js";

/** A warning is not permission to retry. Keep observed locks visible even on a partial scan. */
export async function checkReceiptStore(
  context: RunContext,
  invalidConfig: boolean,
): Promise<DoctorCheck> {
  const check = { id: "runtime.receipts", label: "Mutation receipt store", required: false };
  if (invalidConfig) {
    return {
      ...check,
      status: "warn",
      detail:
        "Store not inspected: fix --config (config.shape) before checking unresolved mutations",
    };
  }

  const settings = context.config.receipts;
  let complete = true;
  let inDoubt: MutationReceipt[] = [];
  try {
    inDoubt = await context.receiptStore.list({ inDoubt: true }, () => {
      complete = false;
    });
  } catch {
    complete = false;
  }

  const notes: string[] = [];
  const first = inDoubt[0];
  if (!complete) {
    notes.push(
      "Inspection incomplete: check the directory, permissions, symlinks and receipt JSON",
    );
  }
  if (first) {
    notes.push(
      `${complete ? "" : "At least "}${inDoubt.length} receipt(s) still in doubt; the first is ${first.receipt_id} (${first.outcome}) on ${first.subject}`,
    );
    notes.push("Inspect the subject before any decision");
  } else if (complete) {
    notes.push(`0 receipts in doubt${settings.ephemeral ? "; declared ephemeral" : ""}`);
  }
  if (!complete || first) notes.push("Do not retry an uncertain act");
  if (complete && first) {
    notes.push(
      `Only an operator may authorize --supersede-receipt ${first.receipt_id} where supported`,
    );
  }
  const refused = settings.ephemeralDetected !== undefined && !settings.ephemeral;
  if (refused) {
    notes.push(
      `${settings.ephemeralDetected}, so a mutating operation refuses with mutation_receipts_ephemeral`,
    );
    if (complete && !first)
      notes.push("Check store durability before accepting an ephemeral store");
  }
  const clean = complete && !first && !refused;

  return {
    ...check,
    status: clean ? "pass" : "warn",
    detail: `${settings.dir} (${settings.source}): ${notes.join(". ")}`,
    data: {
      dir: settings.dir,
      source: settings.source,
      ephemeralAccepted: settings.ephemeral,
      ephemeralDetected: settings.ephemeralDetected ?? null,
      ...(complete ? { inDoubt: inDoubt.length } : { complete: false }),
      receipts: inDoubt.map(({ receipt_id, outcome, subject }) => ({
        receipt_id,
        outcome,
        subject,
      })),
    },
  };
}
