import { devices } from "@playwright/test";
import { test } from "../support/cli.ts";
import { droppingTests } from "./dropping.ts";

// The cli project runs Chromium; these run again in WebKit, the engine of the macOS app.
test.use({ ...devices["Desktop Safari"], browserName: "webkit" });

droppingTests();
