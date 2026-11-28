CREATE TABLE IF NOT EXISTS properties (
  id text PRIMARY KEY,
  name text NOT NULL,
  city text NOT NULL
);


CREATE TABLE IF NOT EXISTS units (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties,
  label text NOT NULL,
  network text,
  UNIQUE (property_id, label)
);


CREATE TABLE IF NOT EXISTS assets (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties,
  name text NOT NULL
);


CREATE TABLE IF NOT EXISTS coverage (
  asset_id text REFERENCES assets,
  unit_id text REFERENCES units,
  PRIMARY KEY (asset_id, unit_id)
);


CREATE TABLE IF NOT EXISTS reservations (
  id text PRIMARY KEY,
  pin_hash text NOT NULL,
  phone text
);


CREATE TABLE IF NOT EXISTS stays (
  id text PRIMARY KEY,
  reservation_id text NOT NULL REFERENCES reservations,
  unit_id text NOT NULL REFERENCES units,
  arrival timestamptz NOT NULL,
  departure timestamptz NOT NULL,
  CHECK (departure > arrival)
);


CREATE TABLE IF NOT EXISTS teams (id text PRIMARY KEY);


CREATE TABLE IF NOT EXISTS workers (
  id text PRIMARY KEY,
  name text NOT NULL,
  team text NOT NULL REFERENCES teams,
  property_id text NOT NULL REFERENCES properties,
  on_shift boolean NOT NULL
);


CREATE TABLE IF NOT EXISTS sessions (
  id text PRIMARY KEY,
  role text NOT NULL,
  worker_id text REFERENCES workers,
  stay_id text REFERENCES stays,
  expires timestamptz NOT NULL
);


CREATE TABLE IF NOT EXISTS challenges (
  id text PRIMARY KEY,
  session_id text REFERENCES sessions,
  stay_id text REFERENCES stays,
  provider_id text,
  demo_hash text,
  attempts int NOT NULL DEFAULT 0,
  expires timestamptz NOT NULL,
  used boolean NOT NULL DEFAULT false
);


CREATE TABLE IF NOT EXISTS conversations (
  id text PRIMARY KEY,
  session_id text REFERENCES sessions,
  unit_id text NOT NULL REFERENCES units,
  stay_id text REFERENCES stays
);


CREATE TABLE IF NOT EXISTS cases (
  id text PRIMARY KEY,
  conversation_id text NOT NULL REFERENCES conversations,
  unit_id text NOT NULL REFERENCES units,
  title text NOT NULL,
  category text NOT NULL,
  priority text NOT NULL,
  status text NOT NULL,
  owner_team text NOT NULL REFERENCES teams,
  human boolean NOT NULL DEFAULT false,
  consent boolean NOT NULL DEFAULT false,
  opened timestamptz NOT NULL,
  updated timestamptz NOT NULL,
  next_update timestamptz
);


CREATE TABLE IF NOT EXISTS messages (
  id text PRIMARY KEY,
  conversation_id text NOT NULL REFERENCES conversations,
  author text NOT NULL,
  channel text NOT NULL,
  visibility text NOT NULL,
  body text NOT NULL,
  created timestamptz NOT NULL
);


CREATE TABLE IF NOT EXISTS case_messages (
  case_id text REFERENCES cases,
  message_id text REFERENCES messages,
  PRIMARY KEY (case_id, message_id)
);


CREATE TABLE IF NOT EXISTS incidents (
  id text PRIMARY KEY,
  title text NOT NULL,
  category text NOT NULL,
  state text NOT NULL
);


CREATE TABLE IF NOT EXISTS incident_cases (
  incident_id text REFERENCES incidents,
  case_id text REFERENCES cases,
  PRIMARY KEY (incident_id, case_id)
);


CREATE TABLE IF NOT EXISTS incident_units (
  incident_id text REFERENCES incidents,
  unit_id text REFERENCES units,
  PRIMARY KEY (incident_id, unit_id)
);


