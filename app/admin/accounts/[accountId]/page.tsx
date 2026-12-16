import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/ui/page-header";
import { Card } from "@/components/ui/card";
import { buttonClass } from "@/components/ui/button";
import { RevokeGrantButton } from "@/components/admin/revoke-grant-button";
import { DeleteGroupButton } from "@/components/admin/delete-group-button";
import { ROLE_LABELS } from "@/components/admin/role-grant-form";
import { getAccountById } from "@/lib/dashboard/accounts";
import { listGrantsForAccount, listGroupGrantsForAccount } from "@/lib/admin/grants";
import { listGroupMembers, listGroupsForAccount, type GroupMembership } from "@/lib/admin/groups";
import { listForAccount } from "@/lib/admin/profile-publishers";
import { listRegisteredServers } from "@/lib/admin/servers";
import { isPlatformAdminAccount } from "@/lib/admin/access";
import { currentAccountId } from "@/lib/guard";
import { deleteAccountAction, deleteGroupAccountAction, revokeRoleGrantAction } from "../actions";
import { DeleteAccountButton } from "@/components/admin/delete-account-button";
import { formatWhen, namespaceLabel } from "@/app/admin/collectors/[collectorId]/format";

function describeScope(
  grant: { serverId: string | null; org: string | null },
  serverNames: Map<string, string>,
): string {
  if (grant.serverId === null) return "Platform-wide";
  const serverName = serverNames.get(grant.serverId) ?? grant.serverId;
  return grant.org === null ? `Server: ${serverName}` : `Org "${grant.org}" on ${serverName}`;
}

const SOURCE_LABELS = { local: "Local account", ldap: "LDAP-linked", ldap_group: "LDAP group" } as const;

