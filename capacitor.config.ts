import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "ai.jarvis.hud",
  appName: "JARVIS",
  webDir: "dist",
  backgroundColor: "#030c16",
  android: {
    allowMixedContent: false,
  },
  server: {
    androidScheme: "https",
  },
};

export default config;
