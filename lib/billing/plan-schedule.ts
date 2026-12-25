export type PlanSchedule = {
  plan: "starter" | "pro";
  state: "trial" | "renewal" | "ending" | "attention" | "ended";
  at: string | null;
  endsLater?: string;
  legacy?: boolean;
};

export type PlanSnapshot = { schedule: PlanSchedule | null; now: number };

export function countdown(seconds: number) {
  const time = Math.max(0, Math.ceil(seconds));
  return [Math.floor(time / 86400), Math.floor(time / 3600) % 24, Math.floor(time / 60) % 60, time % 60]
    .map(value => String(value).padStart(2, "0"));
}
