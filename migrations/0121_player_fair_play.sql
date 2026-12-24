-- Private proof bindings. Revoking a server link never releases the main account.
CREATE TABLE dzn_fair_accounts (
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 provider_key TEXT UNIQUE,
 handle TEXT,
 checked_at TEXT,
 game_id TEXT UNIQUE,
 held INTEGER NOT NULL DEFAULT 0 CHECK (held IN (0,1)),
 revision INTEGER NOT NULL DEFAULT 0
);
INSERT INTO dzn_fair_accounts(user_id,game_id)
 SELECT user_id,min(player_id) FROM player_game_identity_links
 WHERE status='active' AND revoked_at IS NULL GROUP BY user_id HAVING count(DISTINCT player_id)=1;

CREATE TABLE dzn_fair_cases (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 reporter_id TEXT REFERENCES users(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK(kind IN ('report','appeal','recovery','network','switch','kills','rewards','review')),
 detail TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 decision TEXT CHECK(decision IN ('dismiss','hold','release','reset')),
 response TEXT,
 reviewer TEXT,
 reviewed_at TEXT
);
CREATE INDEX fair_queue ON dzn_fair_cases(decision,created_at);
CREATE INDEX fair_subject ON dzn_fair_cases(user_id,kind,created_at);
CREATE INDEX fair_submissions ON dzn_fair_cases(reporter_id,created_at);
CREATE UNIQUE INDEX fair_open_signal ON dzn_fair_cases(user_id,kind) WHERE decision IS NULL AND kind!='report';

-- One rotating digest per account. No IP address or device identifier.
CREATE TABLE dzn_fair_signals (
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK(kind IN ('network','switch','reward')),
 stamp TEXT NOT NULL,
 attempts INTEGER NOT NULL DEFAULT 1,
 seen_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(user_id,kind)
);
CREATE INDEX fair_expire ON dzn_fair_signals(seen_at);
CREATE INDEX fair_match ON dzn_fair_signals(kind,stamp,seen_at);

-- One competitive award per round across all three identities.
CREATE TABLE dzn_fair_awards (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 provider_key TEXT NOT NULL,
 game_id TEXT NOT NULL,
 campaign TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('reward','prize','crate')),
 item TEXT NOT NULL,
 reviewer TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(user_id,campaign), UNIQUE(provider_key,campaign), UNIQUE(game_id,campaign)
);
