import { http } from "./request";

export type NewApiCatalogHealthCheck = {
    checkedAt: string;
    status: string;
    latencyMs?: number;
    errorCode?: string;
};

export type NewApiCatalogOffering = {
    offeringId: string;
    displayName: string;
    provider: string;
    group: string;
    model: string;
    capabilities: string[];
    protocol: string;
    enabled: boolean;
    visible: boolean;
    configVersion: string;
    status: "healthy" | "degraded" | "unhealthy" | "disabled" | "unknown";
    health: {
        status: "healthy" | "degraded" | "unhealthy" | "disabled" | "unknown";
        checkedAt?: string;
        latencyMs?: number;
        endpointPingMs?: number;
        availability7d?: number;
        recentChecks: NewApiCatalogHealthCheck[];
    };
    billing: {
        currency: string;
        mode: string;
        inputPrice: number;
        outputPrice: number;
        maxQuota: number;
    };
    inputSchema: {
        version: string;
        supportsPrompt: boolean;
        supportsReferenceImage: boolean;
        supportsReferenceVideo: boolean;
        supportsAspectRatio: boolean;
        supportsSize: boolean;
        supportsBatch: boolean;
    };
};

export type NewApiCatalog = {
    version: string;
    generatedAt: string;
    expiresAt: string;
    refreshAfterSeconds: number;
    offerings: NewApiCatalogOffering[];
};

export type NewApiImageCreateRequest = {
    offeringId: string;
    prompt: string;
    size?: string;
    quality?: string;
    responseFormat?: "url" | "b64_json";
};

export type NewApiImageCreateResponse = {
    submission: {
        taskId: string;
        state: string;
        model: string;
        capability: string;
        offeringId?: string;
    };
    response: {
        created?: number;
        data?: Array<{ url?: string; b64_json?: string }>;
    } | null;
};

export function getNewApiCatalog(params?: { capability?: string; status?: string }, signal?: AbortSignal) {
    return http.get<NewApiCatalog>("/newapi/catalog", { params, signal });
}

export function getNewApiCatalogOffering(offeringId: string, signal?: AbortSignal) {
    return http.get<NewApiCatalogOffering>(`/newapi/catalog/offerings/${encodeURIComponent(offeringId)}`, { signal });
}

export function createNewApiImage(request: NewApiImageCreateRequest, signal?: AbortSignal) {
    return http.post<NewApiImageCreateResponse>("/newapi/images", request, { signal });
}

export function createNewApiImageEdit(request: { offeringId: string; prompt: string; images: File[]; size?: string; quality?: string; responseFormat?: "url" | "b64_json" }, signal?: AbortSignal) {
    const form = new FormData();
    form.set("offeringId", request.offeringId);
    form.set("prompt", request.prompt);
    form.set("n", "1");
    form.set("response_format", request.responseFormat || "url");
    if (request.size) form.set("size", request.size);
    if (request.quality) form.set("quality", request.quality);
    request.images.forEach((image) => form.append("image[]", image, image.name || "reference-image"));
    return http.post<NewApiImageCreateResponse>("/newapi/images/edits", form, { signal });
}
