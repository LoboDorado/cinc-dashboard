-- Profile Publisher: a dashboard account may upload and delete InSpec
-- profiles in one namespace of one registered Cinc Collector, or in all of
-- its namespaces (`namespace = '*'`). Platform Admins always may, without a
-- row here (lib/admin/profile-publishers.ts).
--
-- A table of its own rather than more role_grants rows: role_grants encodes
-- scope by which of server_id/org are null, so a collector-scoped row (both
-- null) would read as platform-wide to revokeRoleGrant, listRoleGrants and
-- the account page.
--
-- The namespace isn't a foreign key: namespaces live in the collector's own
-- database. A grant may name one before it's created there. The CHECK
-- mirrors the collector's namespace rule, plus the '*' wildcard.
--
-- uuid ids, no serial: an HCP Postgres application role can't use a
-- sequence (see 0009). On an HCP-hosted database, re-run the HCP role
-- automation after applying this, since a schema grant only covers the
-- tables that existed when it ran.
CREATE TABLE profile_publisher_grants (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    dashboard_account_id uuid NOT NULL REFERENCES dashboard_accounts(id) ON DELETE CASCADE,
    collector_id uuid NOT NULL REFERENCES registered_collectors(id) ON DELETE CASCADE,
    namespace text NOT NULL CHECK (namespace = '*' OR namespace ~ '^[a-z0-9][a-z0-9_.-]{0,62}$'),
    granted_by uuid REFERENCES dashboard_accounts(id) ON DELETE SET NULL,
    granted_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (dashboard_account_id, collector_id, namespace)
);

-- The UNIQUE constraint's index already serves lookups by account.
CREATE INDEX profile_publisher_grants_collector_idx ON profile_publisher_grants (collector_id);
