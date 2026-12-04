export const onboardingStepLabels = [
  "Connect Discord Server",
  "Add DZN Bot",
  "Server Type & Categories",
  "Nitrado Token + Service ID",
  "Select Nitrado Service",
  "Review & Test",
  "Go Live",
] as const;

export function getOnboardingStepLabel(step: number | null, directServiceValidated?: boolean) {
  if (typeof step !== "number" || !Number.isInteger(step) || step < 0 || step >= onboardingStepLabels.length) return null;
  if (step === 4) {
    if (directServiceValidated === true) return "Confirm Nitrado Server";
    if (directServiceValidated === undefined) return "Select or confirm Nitrado server";
  }
  return onboardingStepLabels[step];
}
