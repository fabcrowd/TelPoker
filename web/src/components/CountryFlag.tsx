"use client";

import { countryName, isCountryCode, type CountryCode } from "@telcoinpoker/shared";
import { useEffect, useState } from "react";
import styles from "./CountryFlag.module.css";
import { FLAG_LOADERS } from "./flagLoaders";

/** SVG flag. Emoji flags do not render on Windows Chrome, so they are never used. */
export function CountryFlag({ code }: { code: string }) {
  if (!isCountryCode(code)) return null;
  return <Flag code={code} />;
}

/** The box has its full size from the first render, so nothing moves when the flag's own file arrives. */
function Flag({ code }: { code: CountryCode }) {
  const [loaded, setLoaded] = useState<{ code: CountryCode; svg: string } | null>(null);
  useEffect(() => {
    let current = true;
    FLAG_LOADERS[code]().then(
      (file) => {
        if (current) setLoaded({ code, svg: file.default });
      },
      // The file did not arrive (the connection dropped): the neutral box stays, and its label still names the country.
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [code]);
  const name = countryName(code);
  // The markup is a constant file of the country-flag-icons package, never user input.
  const svg = loaded?.code === code ? loaded.svg : "";
  return <span className={styles.flag} data-testid="country-flag" data-country={code} role="img" aria-label={name} title={name} dangerouslySetInnerHTML={{ __html: svg }} />;
}
