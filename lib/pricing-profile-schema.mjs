/** Additive tenant-local pricing profile revision ledger, initially empty. */
export function initPricingProfileSchema(db){
 db.exec(`
 CREATE TABLE IF NOT EXISTS pricing_profile_versions(
  id TEXT NOT NULL CHECK(length(id) BETWEEN 1 AND 80),
  revision INTEGER NOT NULL CHECK(revision BETWEEN 1 AND 100),
  name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 120),
  archived INTEGER NOT NULL CHECK(archived IN (0,1)),
  config_json TEXT NOT NULL CHECK(length(CAST(config_json AS BLOB)) BETWEEN 2 AND 524288 AND json_valid(config_json)),
  config_sha256 TEXT NOT NULL CHECK(length(config_sha256)=64),
  actor_id INTEGER,actor TEXT NOT NULL,updated_at TEXT NOT NULL,
  request_id TEXT NOT NULL UNIQUE,fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
  PRIMARY KEY(id,revision)
 ) STRICT;
 CREATE VIEW IF NOT EXISTS pricing_profile_current AS SELECT v.*
 FROM pricing_profile_versions v WHERE revision=(SELECT max(x.revision) FROM pricing_profile_versions x WHERE x.id=v.id);
 CREATE TRIGGER IF NOT EXISTS pricing_profile_revision_guard BEFORE INSERT ON pricing_profile_versions
 WHEN NEW.revision!=coalesce((SELECT max(v.revision)+1 FROM pricing_profile_versions v WHERE v.id=NEW.id),1)
 OR (NEW.revision=1 AND NEW.archived!=0)
 OR EXISTS(SELECT 1 FROM pricing_profile_versions v WHERE v.id=NEW.id AND v.archived=1)
 OR (NEW.revision=100 AND NEW.archived=0)
 BEGIN SELECT RAISE(ABORT,'Pricing profile revision is invalid'); END;
 CREATE TRIGGER IF NOT EXISTS pricing_profile_no_update BEFORE UPDATE ON pricing_profile_versions
 BEGIN SELECT RAISE(ABORT,'Pricing profile revision is immutable'); END;
 CREATE TRIGGER IF NOT EXISTS pricing_profile_no_delete BEFORE DELETE ON pricing_profile_versions
 BEGIN SELECT RAISE(ABORT,'Pricing profile revision is immutable'); END;
 `)
}
