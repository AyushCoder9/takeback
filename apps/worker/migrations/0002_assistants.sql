-- Connected assistants, listed from here because the sign-in store can take a minute to list a new one.
CREATE TABLE assistants (grant_id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE, name TEXT NOT NULL, created INTEGER NOT NULL);
CREATE INDEX assistants_user ON assistants (user_id);
