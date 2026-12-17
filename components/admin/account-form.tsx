"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { ActionResult } from "@/lib/cinc/action";

function explain(error: string): string {
  if (error === "forbidden") return "You don't have permission to do this.";
  return error;
}

type AuthSource = "local" | "ldap" | "ldap_group";

/**
 * Create a new dashboard account: local (password), LDAP-linked (a person's
 * DN), or an LDAP group (a group's DN), whose members can sign in and get its
 * roles. No role grant here -- that's a separate step on the account's own
 * page.
 */
export function AccountForm({
  onCreateLocal,
  onCreateLdap,
  onCreateLdapGroup,
}: {
  onCreateLocal: (username: string, password: string, displayName: string) => Promise<ActionResult>;
  onCreateLdap: (username: string, ldapDn: string, displayName: string) => Promise<ActionResult>;
  onCreateLdapGroup: (groupDn: string, name: string, displayName: string) => Promise<ActionResult>;
}) {
  const router = useRouter();
  const [authSource, setAuthSource] = useState<AuthSource>("local");
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [ldapDn, setLdapDn] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const res =
        authSource === "local"
          ? await onCreateLocal(username, password, displayName)
          : authSource === "ldap"
            ? await onCreateLdap(username, ldapDn, displayName)
            : await onCreateLdapGroup(ldapDn, username, displayName);
      if ("ok" in res) {
        router.push("/admin/accounts");
        router.refresh();
      } else {
        setError(explain(res.error));
      }
    });
  }

  return (
    <Card>
      <form onSubmit={submit} className="max-w-xl space-y-4">
        <fieldset className="space-y-2">
          <legend className="text-sm text-muted">Authentication</legend>
          <div className="space-y-1.5">
            <div className="flex items-center gap-2">
              <input
                id="auth-source-local"
                type="radio"
                name="auth-source"
                checked={authSource === "local"}
                onChange={() => setAuthSource("local")}
                className="h-4 w-4 border-border"
              />
              <label htmlFor="auth-source-local" className="text-sm text-text">
                Local password
              </label>
            </div>
            <div className="flex items-center gap-2">
              <input
                id="auth-source-ldap"
                type="radio"
                name="auth-source"
                checked={authSource === "ldap"}
                onChange={() => setAuthSource("ldap")}
                className="h-4 w-4 border-border"
              />
              <label htmlFor="auth-source-ldap" className="text-sm text-text">
                LDAP-linked
              </label>
            </div>
            <div className="flex items-center gap-2">
              <input
                id="auth-source-ldap-group"
                type="radio"
                name="auth-source"
                checked={authSource === "ldap_group"}
                onChange={() => setAuthSource("ldap_group")}
                className="h-4 w-4 border-border"
              />
              <label htmlFor="auth-source-ldap-group" className="text-sm text-text">
                LDAP group
              </label>
            </div>
          </div>
        </fieldset>

        {authSource === "ldap_group" && (
          <div className="space-y-1">
            <label htmlFor="account-group-dn" className="block text-sm text-muted">
              Group DN
            </label>
            <Input
              id="account-group-dn"
              placeholder="CN=Dashboard_Users,OU=Groups,DC=example,DC=com"
              value={ldapDn}
              onChange={(e) => setLdapDn(e.target.value)}
              required
              aria-describedby="account-group-dn-help"
            />
            <p id="account-group-dn-help" className="text-xs text-muted">
              Once you grant this group a role, its members can sign in with their directory password and
              get its roles. They don&apos;t need accounts of their own: one is created at their first sign-in.
            </p>
          </div>
        )}

        <div className="space-y-1">
          <label htmlFor="account-username" className="block text-sm text-muted">
            {authSource === "ldap_group" ? "Name (optional, defaults to the group's CN)" : "Username"}
          </label>
          <Input
            id="account-username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            required={authSource !== "ldap_group"}
            autoFocus
          />
        </div>

        <div className="space-y-1">
          <label htmlFor="account-display-name" className="block text-sm text-muted">
            {authSource === "ldap_group"
              ? "Display name (optional, defaults to the name)"
              : "Display name (optional, defaults to username)"}
          </label>
          <Input
            id="account-display-name"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
          />
        </div>

        {authSource === "local" ? (
          <div className="space-y-1">
            <label htmlFor="account-password" className="block text-sm text-muted">
              Initial password
            </label>
            <Input
              id="account-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete="new-password"
            />
          </div>
        ) : authSource === "ldap" ? (
          <div className="space-y-1">
            <label htmlFor="account-ldap-dn" className="block text-sm text-muted">
              Directory DN
            </label>
            <Input
              id="account-ldap-dn"
              placeholder="uid=alice,ou=people,dc=example,dc=com"
              value={ldapDn}
              onChange={(e) => setLdapDn(e.target.value)}
              required
              aria-describedby="account-ldap-dn-help"
            />
            <p id="account-ldap-dn-help" className="text-xs text-muted">
              A successful directory bind only logs this account in if it proves this exact DN.
            </p>
          </div>
        ) : null}

        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}

        <Button type="submit" disabled={pending}>
          {pending ? "Creating…" : authSource === "ldap_group" ? "Create group" : "Create account"}
        </Button>
      </form>
    </Card>
  );
}
