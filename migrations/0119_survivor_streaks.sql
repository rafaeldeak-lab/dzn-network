-- One record per signed-in player. Cosmetic unlocks use the existing Vault grant ledger.
CREATE TABLE dzn_survivor_streaks (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  last_day TEXT NOT NULL CHECK(length(last_day) = 10),
  streak INTEGER NOT NULL CHECK(streak > 0)
);
