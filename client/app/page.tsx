"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import BattleView from "@/components/BattleView";
import FanGate from "@/components/FanGate";

/**
 * Battles is the front page (2 Jan 2027); Discover moved to /discover.
 *
 * Every song link shared before then is /?track=..., and so are the ones in
 * artists' emails and on their graphics, so those still open in Discover. So
 * do /?genre= and the return from buying Spotlights, /?spotlights=.
 */
const FOR_DISCOVER = ["track", "genre", "spotlights"];

function Front() {
  const router = useRouter();
  const [onward] = useState(() => {
    if (typeof window === "undefined") return null;
    const q = new URLSearchParams(window.location.search);
    return FOR_DISCOVER.some((k) => q.has(k)) ? `/discover?${q}` : null;
  });
  useEffect(() => {
    if (onward) router.replace(onward);
  }, [onward, router]);

  return onward ? <div className="bg-bg h-viewport" /> : <BattleView />;
}

export default function Home() {
  return <FanGate>{() => <Front />}</FanGate>;
}
