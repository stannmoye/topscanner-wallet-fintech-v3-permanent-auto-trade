// Bridges the wallet tiles' Swap action to the currency converter inside the
// customer Power Tools section.
//
// Power Tools is a single customer section ("advanced") whose individual tools
// are held in local component state, so switching to the section is not enough:
// the converter must also be pre-selected. The chosen tool id is stashed here
// and read by the power-tools component when it mounts (or via the paired
// "arbitrade:open-power-tool" event when it is already mounted), while the same
// section-navigation event the rest of the portal uses reveals the section.
// This mirrors deposit-navigation.ts / withdrawal-navigation.ts.
export const POWER_TOOLS_SECTION = "advanced";

let pendingPowerTool: string | null = null;

// Records the tool a wallet tile was opened for and asks the portal to show the
// Power Tools section.
export function requestPowerTool(id: string) {
  const tool = String(id ?? "").trim();
  if (tool) pendingPowerTool = tool;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("arbitrade:open-power-tool", { detail: tool }));
    window.dispatchEvent(new CustomEvent("arbitrade:customer-navigate", { detail: POWER_TOOLS_SECTION }));
  }
}

// Reads and clears the tool a wallet tile asked for, so a fresh mount of the
// Power Tools section opens straight on it.
export function consumePendingPowerTool(): string | null {
  const tool = pendingPowerTool;
  pendingPowerTool = null;
  return tool;
}
