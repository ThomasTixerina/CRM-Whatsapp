"use client";

import { useEffect } from "react";

export function ScrollToBottom({ count, targetId }: { count: number; targetId: string }) {
  useEffect(() => {
    const element = document.getElementById(targetId);
    if (element) element.scrollTop = element.scrollHeight;
  }, [count, targetId]);

  return null;
}
