-- 0001_extensions_and_helpers.up.sql
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION prevent_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'IMMUTABLE_LEDGER: updates and deletes are prohibited on %', TG_TABLE_NAME
    USING ERRCODE = 'P0003';
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION current_tenant_uuid()
RETURNS UUID AS $$
DECLARE
  val TEXT;
BEGIN
  val := NULLIF(current_setting('app.current_tenant_id', true), '');
  IF val IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN val::uuid;
END;
$$ LANGUAGE plpgsql STABLE;

CREATE OR REPLACE FUNCTION current_actor_uuid()
RETURNS UUID AS $$
DECLARE
  val TEXT;
BEGIN
  val := NULLIF(current_setting('app.current_actor_id', true), '');
  IF val IS NULL THEN
    RETURN NULL;
  END IF;
  RETURN val::uuid;
END;
$$ LANGUAGE plpgsql STABLE;
