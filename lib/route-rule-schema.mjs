// Configuration snapshots only. No migration of existing linear production templates.
export function initRouteRuleSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS route_rule_versions (
      revision INTEGER PRIMARY KEY CHECK(revision>0), rules TEXT NOT NULL CHECK(json_valid(rules)),
      sha256 TEXT NOT NULL CHECK(length(sha256)=64), actor_id INTEGER, actor TEXT NOT NULL,
      reason TEXT NOT NULL, created_at TEXT NOT NULL, request_id TEXT NOT NULL UNIQUE,
      request_hash TEXT NOT NULL CHECK(length(request_hash)=64)
    ) STRICT;
    CREATE TRIGGER IF NOT EXISTS route_rule_versions_no_update BEFORE UPDATE ON route_rule_versions
      BEGIN SELECT RAISE(ABORT,'Route rule versions are immutable'); END;
    CREATE TRIGGER IF NOT EXISTS route_rule_versions_no_delete BEFORE DELETE ON route_rule_versions
      BEGIN SELECT RAISE(ABORT,'Route rule versions are immutable'); END;
  `)
}
