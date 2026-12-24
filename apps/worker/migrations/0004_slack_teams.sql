-- Which accounts connected which Slack workspace, so change notices reach the right history.
CREATE TABLE slack_teams (team_id TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE, PRIMARY KEY (team_id, user_id));
CREATE INDEX slack_teams_user ON slack_teams (user_id);
