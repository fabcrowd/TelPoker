// The server's half of the table numbers: an old link is redirected before anything of the old table shows, and the title
// names the table as people know it.
import { redirect } from "next/navigation";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getMeIfKnown, serverApi } from "../lib/server-api";
import TableRoute, { generateMetadata } from "./table/[id]/page";

vi.mock("next/navigation", () => ({ useRouter: () => ({}), redirect: vi.fn(), notFound: vi.fn() }));
vi.mock("../lib/server-api", () => ({ getMeIfKnown: vi.fn(async () => ({ me: null, known: true })), serverApi: vi.fn() }));

const listed = (tables: { id: number; number?: number }[]): void => void vi.mocked(serverApi).mockResolvedValue({ data: tables, meta: undefined } as never);
const route = (id: string, query: Record<string, string> = {}) => TableRoute({ params: Promise.resolve({ id }), searchParams: Promise.resolve(query) });

afterEach(() => void vi.mocked(redirect).mockClear());

describe("the table route and table numbers", () => {
  it("redirects an old link to the table with that number, keeping the query", async () => {
    vi.mocked(getMeIfKnown).mockResolvedValue({ me: null, known: true });
    listed([{ id: 11, number: 1 }]);
    await route("1", { from: "invite" });
    expect(redirect).toHaveBeenCalledWith("/table/11?from=invite");
  });

  it("names the table by its number in the page and its title", async () => {
    listed([{ id: 11, number: 1 }]);
    expect((await route("11")).props.initialNumber).toBe(1);
    expect((await generateMetadata({ params: Promise.resolve({ id: "11" }) })).title).toBe("Table 1");
    expect(redirect).not.toHaveBeenCalled();
  });

  it("goes by the id while the list cannot be read", async () => {
    vi.mocked(serverApi).mockRejectedValue(new Error("down"));
    expect((await route("1")).props.initialNumber).toBe(1);
    expect(redirect).not.toHaveBeenCalled();
  });
});
