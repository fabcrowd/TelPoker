"use client";

import { useEffect, useState } from "react";
import { loadFaucet } from "../../lib/onboarding/claim";
import { usableFaucet } from "../../lib/onboarding/directClaim";

/** Said only while the server can pay a claim straight into the lobby balance: a deployment without it must not promise it. */
export function DirectNote() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let live = true;
    void loadFaucet()
      .then((view) => usableFaucet(view, null))
      .then(({ view }) => live && setOn(view.enabled && view.direct !== undefined))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  return on ? <p>New players can get free chips here: sign one message in your wallet, with no fee.</p> : null;
}