/** A group's members, or an account's groups: each linking to that account, as of its last sign-in. */
function MembershipTable({ caption, rows, nameHeader }: { caption: string; rows: GroupMembership[]; nameHeader: string }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-border text-left text-muted">
            <th scope="col" className="px-4 py-2 font-medium">{nameHeader}</th>
            <th scope="col" className="px-4 py-2 font-medium">Display name</th>
            <th scope="col" className="px-4 py-2 font-medium">Checked at sign-in</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((m) => (
            <tr key={m.accountId} className="border-b border-border last:border-0">
              <td className="px-4 py-2">
                <Link href={`/admin/accounts/${m.accountId}`} className="font-medium text-link hover:underline">
                  {m.username}
                </Link>
              </td>
              <td className="px-4 py-2 text-muted">{m.displayName}</td>
              <td className="px-4 py-2 text-muted">{formatWhen(m.checkedAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default async function AccountDetailPage({
  params,
}: {
  params: Promise<{ accountId: string }>;
}) {
  const { accountId } = await params;
  const [account, viewerId] = await Promise.all([getAccountById(accountId), currentAccountId()]);
  if (!account) notFound();

  const isGroup = account.authSource === "ldap_group";
  const canViewGrants = await isPlatformAdminAccount(viewerId);
  const [grants, servers, publisherGrants, members, groups, groupGrants] = canViewGrants
    ? await Promise.all([
        listGrantsForAccount(accountId),
        listRegisteredServers(),
        listForAccount(accountId),
        isGroup ? listGroupMembers(accountId) : [],
        isGroup ? [] : listGroupsForAccount(accountId),
        isGroup ? [] : listGroupGrantsForAccount(accountId),
      ])
    : [[], [], [], [], [], []];
  const serverNames = new Map(servers.map((s) => [s.id, s.name]));

  return (
    <div className="space-y-6">
      <PageHeader
        title={account.username}
        description={`${account.displayName} · ${SOURCE_LABELS[account.authSource]}`}
        actions={
          !canViewGrants ? undefined : isGroup ? (
            <DeleteGroupButton name={account.username} onDelete={deleteGroupAccountAction.bind(null, accountId)} />
          ) : account.authSource !== "ldap_group" && accountId !== viewerId ? (
            // Not on your own account: deletePersonAccount refuses that anyway.
            <DeleteAccountButton
              name={account.username}
              authSource={account.authSource}
              onDelete={deleteAccountAction.bind(null, accountId)}
            />
          ) : undefined
        }
      />
      {account.ldapDn && <p className="break-all font-mono text-xs text-muted">{account.ldapDn}</p>}

      {canViewGrants ? (
        <div className="space-y-3">
          {isGroup && grants.length === 0 && publisherGrants.length === 0 && (
            <Card>
              <p className="text-sm text-text">
                Grant this group a role, or make it a Profile Publisher, to let its members sign in. Until
                then, membership of this group gives no access.
              </p>
            </Card>
          )}
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-text">Role grants</h2>
            <Link href={`/admin/accounts/${accountId}/grants/new`} className={buttonClass()}>
              Grant a role
            </Link>
          </div>

          {grants.length === 0 ? (
            <Card>
              <p className="text-sm text-muted">
                {isGroup ? "This group has no role grants yet." : "This account has no role grants yet."}
              </p>
            </Card>
          ) : (
            <div className="overflow-hidden rounded-lg border border-border">
              <table className="w-full text-sm">
                <caption className="sr-only">Role grants for {account.username}</caption>
                <thead>
                  <tr className="border-b border-border text-left text-muted">
                    <th scope="col" className="px-4 py-2 font-medium">Role</th>
                    <th scope="col" className="px-4 py-2 font-medium">Scope</th>
                    <th scope="col" className="px-4 py-2 font-medium">Object types</th>
                    <th scope="col" className="px-4 py-2 text-right font-medium">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {grants.map((g) => (
                    <tr key={g.id} className="border-b border-border last:border-0">
                      <td className="px-4 py-2 font-medium text-text">{ROLE_LABELS[g.role]}</td>
                      <td className="px-4 py-2 text-muted">{describeScope(g, serverNames)}</td>
                      <td className="px-4 py-2 text-muted">
                        {g.objectTypes.length > 0 ? g.objectTypes.join(", ") : "—"}
                      </td>
                      <td className="px-4 py-2">
                        <div className="flex justify-end">
                          <RevokeGrantButton onRevoke={revokeRoleGrantAction.bind(null, accountId, g.id)} />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="space-y-3 pt-3">
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-text">Profile publisher grants</h2>
              <p className="text-sm text-muted">
                Change these on each collector&apos;s Profile publishers tab.
              </p>
            </div>
            {publisherGrants.length === 0 ? (
              <Card>
                <p className="text-sm text-muted">
                  {isGroup
                    ? "This group's members can't publish profiles through it."
                    : "This account can't publish profiles to any collector."}
                </p>
              </Card>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full text-sm">
                  <caption className="sr-only">Profile publisher grants for {account.username}</caption>
                  <thead>
                    <tr className="border-b border-border text-left text-muted">
                      <th scope="col" className="px-4 py-2 font-medium">Collector</th>
                      <th scope="col" className="px-4 py-2 font-medium">Namespace</th>
                      <th scope="col" className="px-4 py-2 font-medium">Granted by</th>
                      <th scope="col" className="px-4 py-2 font-medium">Granted</th>
                    </tr>
                  </thead>
                  <tbody>
                    {publisherGrants.map((g) => (
                      <tr key={g.id} className="border-b border-border last:border-0">
                        <td className="px-4 py-2">
                          <Link
                            href={`/admin/collectors/${g.collectorId}/publishers`}
                            className="font-medium text-link hover:underline"
                          >
                            {g.collectorName}
                          </Link>
                        </td>
                        <td className="px-4 py-2 font-mono text-xs text-text">{namespaceLabel(g.namespace)}</td>
                        <td className="px-4 py-2 text-muted">{g.grantedByUsername ?? "—"}</td>
                        <td className="px-4 py-2 text-muted">{formatWhen(g.grantedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {isGroup ? (
            <div className="space-y-3 pt-3">
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-text">Members</h2>
                <p className="text-sm text-muted">
                  The people found in this group when they last signed in. Membership is checked against the
                  directory at every sign-in, so anyone else in the group can sign in too, and someone removed
                  from it keeps its roles only until their session ends.
                </p>
              </div>
              {members.length === 0 ? (
                <Card>
                  <p className="text-sm text-muted">No member has signed in through this group yet.</p>
                </Card>
              ) : (
                <MembershipTable caption={`Members of ${account.username}`} rows={members} nameHeader="Account" />
              )}
            </div>
          ) : account.authSource === "ldap" ? (
            <div className="space-y-3 pt-3">
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-text">Groups</h2>
                <p className="text-sm text-muted">
                  The LDAP groups this account was found in at its last sign-in. It holds their roles too;
                  change those on each group&apos;s page.
                </p>
              </div>
              {groups.length === 0 ? (
                <Card>
                  <p className="text-sm text-muted">This account gets no roles from a group.</p>
                </Card>
              ) : (
                <>
                  <MembershipTable caption={`Groups of ${account.username}`} rows={groups} nameHeader="Group" />
                  {groupGrants.length > 0 && (
                    <div className="overflow-x-auto rounded-lg border border-border">
                      <table className="w-full text-sm">
                        <caption className="sr-only">Roles {account.username} holds through groups</caption>
                        <thead>
                          <tr className="border-b border-border text-left text-muted">
                            <th scope="col" className="px-4 py-2 font-medium">Role</th>
                            <th scope="col" className="px-4 py-2 font-medium">Scope</th>
                            <th scope="col" className="px-4 py-2 font-medium">Object types</th>
                            <th scope="col" className="px-4 py-2 font-medium">Through</th>
                          </tr>
                        </thead>
                        <tbody>
                          {groupGrants.map((g) => (
                            <tr key={g.id} className="border-b border-border last:border-0">
                              <td className="px-4 py-2 font-medium text-text">{ROLE_LABELS[g.role]}</td>
                              <td className="px-4 py-2 text-muted">{describeScope(g, serverNames)}</td>
                              <td className="px-4 py-2 text-muted">
                                {g.objectTypes.length > 0 ? g.objectTypes.join(", ") : "—"}
                              </td>
                              <td className="px-4 py-2">
                                <Link href={`/admin/accounts/${g.accountId}`} className="text-link hover:underline">
                                  {g.accountUsername}
                                </Link>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </div>
          ) : null}
        </div>
      ) : (
        <Card>
          <p className="text-sm text-muted">Only Platform Admins can view this account&apos;s role grants.</p>
        </Card>
      )}
    </div>
  );
}
