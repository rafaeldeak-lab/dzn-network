import { EventSuggestionsPage } from "@/components/events/event-suggestions-page";
import { EventTabs } from "@/components/events/EventTabs";
import { EventHero } from "@/components/events/EventHero";
import styles from "@/components/events/competition.module.css";

export default function SuggestCompetitionRoute() {
  return (
    <main className={styles.shell}>
      <div className={styles.wrap}>
        <EventTabs active="Ideas" />
        <EventHero page="ideas" />
        <EventSuggestionsPage />
      </div>
    </main>
  );
}
