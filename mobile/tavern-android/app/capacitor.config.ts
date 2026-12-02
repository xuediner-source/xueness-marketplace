import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.xueness.tavern",
  appName: "Xueness 酒馆",
  webDir: "dist",
  // The app talks to the PC relay over plain HTTP at a LAN or Tailscale address the user pairs with. Android's
  // network security config cannot limit cleartext to private IP ranges, so cleartext stays allowed; the app only
  // ever contacts the paired relay. The page itself is served from http://localhost, so fetches to an http://
  // relay are not mixed content and `allowMixedContent` is not needed.
  server: {
    androidScheme: "http",
    cleartext: true,
  },
};

export default config;
