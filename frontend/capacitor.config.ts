import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.hianoter.app",
  appName: "HiAnoter",
  webDir: "dist-android/web",
  backgroundColor: "#F5F2ED",
  android: {
    // O app embarca um servidor local (127.0.0.1) e também pode apontar para um
    // servidor na rede do usuário via HTTP puro — por isso o mixed content é
    // liberado apenas no WebView nativo.
    allowMixedContent: true,
    backgroundColor: "#F5F2ED",
  },
  server: {
    // https://localhost => contexto seguro (obrigatório para getUserMedia/microfone).
    androidScheme: "https",
    hostname: "localhost",
  },
  plugins: {
    SplashScreen: {
      launchAutoHide: true,
      backgroundColor: "#14120E",
      showSpinner: false,
      androidScaleType: "CENTER_CROP",
    },
  },
};

export default config;
