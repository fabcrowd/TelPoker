"use client";

import { useEffect, useRef, useState, type HTMLAttributes } from "react";
import { unitText } from "../../lib/table/amounts";
import { countFrame } from "../../lib/table/countUp";
import { dur, motionMult } from "../../lib/table/motion";

const COUNT_MS = 600;

/**
 * A TEL amount that counts to its new value (prototype countUp: ease-out cubic, from the previous exact value to the new one, every frame written with the final value's precision).
 * `data-wei` holds the exact confirmed value from the first frame, so a reader never needs the animated text. `format` writes the number (TEL unless given).
 */
export function CountText({ wei, format = unitText, children, ...rest }: { wei: string; format?: (wei: string) => string } & HTMLAttributes<HTMLSpanElement>) {
  const [shown, setShown] = useState(wei);
  const from = useRef(wei);
  useEffect(() => {
    const start = BigInt(from.current);
    const end = BigInt(wei);
    from.current = wei;
    const total = dur(COUNT_MS);
    if (total <= 0 || start === end || motionMult() <= 0 || typeof requestAnimationFrame !== "function") {
      setShown(wei);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const step = (now: number): void => {
      const p = Math.min(1, (now - t0) / total);
      setShown(countFrame(start, end, p).toString());
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [wei]);
  return (
    <span {...rest} data-wei={wei}>
      {format(shown)}
      {children}
    </span>
  );
}
