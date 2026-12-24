import { useEffect } from "react";
import { turnTitle } from "../pageTitles";

/** Marks the browser tab while it is the player's turn, so that they see it from another tab. */
export function useTurnTitle(myTurn: boolean): void {
  useEffect(() => {
    if (!myTurn) return;
    const before = document.title;
    const marked = turnTitle(before);
    document.title = marked;
    return () => {
      // A navigation may have set the next page's title in between.
      if (document.title === marked) document.title = before;
    };
  }, [myTurn]);
}
