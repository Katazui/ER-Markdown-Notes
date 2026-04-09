/**
 * Mock Even App bridge for running without hardware.
 * When the page is loaded inside Even App WebView, the real bridge is injected
 * and this mock is not used.
 */

import type {
  EvenAppBridge,
  CreateStartUpPageContainer as CreateStartUpPageContainerType,
} from "@evenrealities/even_hub_sdk";

const noop = () => {};

function createMockBridge(): EvenAppBridge {
  return {
    getUserInfo: () =>
      Promise.resolve({
        uid: 0,
        name: "Demo User",
        avatar: "",
        country: "",
        toJson: () => ({}),
      }),
    getDeviceInfo: () =>
      Promise.resolve({
        model: "g2",
        sn: "MOCK-SN",
        status: {
          sn: "MOCK-SN",
          connectType: "connected",
          batteryLevel: 100,
          toJson: () => ({}),
          isNone: () => false,
          isConnected: () => true,
          isConnecting: () => false,
          isDisconnected: () => false,
          isConnectionFailed: () => false,
        },
        updateStatus: noop,
        isGlasses: () => true,
        isRing: () => false,
      }),
    setLocalStorage: () => Promise.resolve(true),
    getLocalStorage: () => Promise.resolve(""),
    createStartUpPageContainer: (container: CreateStartUpPageContainerType) => {
      console.log("[mock] createStartUpPageContainer", container);
      return Promise.resolve(0);
    },
    rebuildPageContainer: () => Promise.resolve(true),
    updateImageRawData: () => Promise.resolve(0),
    textContainerUpgrade: () => Promise.resolve(true),
    shutDownPageContainer: () => Promise.resolve(true),
    onDeviceStatusChanged: () => noop,
    onEvenHubEvent: () => noop,
  } as unknown as EvenAppBridge;
}

export function installMockBridge(): void {
  if (typeof window === "undefined") return;
  const w = window as unknown as Record<string, unknown>;
  if (w.EvenAppBridge) return;

  const mock = createMockBridge();
  w.EvenAppBridge = { getInstance: () => mock };
  (window as Window).dispatchEvent(new CustomEvent("evenAppBridgeReady"));
}

// Install mock when this module is loaded (e.g. in dev without Even App).
installMockBridge();
