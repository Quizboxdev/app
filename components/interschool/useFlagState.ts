"use client";

import { useEffect, useState } from "react";
import { loadFlags } from "@/lib/api/core";
import type { FeatureFlag } from "@/lib/core/config";

// null while the switches are loading, so a screen does not flash "not switched on" first. If they cannot be read, it stays off.
export function useFlagState(name: FeatureFlag): boolean | null {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => { let alive = true; void loadFlags().then((f) => { if (alive) setOn(f[name] === true); }).catch(() => { if (alive) setOn(false); }); return () => { alive = false; }; }, [name]);
  return on;
}
