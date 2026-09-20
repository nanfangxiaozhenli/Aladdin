package canvas

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"

	"infinite-canvas/backend/internal/assets"
	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/model"
)

func directorTestPayload() map[string]any {
	return map[string]any{
		"id": "canvas", "revision": 0, "title": "Director", "nodes": []any{map[string]any{"id": "node"}},
		"directorDocuments": []any{map[string]any{
			"format": "yingce-director", "schemaVersion": 1, "sourceFormat": "director-desk", "sourceVersion": 3,
			"documentId": "document", "name": "Production", "editRevision": 1, "resources": []any{},
			"document": map[string]any{"name": "Production", "activeSceneId": "scene", "resources": []any{}, "scenes": []any{map[string]any{
				"id": "scene", "name": "Scene", "state": map[string]any{"duration": 3, "fps": 30, "aspect": "16:9", "entities": []any{}, "cuts": []any{}, "references": []any{}},
			}}},
		}},
		"directorBindings":       []any{map[string]any{"nodeId": "node", "documentId": "document", "sceneId": "scene"}},
		"directorLegacyArchives": []any{},
	}
}

func directorTestEnvelope(payload map[string]any) map[string]any {
	return payload["directorDocuments"].([]any)[0].(map[string]any)
}
func directorTestRaw(t *testing.T, payload any) json.RawMessage {
	t.Helper()
	raw, err := json.Marshal(payload)
	if err != nil {
		t.Fatal(err)
	}
	return raw
}

func TestDirectorSaveRejectsOldClientsAndStaleEdits(t *testing.T) {
	svc := newCanvasHistoryTestService(t)
	payload := directorTestPayload()
	if _, err := svc.UpsertUserCanvasProject("owner", directorTestRaw(t, payload)); err != nil {
		t.Fatal(err)
	}
	_, err := svc.UpsertUserCanvasProject("owner", json.RawMessage(`{"id":"canvas","revision":1,"nodes":[]}`))
	var appErr *kernel.AppError
	if !errors.As(err, &appErr) || appErr.Reason != "director_client_upgrade_required" {
		t.Fatalf("old client: %v", err)
	}
	payload["revision"] = 1
	directorTestEnvelope(payload)["name"] = "changed without revision"
	_, err = svc.UpsertUserCanvasProject("owner", directorTestRaw(t, payload))
	if !errors.As(err, &appErr) || appErr.Reason != "director_revision_conflict" {
		t.Fatalf("stale edit: %v", err)
	}
	directorTestEnvelope(payload)["editRevision"] = 2
	if _, err = svc.UpsertUserCanvasProject("owner", directorTestRaw(t, payload)); err != nil {
		t.Fatal(err)
	}
	stored, _ := svc.UserCanvasProject("owner", "canvas")
	if !strings.Contains(string(stored), "changed without revision") {
		t.Fatal("new version not saved")
	}
}

func TestDirectorPayloadValidation(t *testing.T) {
	tests := []struct {
		name   string
		mutate func(map[string]any)
	}{
		{"missing field", func(p map[string]any) { delete(p, "directorBindings") }},
		{"null list", func(p map[string]any) { p["directorLegacyArchives"] = nil }},
		{"unknown version", func(p map[string]any) { directorTestEnvelope(p)["sourceVersion"] = 4 }},
		{"duplicate document", func(p map[string]any) {
			p["directorDocuments"] = append(p["directorDocuments"].([]any), directorTestEnvelope(p))
		}},
		{"missing bound node", func(p map[string]any) { p["nodes"] = []any{} }},
		{"duplicate binding", func(p map[string]any) {
			p["directorBindings"] = append(p["directorBindings"].([]any), p["directorBindings"].([]any)[0])
		}},
		{"invalid fps", func(p map[string]any) {
			directorTestEnvelope(p)["document"].(map[string]any)["scenes"].([]any)[0].(map[string]any)["state"].(map[string]any)["fps"] = 25
		}},
		{"missing data reference", func(p map[string]any) {
			directorTestEnvelope(p)["document"].(map[string]any)["scenes"].([]any)[0].(map[string]any)["state"].(map[string]any)["references"] = []any{map[string]any{"id": "ref", "name": "Ref", "dataRef": "missing"}}
		}},
		{"legacy edit revival", func(p map[string]any) { p["directorScenes"] = []any{map[string]any{"id": "legacy"}} }},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			svc := newCanvasHistoryTestService(t)
			p := directorTestPayload()
			test.mutate(p)
			if _, err := svc.UpsertUserCanvasProject("owner", directorTestRaw(t, p)); err == nil {
				t.Fatal("invalid document accepted")
			}
		})
	}
}

