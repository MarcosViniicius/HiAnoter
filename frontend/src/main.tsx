import React from "react";
import ReactDOM from "react-dom/client";
import { onlineManager, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "@fontsource-variable/instrument-sans";
import "@fontsource-variable/fraunces";
import "@fontsource-variable/jetbrains-mono";
import "katex/dist/katex.min.css";
import App from "./App";
import "./index.css";
import "./liquid.css";
import "./startup.css";
import { installNativeLinkHandler } from "@/lib/native-files";
import { LaunchAnimation } from "@/components/LaunchAnimation";
import { isEmbeddedServer, isNativeApp } from "@/lib/platform";

// No app Android, intercepta downloads/links para usar os recursos nativos
// (folha de compartilhamento e navegador do sistema). Na web não faz nada.
installNativeLinkHandler();

if (isNativeApp()) {
  onlineManager.setEventListener((setOnline) => {
    const sync = () => setOnline(isEmbeddedServer() || navigator.onLine);
    const events = ["online", "offline", "hinoter:server-changed"];
    events.forEach((event) => window.addEventListener(event, sync));
    sync();
    return () => events.forEach((event) => window.removeEventListener(event, sync));
  });
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: true,
      refetchOnReconnect: true,
      staleTime: 10_000,
      gcTime: 3 * 60 * 1000, // 3 minutos: descarta dados inativos de gravações fechadas da RAM
    },
  },
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
      <LaunchAnimation />
    </QueryClientProvider>
  </React.StrictMode>,
);
