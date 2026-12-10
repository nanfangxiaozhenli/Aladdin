import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { canAccessPluginUi } from "../src/lib/plugin-ui-access";

describe("plugin management UI visibility", () => {
    test("only admins can open plugin management UI", () => {
        expect(canAccessPluginUi("admin")).toBe(true);
        expect(canAccessPluginUi("user")).toBe(false);
        expect(canAccessPluginUi(undefined)).toBe(false);
    });

    test("sidebar, asset shortcut and direct plugin routes share the same rule", () => {
        const sidebar = readFileSync(new URL("../src/components/layout/workspace-sidebar-nav.tsx", import.meta.url), "utf8");
        const assets = readFileSync(new URL("../src/pages/assets/index.tsx", import.meta.url), "utf8");
        const router = readFileSync(new URL("../src/router.tsx", import.meta.url), "utf8");

        expect(sidebar).toContain('canAccessPluginUi(role) ? [{ ...toolItem("plugins", "/plugins")');
        expect(assets).toContain('showPluginUi ? [{ key: "eagle"');
        expect(router).toContain('<PluginUiForAdmin><RequireFeature feature="pluginCenterEnabled">{deferred(<PluginsPage />)}');
        expect(router).toContain('<PluginUiForAdmin><RequireFeature feature="pluginCenterEnabled">{deferred(<EagleLibraryPage />)}');
        expect(router).toContain('{ path: "plugins", element: <AdminPluginsPage /> }');
    });
});
