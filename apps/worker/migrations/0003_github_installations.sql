-- Which accounts use which GitHub App installation, so change notices reach the right history.
CREATE TABLE github_installations (installation_id INTEGER NOT NULL, user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE, PRIMARY KEY (installation_id, user_id));
CREATE INDEX github_installations_user ON github_installations (user_id);
