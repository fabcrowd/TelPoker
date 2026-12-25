import { describe, expect, it } from "vitest";
import { PRACTICE_DESCRIPTION, PRACTICE_TITLE } from "../../lib/site";
import { metadata } from "./page";

describe("/practice", () => {
  it("takes its title and description from the site's list", () => {
    expect(metadata).toMatchObject({ title: PRACTICE_TITLE, description: PRACTICE_DESCRIPTION });
  });
});
