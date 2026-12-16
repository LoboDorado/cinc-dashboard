// Account-creation errors whose message is for the admin who hit them.
// Their own module, with no database import, so lib/cinc/action.ts can map
// them whatever a test mocks lib/admin/accounts.ts with.

/** A username or directory DN that another account already has. */
export class AccountConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AccountConflictError";
  }
}

/** A directory DN, of a person or a group, that isn't one. */
export class InvalidDnError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidDnError";
  }
}
