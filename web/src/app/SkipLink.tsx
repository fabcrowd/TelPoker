import { HideAtTable } from "./HideAtTable";

/** Lets a keyboard user pass the site header. The table page has no header, so no link there. */
export function SkipLink() {
  return (
    <HideAtTable>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
    </HideAtTable>
  );
}
