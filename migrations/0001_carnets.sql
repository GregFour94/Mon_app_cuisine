-- Schéma initial : personnes, carnets partagés et données de cuisine rangées par carnet.
-- Les recettes, menus, brouillons et recettes à valider gardent le format JSON du site (colonne data).

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,          -- toujours en minuscules
  created_at TEXT NOT NULL
);

CREATE TABLE carnets (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id)
);

CREATE TABLE carnet_members (
  carnet_id TEXT NOT NULL REFERENCES carnets(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  joined_at TEXT NOT NULL,
  PRIMARY KEY (carnet_id, user_id)
);
CREATE INDEX carnet_members_user ON carnet_members(user_id);

CREATE TABLE invitations (
  id TEXT PRIMARY KEY,
  carnet_id TEXT NOT NULL REFERENCES carnets(id) ON DELETE CASCADE,
  email TEXT NOT NULL,                 -- personne invitée, en minuscules
  invited_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  UNIQUE (carnet_id, email)
);
CREATE INDEX invitations_email ON invitations(email);

CREATE TABLE recipes (
  id TEXT PRIMARY KEY,
  carnet_id TEXT NOT NULL REFERENCES carnets(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  data TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT REFERENCES users(id)
);
CREATE INDEX recipes_carnet ON recipes(carnet_id, title);

CREATE TABLE menus (
  id TEXT PRIMARY KEY,
  carnet_id TEXT NOT NULL REFERENCES carnets(id) ON DELETE CASCADE,
  week_start TEXT NOT NULL,
  data TEXT NOT NULL,
  validated_at TEXT NOT NULL,
  validated_by TEXT REFERENCES users(id),
  UNIQUE (carnet_id, week_start)
);

CREATE TABLE menu_drafts (
  carnet_id TEXT PRIMARY KEY REFERENCES carnets(id) ON DELETE CASCADE,
  data TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  updated_by TEXT REFERENCES users(id)
);

CREATE TABLE pending (
  id TEXT PRIMARY KEY,
  carnet_id TEXT NOT NULL REFERENCES carnets(id) ON DELETE CASCADE,
  data TEXT NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT REFERENCES users(id)
);
CREATE INDEX pending_carnet ON pending(carnet_id);
