-- LDAP groups as dashboard accounts. A group row (auth_source 'ldap_group')
-- is linked to a directory group by DN and holds role and Profile Publisher
-- grants like any account, but can never sign in. Its members get its
-- grants: lib/dashboard/auth.ts checks, at each LDAP sign-in, which groups
-- holding a grant the person belongs to, and records them here.
-- lib/admin/access.ts then reads an account's grants together with its
-- groups'.
--
-- The group's DN goes in ldap_dn, so it shares that column's UNIQUE
-- constraint with user DNs, and its name in username. Active Directory keeps
-- sAMAccountName unique across users and groups, so a group named after its
-- own can't collide with a person's username.
ALTER TABLE dashboard_accounts DROP CONSTRAINT dashboard_accounts_auth_source_check;
ALTER TABLE dashboard_accounts ADD CONSTRAINT dashboard_accounts_auth_source_check
    CHECK (auth_source IN ('local', 'ldap', 'ldap_group'));

ALTER TABLE dashboard_accounts DROP CONSTRAINT dashboard_accounts_check;
ALTER TABLE dashboard_accounts ADD CONSTRAINT dashboard_accounts_check CHECK (
    (auth_source = 'local' AND password_hash IS NOT NULL AND ldap_dn IS NULL)
    OR (auth_source IN ('ldap', 'ldap_group') AND ldap_dn IS NOT NULL AND password_hash IS NULL)
);

-- Which groups each account was in at its last sign-in. Rewritten on every
-- LDAP sign-in; a group's deletion removes its rows. No id column, so no
-- sequence (see 0009). On an HCP-hosted database, re-run the HCP role
-- automation after applying this, since a schema grant only covers the
-- tables that existed when it ran.
CREATE TABLE dashboard_group_memberships (
    account_id uuid NOT NULL REFERENCES dashboard_accounts(id) ON DELETE CASCADE,
    group_account_id uuid NOT NULL REFERENCES dashboard_accounts(id) ON DELETE CASCADE,
    checked_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (account_id, group_account_id)
);

-- The primary key serves lookups by account; this one, a group's members.
CREATE INDEX dashboard_group_memberships_group_idx ON dashboard_group_memberships (group_account_id);
