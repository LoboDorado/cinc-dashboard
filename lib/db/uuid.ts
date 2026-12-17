// Every row id in the dashboard's database is a uuid, and ids reach queries
// from route params and form fields. Postgres rejects a malformed one with an
// error (22P02) rather than matching nothing, so a lookup checks the shape
// first and treats a non-uuid as "no such row".
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True if `value` is a uuid in Postgres's canonical text form. */
export function isUuid(value: string): boolean {
  return UUID.test(value);
}
