import type { LocalUser } from "@/stores/use-user-store";

export function canAccessPluginUi(role: LocalUser["role"] | undefined) {
    return role === "admin";
}
