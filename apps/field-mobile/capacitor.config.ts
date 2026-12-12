import type { CapacitorConfig } from "@capacitor/cli";

/**
 * Production flavour identity: `com.irontorque.ops`.
 * Dev/staging suffixes (`.dev` / `.staging`) are applied in
 * `android/app/build.gradle` productFlavors so all three flavours can be
 * installed side-by-side on one device / Play tester track.
 */
const config: CapacitorConfig = {
  appId: "com.irontorque.ops",
  appName: "IronTorque Field Ops",
  webDir: "dist",
  server: {
    androidScheme: "https",
  },
};

export default config;