func attachDirectorReference(p map[string]any) {
	doc := directorTestEnvelope(p)
	doc["resources"] = []any{map[string]any{"id": "reference-one", "kind": "reference", "resourceId": "resource-one", "storageKey": "resource:resource-one", "sha256": strings.Repeat("a", 64), "fileName": "ref.png", "mimeType": "image/png", "bytes": 5, "license": "user", "source": "", "copyright": ""}}
	doc["document"].(map[string]any)["scenes"].([]any)[0].(map[string]any)["state"].(map[string]any)["references"] = []any{map[string]any{"id": "ref", "name": "Ref", "dataRef": "reference-one"}}
}

func TestDirectorResourceOwnershipReadinessAndHistory(t *testing.T) {
	for _, test := range []struct {
		name, user string
		status     model.ResourceStatus
		size       int64
		success    bool
	}{
		{"owned", "owner", model.ResourceStatusReady, 5, true},
		{"foreign", "other", model.ResourceStatusReady, 5, false},
		{"pending", "owner", model.ResourceStatusPending, 5, false},
		{"changed bytes", "owner", model.ResourceStatusReady, 7, false},
	} {
		t.Run(test.name, func(t *testing.T) {
			svc := newCanvasHistoryTestService(t)
			if err := svc.repo.CreateResource(&model.Resource{ID: "resource-one", UserID: test.user, Status: test.status, Size: test.size}); err != nil {
				t.Fatal(err)
			}
			payload := directorTestPayload()
			attachDirectorReference(payload)
			_, err := svc.UpsertUserCanvasProject("owner", directorTestRaw(t, payload))
			if !test.success {
				if err == nil {
					t.Fatal("invalid ownership/readiness accepted")
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			payload["revision"] = 1
			payload["title"] = "changed"
			if _, err = svc.UpsertUserCanvasProject("owner", directorTestRaw(t, payload)); err != nil {
				t.Fatal(err)
			}
			list, err := svc.CanvasHistory("owner", "canvas")
			if err != nil || len(list.Snapshots) != 1 {
				t.Fatalf("history %#v: %v", list, err)
			}
			protected, err := svc.repo.CanvasHistoryReferencesObject(&model.Resource{ID: "resource-one", UserID: "owner"})
			if err != nil || !protected {
				t.Fatalf("history resource unprotected: %v %v", protected, err)
			}
			revision := int64(2)
			if _, err = svc.RestoreCanvasHistory("owner", "canvas", list.Snapshots[0].ID, &revision); err != nil {
				t.Fatal(err)
			}
			raw, _ := svc.UserCanvasProject("owner", "canvas")
			var restored directorPayload
			_ = json.Unmarshal(raw, &restored)
			if restored.Documents[0].DocumentID == "document" || restored.Bindings[0].DocumentID != restored.Documents[0].DocumentID {
				t.Fatal("restored identity/binding not rebased")
			}
		})
	}
}

func TestDirectorLegacyArchiveCannotBeDroppedOrChanged(t *testing.T) {
	svc := newCanvasHistoryTestService(t)
	legacy := map[string]any{"id": "legacy", "version": 1, "objects": []any{map[string]any{"name": "Original"}}}
	if _, err := svc.UpsertUserCanvasProject("owner", directorTestRaw(t, map[string]any{"id": "canvas", "revision": 0, "nodes": []any{}, "directorScenes": []any{legacy}})); err != nil {
		t.Fatal(err)
	}
	payload := directorTestPayload()
	payload["revision"] = 1
	if _, err := svc.UpsertUserCanvasProject("owner", directorTestRaw(t, payload)); err == nil {
		t.Fatal("legacy data erased")
	}
	archive := map[string]any{"id": "archive", "archivedAt": time.Now().UTC().Format(time.RFC3339Nano), "scene": legacy, "bindings": []any{}}
	payload["directorLegacyArchives"] = []any{archive}
	if _, err := svc.UpsertUserCanvasProject("owner", directorTestRaw(t, payload)); err != nil {
		t.Fatal(err)
	}
	payload["revision"] = 2
	archive["scene"] = map[string]any{"id": "legacy"}
	if _, err := svc.UpsertUserCanvasProject("owner", directorTestRaw(t, payload)); err == nil {
		t.Fatal("immutable archive changed")
	}
	list, _ := svc.CanvasHistory("owner", "canvas")
	revision := int64(2)
	if _, err := svc.RestoreCanvasHistory("owner", "canvas", list.Snapshots[0].ID, &revision); err != nil {
		t.Fatal(err)
	}
	raw, _ := svc.UserCanvasProject("owner", "canvas")
	var restored directorPayload
	_ = json.Unmarshal(raw, &restored)
	if len(restored.LegacyScenes) != 0 || len(restored.Archives) != 1 || len(restored.Documents) != 0 {
		t.Fatalf("old editor revived or archive lost: %s", raw)
	}
}

func TestDirectorReferencesExcludeSourceIDsAndShareIsPrivate(t *testing.T) {
	payload := directorTestPayload()
	attachDirectorReference(payload)
	doc := directorTestEnvelope(payload)
	sourceID := "model-" + strings.Repeat("b", 64)
	doc["document"].(map[string]any)["sourceProbe"] = map[string]any{"resourceId": sourceID}
	doc["outputs"] = []any{map[string]any{"resourceId": "output-one"}}
	refs := map[string]struct{}{}
	raw := directorTestRaw(t, payload)
	if err := assets.CollectOwnedDocumentReferences(string(raw), refs); err != nil {
		t.Fatal(err)
	}
	if len(refs) != 2 {
		t.Fatalf("source IDs mistaken for storage: %#v", refs)
	}
	if _, exists := refs[sourceID]; exists {
		t.Fatal("source model ID collected")
	}
	public, allowed, err := publicCanvasProject(&model.CanvasProject{PayloadJSON: string(raw)}, "share")
	if err != nil {
		t.Fatal(err)
	}
	publicRaw := directorTestRaw(t, public)
	if strings.Contains(string(publicRaw), "resource-one") || strings.Contains(string(publicRaw), "Production") || len(allowed) != 0 {
		t.Fatalf("private document/resource leaked: %s", publicRaw)
	}
}

func TestDirectorShareServiceProjectsOnlyPublishedCanvasData(t *testing.T) {
	svc := newCanvasHistoryTestService(t)
	payload := directorTestPayload()
	legacy := map[string]any{"id": "legacy", "version": 1, "objects": []any{map[string]any{"name": "private legacy"}}}
	payload["directorLegacyArchives"] = []any{map[string]any{
		"id": "archive", "archivedAt": time.Now().UTC().Format(time.RFC3339Nano), "scene": legacy, "bindings": []any{},
	}}
	if _, err := svc.UpsertUserCanvasProject("owner", directorTestRaw(t, payload)); err != nil {
		t.Fatal(err)
	}

	status, err := svc.CreateCanvasShare("owner", "canvas", CanvasShareRequest{})
	if err != nil {
		t.Fatal(err)
	}
	if !status.Enabled || status.Token == "" {
		t.Fatalf("share was not enabled: %#v", status)
	}
	shared, err := svc.PublicCanvasShare(status.Token)
	if err != nil {
		t.Fatal(err)
	}
	project := shared.Project
	for _, key := range []string{"directorDocuments", "directorBindings", "directorLegacyArchives", "directorScenes"} {
		items, ok := project[key].([]any)
		if !ok || len(items) != 0 {
			t.Fatalf("private director field %s leaked: %#v", key, project[key])
		}
	}
	encoded, _ := json.Marshal(project)
	for _, privateValue := range []string{"Production", "private legacy", "archive", "document"} {
		if strings.Contains(string(encoded), privateValue) {
			t.Fatalf("public share leaked private director value %q: %s", privateValue, encoded)
		}
	}
	if _, err := svc.PublicCanvasShare("wrong-token"); err == nil {
		t.Fatal("invalid share token accepted")
	}
	if _, err := svc.UserCanvasProject("stranger", "canvas"); err == nil {
		t.Fatal("foreign account read canvas")
	}
	if _, err := svc.CreateCanvasShare("stranger", "canvas", CanvasShareRequest{}); err == nil {
		t.Fatal("foreign account created a share for another user's canvas")
	}
}

func TestDirectorShareForeignAccountReturnsNotFound(t *testing.T) {
	svc := newCanvasHistoryTestService(t)
	if _, err := svc.UpsertUserCanvasProject("owner", directorTestRaw(t, directorTestPayload())); err != nil {
		t.Fatal(err)
	}
	checks := []func() error{
		func() error { _, err := svc.CanvasShareStatus("stranger", "canvas"); return err },
		func() error { _, err := svc.CreateCanvasShare("stranger", "canvas", CanvasShareRequest{}); return err },
		func() error { return svc.DeleteCanvasShare("stranger", "canvas") },
	}
	for _, check := range checks {
		var appErr *kernel.AppError
		if err := check(); !errors.As(err, &appErr) || appErr.Status != http.StatusNotFound {
			t.Fatalf("foreign share operation must return 404, got %v", err)
		}
	}
}
