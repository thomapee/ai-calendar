"use client";

import { useCallback, useEffect, useState } from "react";
import { guardReply, zhConverters, type ZhConverters } from "@/lib/zh-guard";

let loaded: ZhConverters | null = null;
let loading: Promise<ZhConverters> | null = null;

/** OpenCC's tables are large: loaded on /agent only, once per page. */
function loadConverters(): Promise<ZhConverters> {
  loading ??= import("opencc-js/cn2t").then((m) => (loaded = zhConverters(m)));
  return loading;
}

/** Converts Simplified clauses of an agent reply; the identity until OpenCC has loaded. */
export function useZhGuard(): (text: string) => string {
  const [conv, setConv] = useState<ZhConverters | null>(loaded);
  useEffect(() => {
    if (conv) return;
    let live = true;
    loadConverters()
      .then((c) => {
        if (live) setConv(c);
      })
      .catch(() => {
        loading = null;
      });
    return () => {
      live = false;
    };
  }, [conv]);
  return useCallback(
    (text: string) => (conv ? guardReply(text, conv) : text),
    [conv],
  );
}
