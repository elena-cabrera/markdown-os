declare const __PLATFORM__: import("./platform/types.ts").PlatformKind;
/** Version of the app, replaced at build time. */
declare const __APP_VERSION__: string;

interface Window {
  /** Boot payload inlined into the page by a shell that already knows it. */
  __MDOS_BOOT__?: import("./platform/types.ts").Boot;
}

declare module "#platform" {
  export default function createPlatform():
    | import("./platform/types.ts").Platform
    | Promise<import("./platform/types.ts").Platform>;
}
