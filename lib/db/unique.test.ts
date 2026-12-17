// @vitest-environment node
import { expect, test } from "vitest";
import { NameTakenError, rethrowNameTaken } from "./unique";

function pgError(code: string, constraint?: string): Error {
  return Object.assign(new Error("duplicate key value violates unique constraint"), { code, constraint });
}

test("rethrowNameTaken turns the named constraint's unique violation into NameTakenError", () => {
  expect(() => rethrowNameTaken(pgError("23505", "registered_collectors_name_key"), "registered_collectors_name_key", "taken"))
    .toThrow(new NameTakenError("taken"));
});

test("rethrowNameTaken rethrows anything else unchanged", () => {
  const otherConstraint = pgError("23505", "registered_collector_servers_pkey");
  expect(() => rethrowNameTaken(otherConstraint, "registered_collectors_name_key", "taken")).toThrow(otherConstraint);
  const notUnique = pgError("23503", "registered_collectors_name_key");
  expect(() => rethrowNameTaken(notUnique, "registered_collectors_name_key", "taken")).toThrow(notUnique);
  expect(() => rethrowNameTaken("boom", "registered_collectors_name_key", "taken")).toThrow("boom");
});
