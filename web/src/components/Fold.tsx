import type { ReactNode } from "react";

interface FoldProps {
  summary: ReactNode;
  id?: string;
  defaultOpen?: boolean;
  children: ReactNode;
}

/** A native details element, so the keyboard and the browser's find-in-page open it. Its look is `.fold` in globals.css. */
export function Fold({ summary, id, defaultOpen, children }: FoldProps) {
  return (
    <details id={id} className="fold" open={defaultOpen}>
      <summary>{summary}</summary>
      <div className="fold-body">{children}</div>
    </details>
  );
}
