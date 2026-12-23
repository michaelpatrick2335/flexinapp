import React from "react";
import { useTheme } from "@/lib/ThemeProvider";
import flexinLogo from "@/assets/flexin_logo.png";

/**
 * Flexin wordmark. Drawn as a solid-color mask (not an image with blur/tint
 * filters) so its edges stay sharp on high-density phone screens.
 */
export function Logo({ width, style }: { width: number | string; style?: React.CSSProperties }) {
  const t = useTheme();
  const mask = `url(${flexinLogo}) center / contain no-repeat`;
  return (
    <span
      role="img"
      aria-label="Flexin"
      style={{ display: "inline-block", width, aspectRatio: "2 / 1", background: t.name === "pink" ? t.accent : "#fff", WebkitMask: mask, mask, ...style }}
    />
  );
}
