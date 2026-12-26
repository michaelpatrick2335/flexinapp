import { createRoot } from "react-dom/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "./lib/queryClient";
import { initRevenueCat } from "./lib/iap";
import { ThemeProvider } from "./lib/ThemeProvider";
import { restoreCache, persistCache } from "./lib/cache";
import App from "./App";
import "@fontsource-variable/inter/wght.css";
import "./index.css";

if (!window.location.hash) {
  window.location.hash = "#/";
}

// Initialize RevenueCat on iOS (no-op on web). Safe to fire-and-forget.
initRevenueCat().catch((err) => console.warn("RevenueCat init failed:", err));

restoreCache();
persistCache();

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={queryClient}>
    <ThemeProvider>
      <App />
    </ThemeProvider>
  </QueryClientProvider>
);
