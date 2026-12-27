import { RotateCcw } from "lucide-react";

import styles from "./competition.module.css";
import { categoryLabel } from "./event-data";

const labels: Record<string, string> = {
  all: "All", active: "Live", completed: "Results", registration_open: "Registration open", pvp: "PvP", pve: "PvE",
};
const statusOptions = ["all", "upcoming", "active", "completed", "registration_open", "standby", "full"];
const typeOptions = ["all", "capture_the_flag", "community_cup", "bot_tournament", "faction_wars", "seasonal_wars", "kill_race", "survival_challenge"];
const categoryOptions = ["all", "deathmatch", "pvp", "pve", "pvp_pve", "survival", "hardcore", "roleplay", "faction_wars", "vanilla", "modded"];

export function EventFilterPanel({
  status,
  type,
  category,
  search,
  onSearch,
  onStatus,
  onType,
  onCategory,
  onReset,
}: {
  status: string;
  type: string;
  category: string;
  search: string;
  onSearch: (value: string) => void;
  onStatus: (value: string) => void;
  onType: (value: string) => void;
  onCategory: (value: string) => void;
  onReset: () => void;
}) {
  return (
    <section className={styles.filters} aria-label="Filter tournaments">
      <div className={styles.fields}>
        <label>Search tournaments
          <input type="search" maxLength={120} value={search} onChange={(event) => onSearch(event.target.value)} placeholder="Name, type or category" />
        </label>
        <Select label="Status" value={status} options={statusOptions} onChange={onStatus} />
        <Select label="Type" value={type} options={typeOptions} onChange={onType} />
        <Select label="Category" value={category} options={categoryOptions} onChange={onCategory} />
        <button type="button" onClick={onReset} className={styles.reset}>
          <RotateCcw size={15} />Reset filters
        </button>
      </div>
    </section>
  );
}

function Select({ label, value, options, onChange }: { label: string; value: string; options: string[]; onChange: (value: string) => void }) {
  return (
    <label>
      {label}
      <select value={value === "live" ? "active" : value === "ended" ? "completed" : value} onChange={(event) => onChange(event.target.value)}>
        {options.map((option) => <option key={option} value={option}>{labels[option] ?? categoryLabel(option)}</option>)}
      </select>
    </label>
  );
}