CREATE TABLE IF NOT EXISTS incident_assets (
  incident_id text REFERENCES incidents,
  asset_id text REFERENCES assets,
  PRIMARY KEY (incident_id, asset_id)
);


CREATE TABLE IF NOT EXISTS incident_stays (
  incident_id text REFERENCES incidents,
  stay_id text REFERENCES stays,
  PRIMARY KEY (incident_id, stay_id)
);


CREATE TABLE IF NOT EXISTS incident_properties (
  incident_id text REFERENCES incidents,
  property_id text REFERENCES properties,
  PRIMARY KEY (incident_id, property_id)
);


CREATE TABLE IF NOT EXISTS tasks (
  id text PRIMARY KEY,
  incident_id text NOT NULL REFERENCES incidents,
  title text NOT NULL,
  team text NOT NULL REFERENCES teams,
  worker_id text REFERENCES workers,
  status text NOT NULL,
  due timestamptz NOT NULL,
  reason text NOT NULL DEFAULT '',
  evidence text NOT NULL DEFAULT '',
  version int NOT NULL DEFAULT 1
);


CREATE TABLE IF NOT EXISTS task_units (
  task_id text REFERENCES tasks,
  unit_id text REFERENCES units,
  PRIMARY KEY (task_id, unit_id)
);


CREATE TABLE IF NOT EXISTS dependencies (
  task_id text REFERENCES tasks,
  requires_id text REFERENCES tasks,
  CHECK (task_id <> requires_id),
  PRIMARY KEY (task_id, requires_id)
);


CREATE TABLE IF NOT EXISTS rules (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties,
  version int NOT NULL,
  spec jsonb NOT NULL,
  instruction text NOT NULL,
  created timestamptz NOT NULL,
  UNIQUE (property_id, version)
);


CREATE TABLE IF NOT EXISTS links (
  id text PRIMARY KEY,
  incident_id text NOT NULL REFERENCES incidents,
  case_id text NOT NULL REFERENCES cases,
  rule_id text NOT NULL REFERENCES rules,
  previous jsonb NOT NULL,
  active boolean NOT NULL DEFAULT true,
  created timestamptz NOT NULL
);


CREATE TABLE IF NOT EXISTS events (
  id text PRIMARY KEY,
  kind text NOT NULL,
  property_id text NOT NULL REFERENCES properties,
  case_id text REFERENCES cases,
  incident_id text REFERENCES incidents,
  actor text NOT NULL,
  description text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}',
  created timestamptz NOT NULL
);


CREATE TABLE IF NOT EXISTS outbox (
  id text PRIMARY KEY,
  kind text NOT NULL,
  payload jsonb NOT NULL,
  state text NOT NULL DEFAULT 'pending',
  attempts int NOT NULL DEFAULT 0,
  next_try timestamptz NOT NULL DEFAULT now(),
  provider_id text
);


CREATE TABLE IF NOT EXISTS commands (id text PRIMARY KEY, result jsonb NOT NULL);


CREATE INDEX IF NOT EXISTS cases_by_status ON cases (status, category, opened);


CREATE INDEX IF NOT EXISTS timeline ON events (property_id, created);


CREATE INDEX IF NOT EXISTS guest_messages ON messages (conversation_id, created);

CREATE TABLE IF NOT EXISTS arbio_records (
  kind text NOT NULL,
  source_id text NOT NULL,
  property_id text REFERENCES properties,
  payload jsonb NOT NULL,
  PRIMARY KEY (kind, source_id)
);

CREATE TABLE IF NOT EXISTS arbio_units (
  unit_id text PRIMARY KEY REFERENCES units ON DELETE CASCADE,
  building_id text NOT NULL,
  city_id text NOT NULL,
  pms_id text NOT NULL
);

ALTER TABLE tasks ALTER COLUMN due DROP NOT NULL;

