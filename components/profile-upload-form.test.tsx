import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "@/test/axe";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }) }));

import { ProfileUploadForm } from "./profile-upload-form";

const C1 = "11111111-1111-4111-8111-111111111111";
const fetchMock = vi.fn();

function tarball(size?: number): File {
  const file = new File([new Uint8Array([0x1f, 0x8b, 8])], "cis-rhel9-1.2.0.tar.gz", { type: "application/gzip" });
  if (size !== undefined) Object.defineProperty(file, "size", { value: size });
  return file;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

async function chooseAndSubmit(file: File, namespace?: string) {
  const user = userEvent.setup();
  if (namespace) await user.selectOptions(screen.getByLabelText("Namespace"), namespace);
  await user.upload(screen.getByLabelText("Profile tarball"), file);
  await user.click(screen.getByRole("button", { name: "Publish" }));
}

beforeEach(() => {
  fetchMock.mockReset();
  refresh.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("ProfileUploadForm", () => {
  it("offers only the namespaces it's given, and has no axe violations", async () => {
    const { container } = render(<ProfileUploadForm collectorId={C1} namespaces={["app", "security"]} />);
    const options = Array.from((screen.getByLabelText("Namespace") as HTMLSelectElement).options).map((o) => o.value);
    expect(options).toEqual(["app", "security"]);
    expect(await axe(container)).toHaveNoViolations();
  });

  it("sends the file itself as an application/gzip body to the chosen namespace, then refreshes", async () => {
    fetchMock.mockResolvedValue(json(201, { namespace: "security", name: "cis-rhel9", version: "1.2.0" }));
    render(<ProfileUploadForm collectorId={C1} namespaces={["app", "security"]} />);
    const file = tarball();

    await chooseAndSubmit(file, "security");

    expect(fetchMock).toHaveBeenCalledWith(`/api/collectors/${C1}/profiles/security`, {
      method: "POST",
      headers: { "Content-Type": "application/gzip" },
      body: file,
    });
    // The status region is always present (so it's announced); wait for its text.
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("Published security/cis-rhel9 version 1.2.0."),
    );
    expect(refresh).toHaveBeenCalled();
  });

  it("shows the collector's own message when it refuses the upload", async () => {
    fetchMock.mockResolvedValue(json(409, { error: "profile security/cis-rhel9 version 1.2.0 already exists" }));
    render(<ProfileUploadForm collectorId={C1} namespaces={["security"]} />);

    await chooseAndSubmit(tarball());

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "profile security/cis-rhel9 version 1.2.0 already exists",
    );
    expect(refresh).not.toHaveBeenCalled();
  });

  it("explains a permission refusal in words", async () => {
    fetchMock.mockResolvedValue(json(403, { error: "forbidden" }));
    render(<ProfileUploadForm collectorId={C1} namespaces={["security"]} />);

    await chooseAndSubmit(tarball());

    expect(await screen.findByRole("alert")).toHaveTextContent("You don't have permission to publish to security.");
  });

  it("refuses a file over 64 MiB without sending it", async () => {
    render(<ProfileUploadForm collectorId={C1} namespaces={["security"]} />);

    await chooseAndSubmit(tarball(64 * 1024 * 1024 + 1));

    expect(await screen.findByRole("alert")).toHaveTextContent("over the 64 MiB limit");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("asks for a file when none was chosen", async () => {
    const user = userEvent.setup();
    render(<ProfileUploadForm collectorId={C1} namespaces={["security"]} />);

    await user.click(screen.getByRole("button", { name: "Publish" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Choose a .tar.gz file");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
