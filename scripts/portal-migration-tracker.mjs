export function classifyPortalMigrationRecord(record, expectedChecksum, options = {}) {
  const replaySafe = options.replaySafe === true;
  if (!record) {
    return { action: "run", reason: "No record exists; migration has not been started by this tracked runner." };
  }

  const actualChecksum = String(record.checksum ?? "");
  const checksumMatches = /^[a-f0-9]{64}$/i.test(expectedChecksum) && actualChecksum === expectedChecksum;
  const status = String(record.status ?? "");

  if (status === "applied" || status === "baseline_confirmed") {
    if (checksumMatches) {
      return {
        action: "skip",
        reason: status === "applied"
          ? "previous successful execution is recorded"
          : "operator-confirmed historical baseline (not independently verified by this tool)",
      };
    }
    if (replaySafe) {
      return {
        action: "run",
        reason: "declared replay-safe migration; the checked-out SQL changed but every statement is idempotent, so re-applying it converges on the intended schema.",
      };
    }
    return { action: "stop", reason: "The recorded checksum does not match the checked-out SQL file; manual review is required." };
  }

  if (status === "started" || status === "failed") {
    if (replaySafe) {
      return {
        action: "run",
        reason: "declared replay-safe migration; every statement is idempotent (width-widening ALTERs only), so an interrupted or failed attempt is safely re-applied without duplicating or damaging existing changes.",
      };
    }
    return { action: "stop", reason: "a previous attempt may have partially changed the database; automatic retry is blocked." };
  }

  if (!checksumMatches) {
    return { action: "stop", reason: "The recorded checksum does not match the checked-out SQL file; manual review is required." };
  }

  return { action: "stop", reason: "the migration record has an unknown status; manual review is required." };
}