ALTER TABLE stays ADD COLUMN IF NOT EXISTS eligible boolean NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS situation_models (
  id text PRIMARY KEY,
  property_id text NOT NULL REFERENCES properties,
  title text NOT NULL,
  snapshot_at timestamptz NOT NULL,
  background text NOT NULL,
  analysis jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS situation_reservations (
  situation_id text REFERENCES situation_models ON DELETE CASCADE,
  reservation_id text REFERENCES reservations,
  role text NOT NULL,
  PRIMARY KEY (situation_id, reservation_id)
);

CREATE TABLE IF NOT EXISTS situation_incidents (
  situation_id text REFERENCES situation_models ON DELETE CASCADE,
  key text NOT NULL,
  incident_id text REFERENCES incidents,
  title text NOT NULL,
  category text NOT NULL,
  scope text NOT NULL CHECK (scope IN ('unit', 'building', 'reservation')),
  phase text NOT NULL CHECK (phase IN ('snapshot', 'possible')),
  unit_ids text[] NOT NULL,
  building_ids text[] NOT NULL,
  asset_source_id text,
  PRIMARY KEY (situation_id, key)
);

CREATE TABLE IF NOT EXISTS situation_cases (
  situation_id text NOT NULL,
  key text NOT NULL,
  incident_key text NOT NULL,
  case_id text REFERENCES cases,
  reservation_id text NOT NULL REFERENCES reservations,
  title text NOT NULL,
  priority text NOT NULL,
  phase text NOT NULL CHECK (phase IN ('snapshot', 'possible')),
  PRIMARY KEY (situation_id, key),
  FOREIGN KEY (situation_id, incident_key) REFERENCES situation_incidents ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS situation_work (
  situation_id text NOT NULL,
  key text NOT NULL,
  incident_key text NOT NULL,
  task_id text REFERENCES tasks,
  reservation_id text REFERENCES reservations,
  title text NOT NULL,
  team text NOT NULL REFERENCES teams,
  kind text NOT NULL CHECK (kind IN ('task', 'decision')),
  phase text NOT NULL CHECK (phase IN ('snapshot', 'possible')),
  after_key text,
  details jsonb NOT NULL DEFAULT '{}',
  PRIMARY KEY (situation_id, key),
  FOREIGN KEY (situation_id, incident_key) REFERENCES situation_incidents ON DELETE CASCADE,
  FOREIGN KEY (situation_id, after_key) REFERENCES situation_work DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE IF NOT EXISTS situation_events (
  situation_id text REFERENCES situation_models ON DELETE CASCADE,
  ordinal integer NOT NULL,
  at timestamptz NOT NULL,
  kind text NOT NULL,
  actor text NOT NULL,
  body text NOT NULL,
  condition text,
  reservation_id text REFERENCES reservations,
  unit_id text REFERENCES units,
  lock_source_id text,
  attachments jsonb NOT NULL DEFAULT '[]',
  PRIMARY KEY (situation_id, ordinal)
);

CREATE TABLE IF NOT EXISTS situation_relations (
  situation_id text REFERENCES situation_models ON DELETE CASCADE,
  related_id text REFERENCES situation_models ON DELETE CASCADE,
  kind text NOT NULL,
  explanation text NOT NULL,
  PRIMARY KEY (situation_id, related_id, kind)
);

CREATE TABLE IF NOT EXISTS situation_sources (
  situation_id text REFERENCES situation_models ON DELETE CASCADE,
  kind text NOT NULL,
  source_id text NOT NULL,
  role text NOT NULL,
  PRIMARY KEY (situation_id, kind, source_id),
  FOREIGN KEY (kind, source_id) REFERENCES arbio_records ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS situation_event_incidents (
  situation_id text NOT NULL,
  ordinal integer NOT NULL,
  target_situation_id text NOT NULL,
  incident_key text NOT NULL,
  PRIMARY KEY (situation_id, ordinal, target_situation_id, incident_key),
  FOREIGN KEY (situation_id, ordinal) REFERENCES situation_events ON DELETE CASCADE,
  FOREIGN KEY (target_situation_id, incident_key) REFERENCES situation_incidents ON DELETE CASCADE
    DEFERRABLE INITIALLY DEFERRED
);
