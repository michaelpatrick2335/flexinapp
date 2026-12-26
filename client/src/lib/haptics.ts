import { Capacitor } from "@capacitor/core";
import { Haptics, ImpactStyle } from "@capacitor/haptics";

/** Light tap you can feel, iPhone app only. Never throws. */
export function tap(style: "light" | "medium" = "light") {
  if (!Capacitor.isNativePlatform()) return;
  Haptics.impact({ style: style === "medium" ? ImpactStyle.Medium : ImpactStyle.Light }).catch(() => {});
}
