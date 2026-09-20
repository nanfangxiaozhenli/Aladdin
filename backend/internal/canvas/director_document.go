package canvas

import (
	"encoding/json"
	"net/http"
	"reflect"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"infinite-canvas/backend/internal/assets"
	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/repository"
)

const directorResourceLimit = 512
const directorResourceBytes = 100 << 20
const directorDocumentBytes = 256 << 20

var directorID = regexp.MustCompile(`^[\p{L}\p{N}_:.-]{1,200}$`)
var directorHash = regexp.MustCompile(`^[a-f0-9]{64}$`)

type directorResource struct {
	ID         string `json:"id"`
	Kind       string `json:"kind"`
	ResourceID string `json:"resourceId"`
	StorageKey string `json:"storageKey"`
	SHA256     string `json:"sha256"`
	FileName   string `json:"fileName"`
	MimeType   string `json:"mimeType"`
	Bytes      int64  `json:"bytes"`
	License    string `json:"license"`
	Source     string `json:"source"`
	Copyright  string `json:"copyright"`
}

type directorEnvelope struct {
	Format        string `json:"format"`
	SchemaVersion int    `json:"schemaVersion"`
	SourceFormat  string `json:"sourceFormat"`
	SourceVersion int    `json:"sourceVersion"`
	DocumentID    string `json:"documentId"`
	Name          string `json:"name"`
	EditRevision  int64  `json:"editRevision"`
	Document      struct {
		Name          string           `json:"name"`
		ActiveSceneID string           `json:"activeSceneId"`
		Resources     []map[string]any `json:"resources"`
		Media         []map[string]any `json:"media"`
		Scenes        []struct {
			ID     string         `json:"id"`
			Name   string         `json:"name"`
			State  map[string]any `json:"state"`
			Origin *struct {
				State map[string]any `json:"state"`
			} `json:"origin"`
		} `json:"scenes"`
	} `json:"document"`
	Resources []directorResource `json:"resources"`
	Outputs   []directorOutput   `json:"outputs,omitempty"`
}

type directorOutput struct {
	OperationID  string  `json:"operationId"`
	DocumentID   string  `json:"documentId"`
	SceneID      string  `json:"sceneId"`
	EditRevision int64   `json:"editRevision"`
	CameraID     string  `json:"cameraId,omitempty"`
	Start        float64 `json:"start"`
	End          float64 `json:"end"`
	CreatedAt    string  `json:"createdAt"`
	MimeType     string  `json:"mimeType"`
	ResourceID   string  `json:"resourceId"`
	StorageKey   string  `json:"storageKey"`
	NodeID       string  `json:"nodeId"`
	Kind         string  `json:"kind"`
}

type directorBinding struct {
	NodeID     string `json:"nodeId"`
	DocumentID string `json:"documentId"`
	SceneID    string `json:"sceneId"`
}

type directorArchive struct {
	ID         string            `json:"id"`
	ArchivedAt string            `json:"archivedAt"`
	Scene      json.RawMessage   `json:"scene"`
	Bindings   []json.RawMessage `json:"bindings"`
}

type directorPayload struct {
	Documents    []directorEnvelope `json:"directorDocuments"`
	Bindings     []directorBinding  `json:"directorBindings"`
	Archives     []directorArchive  `json:"directorLegacyArchives"`
	LegacyScenes []json.RawMessage  `json:"directorScenes"`
	Nodes        []struct {
		ID string `json:"id"`
	} `json:"nodes"`
}

func directorError(status int, reason, message string) error {
	err := kernel.NewAppError(status, message)
	err.Reason = kernel.ErrorReason(reason)
	return err
}

func hasDirectorContract(raw string) bool {
	var fields map[string]json.RawMessage
	_ = json.Unmarshal([]byte(raw), &fields)
	return fields["directorDocuments"] != nil || fields["directorBindings"] != nil || fields["directorLegacyArchives"] != nil
}

// All writers (browser, agent and history) pass through the same versioned save.
// Resource IDs returned here are rechecked under database row locks by the save transaction.
func validateDirectorDocument(repo *repository.Repository, before *model.CanvasProject, after *model.CanvasProject) ([]string, error) {
	upgraded := hasDirectorContract(after.PayloadJSON)
	if before != nil && hasDirectorContract(before.PayloadJSON) && !upgraded {
		return nil, directorError(http.StatusConflict, "director_client_upgrade_required", "此画布已升级新版导演台，请保留草稿并重新加载，旧客户端不能覆盖工程")
	}
	if !upgraded {
		return nil, nil
	}
	if strings.TrimSpace(after.UserID) == "" || strings.TrimSpace(after.ID) == "" { return nil, kernel.Unauthorized("导演工程保存需要当前账号和画布") }
	var fields map[string]json.RawMessage
	if json.Unmarshal([]byte(after.PayloadJSON), &fields) != nil {
		return nil, kernel.BadAuthRequest("导演工程格式错误")
	}
	for _, key := range []string{"directorDocuments", "directorBindings", "directorLegacyArchives"} {
		value := strings.TrimSpace(string(fields[key]))
		if !strings.HasPrefix(value, "[") {
			return nil, directorError(http.StatusConflict, "director_client_upgrade_required", "新版导演工程字段缺失，请保留草稿并重新加载")
		}
	}
	var envelopeFields []map[string]json.RawMessage
	if err := json.Unmarshal(fields["directorDocuments"], &envelopeFields); err != nil { return nil, kernel.BadAuthRequest("导演工程列表格式错误") }
	for _, envelope := range envelopeFields {
		for key := range envelope { if !containsDirectorString([]string{"format","schemaVersion","sourceFormat","sourceVersion","documentId","name","editRevision","document","resources","outputs"},key) { return nil,kernel.BadAuthRequest("导演工程包含未知封套字段") } }
		var document map[string]json.RawMessage
		if err := json.Unmarshal(envelope["document"], &document); err != nil { return nil, kernel.BadAuthRequest("导演工程内容格式错误") }
		for key := range document { if !containsDirectorString([]string{"name","activeSceneId","resources","media","scenes"},key) { return nil,kernel.BadAuthRequest("导演工程云端内容含未知字段或内嵌格式") } }
	}
	var payload directorPayload
	if json.Unmarshal([]byte(after.PayloadJSON), &payload) != nil {
		return nil, kernel.BadAuthRequest("导演工程字段格式错误")
	}
	if len(payload.LegacyScenes) != 0 {
		return nil, kernel.BadAuthRequest("旧导演工程必须原样归档，不能与新版编辑数据并存")
	}
	previous := directorPayload{}
	if before != nil && json.Unmarshal([]byte(before.PayloadJSON), &previous) != nil {
		return nil, kernel.BadAuthRequest("已有导演工程无法解析，已停止覆盖")
	}
	if err := validateDirectorArchives(previous, payload); err != nil {
		return nil, err
	}
	documents := map[string]map[string]bool{}
	resourceEntries := map[string]directorResource{}
	oldDocuments := map[string]directorEnvelope{}
	for _, doc := range previous.Documents {
		oldDocuments[doc.DocumentID] = doc
	}
	for _, doc := range payload.Documents {
		if documents[doc.DocumentID] != nil {
			return nil, kernel.BadAuthRequest("导演工程 ID 重复")
		}
		scenes, err := validateDirectorEnvelope(doc)
		if err != nil {
			return nil, err
		}
		documents[doc.DocumentID] = scenes
		if old, exists := oldDocuments[doc.DocumentID]; exists {
			nextContent := doc
			old.Outputs, nextContent.Outputs = nil, nil
			if doc.EditRevision < old.EditRevision || (doc.EditRevision == old.EditRevision && !reflect.DeepEqual(nextContent, old)) {
				return nil, directorError(http.StatusConflict, "director_revision_conflict", "导演工程编辑版本已变化，请保留草稿并重新加载")
			}
		}
		for _, resource := range doc.Resources {
			if prior, exists := resourceEntries[resource.ResourceID]; exists && prior.Bytes > 0 && (prior.Bytes != resource.Bytes || prior.SHA256 != resource.SHA256) {
				return nil, kernel.BadAuthRequest("导演资源清单信息冲突")
			}
			resourceEntries[resource.ResourceID] = resource
		}
		operations := map[string]bool{}
		for _, output := range doc.Outputs {
			_, timestampErr := time.Parse(time.RFC3339Nano, output.CreatedAt)
			if !directorID.MatchString(output.OperationID) || operations[output.OperationID] || output.DocumentID != doc.DocumentID || !directorID.MatchString(output.SceneID) || !directorID.MatchString(output.NodeID) || output.EditRevision < 0 || output.EditRevision > doc.EditRevision || output.Start < 0 || output.End < output.Start || output.End > 86400 || timestampErr != nil || assets.ValidID(output.ResourceID) == "" || output.StorageKey != "resource:"+output.ResourceID {
				return nil, kernel.BadAuthRequest("导演台输出记录标识、范围或版本无效")
			}
			if (output.Kind == "image" && !containsDirectorString([]string{"image/png", "image/jpeg", "image/webp"}, output.MimeType)) || (output.Kind == "video" && !containsDirectorString([]string{"video/mp4", "video/webm"}, output.MimeType)) || (output.Kind != "image" && output.Kind != "video") {
				return nil, kernel.BadAuthRequest("导演台输出 MIME 与类型不匹配")
			}
			operations[output.OperationID] = true
			if _, exists := resourceEntries[output.ResourceID]; !exists {
				resourceEntries[output.ResourceID] = directorResource{ResourceID: output.ResourceID}
			}
		}
	}
	nodes := map[string]bool{}
	for _, node := range payload.Nodes {
		nodes[node.ID] = true
	}
	boundNodes, boundScenes := map[string]bool{}, map[string]bool{}
	for _, binding := range payload.Bindings {
		key := binding.DocumentID + "\x00" + binding.SceneID
		if !nodes[binding.NodeID] || !documents[binding.DocumentID][binding.SceneID] || boundNodes[binding.NodeID] || boundScenes[key] {
			return nil, kernel.BadAuthRequest("导演台节点绑定缺失、重复或指向不存在的戏段")
		}
		boundNodes[binding.NodeID], boundScenes[key] = true, true
	}
	ids := map[string]struct{}{}
	for id := range resourceEntries {
		ids[id] = struct{}{}
	}
	owned, err := repo.ResourcesForUserIDs(after.UserID, assets.SortedIDs(ids))
	if err != nil {
		return nil, err
	}
	if len(owned) != len(ids) {
		return nil, directorError(http.StatusForbidden, "director_resource_unavailable", "导演工程引用了不存在或无权访问的资源")
	}
	for _, resource := range owned {
		if resource.Status != model.ResourceStatusReady || (resourceEntries[resource.ID].Bytes > 0 && resource.Size != resourceEntries[resource.ID].Bytes) {
			return nil, directorError(http.StatusConflict, "director_resource_unavailable", "导演工程资源未就绪或大小已变化，请重新上传")
		}
	}
	return assets.SortedIDs(ids), nil
}

func validateDirectorEnvelope(doc directorEnvelope) (map[string]bool, error) {
	invalid := func(message string) (map[string]bool, error) {
		return nil, kernel.BadAuthRequest("导演工程：" + message)
	}
	if doc.Format != "yingce-director" || doc.SchemaVersion != 1 || doc.SourceFormat != "director-desk" || doc.SourceVersion != 3 {
		return invalid("不支持的封套版本")
	}
	if !directorID.MatchString(doc.DocumentID) || !directorName(doc.Name) || doc.EditRevision < 0 || doc.EditRevision > 9007199254740991 {
		return invalid("工程标识、名称或编辑版本无效")
	}
	if len(doc.Document.Scenes) == 0 || doc.Document.Resources == nil || doc.Resources == nil || len(doc.Resources) > directorResourceLimit {
		return invalid("需要戏段和资源列表，最多 512 项资源")
	}
	manifest := map[string]directorResource{}
	used := map[string]bool{}
	sourceIDs := map[string]bool{"model-77d40145d15514e5613ea58a3730967ea21d8cac7bb66131c3f4016688417bd9": true}
	var bytes int64
	for _, entry := range doc.Resources {
		if !directorID.MatchString(entry.ID) || entry.ResourceID == "" || assets.ValidID(entry.ResourceID) != entry.ResourceID || entry.StorageKey != "resource:"+entry.ResourceID || !directorHash.MatchString(entry.SHA256) || entry.Bytes <= 0 || entry.Bytes > directorResourceBytes || entry.FileName == "" || len(entry.FileName) > 1000 || len(entry.License) > 10000 || len(entry.Source) > 10000 || len(entry.Copyright) > 10000 {
			return invalid("资源标识、哈希、大小或来源无效")
		}
		if _, exists := manifest[entry.ID]; exists {
			return invalid("逻辑资源 ID 重复")
		}
		switch entry.Kind {
		case "model-package":
			if entry.MimeType != "application/json" {
				return invalid("模型包必须使用 application/json")
			}
		case "media", "reference":
			if !containsDirectorString([]string{"image/png", "image/jpeg", "image/webp", "video/mp4", "video/webm"}, entry.MimeType) || (entry.Kind == "reference" && !strings.HasPrefix(entry.MimeType, "image/")) {
				return invalid("媒体类型无效")
			}
		default:
			return invalid("未知资源类型")
		}
		bytes += entry.Bytes
		if bytes > directorDocumentBytes {
			return invalid("资源总量超过 256 MiB")
		}
		manifest[entry.ID] = entry
	}
	for _, resource := range doc.Document.Resources {
		ref, _ := resource["packageRef"].(string)
		id, _ := resource["id"].(string)
		if manifest[ref].Kind != "model-package" || resource["package"] != nil || id != "model-"+manifest[ref].SHA256 {
			return invalid("模型包必须引用外置资源")
		}
		used[ref], sourceIDs[id] = true, true
	}
	for _, media := range doc.Document.Media {
		ref, _ := media["dataRef"].(string)
		id, _ := media["id"].(string)
		if manifest[ref].Kind != "media" || media["data"] != nil || media["mime"] != manifest[ref].MimeType || !strings.HasPrefix(id, "media-") || !directorHash.MatchString(strings.TrimPrefix(id, "media-")) || sourceIDs[id] {
			return invalid("媒体必须引用外置资源")
		}
		used[ref], sourceIDs[id] = true, true
	}
	scenes := map[string]bool{}
	for _, scene := range doc.Document.Scenes {
		if !directorID.MatchString(scene.ID) || scenes[scene.ID] || !directorName(scene.Name) {
			return invalid("戏段标识重复或名称无效")
		}
		if err := validateDirectorSceneState(scene.State, manifest, used, sourceIDs); err != nil {
			return nil, err
		}
		if scene.Origin != nil {
			if err := validateDirectorSceneState(scene.Origin.State, manifest, used, sourceIDs); err != nil {
				return nil, err
			}
		}
		scenes[scene.ID] = true
	}
	if !scenes[doc.Document.ActiveSceneID] {
		return invalid("活动戏段不存在")
	}
	if len(used) != len(manifest) {
		return invalid("资源清单包含未使用条目")
	}
	return scenes, nil
}

func validateDirectorSceneState(state map[string]any, manifest map[string]directorResource, used map[string]bool, sourceIDs map[string]bool) error {
	for key := range state {
		if !containsDirectorString([]string{"duration", "fps", "aspect", "room", "entities", "cuts", "references", "production", "floors", "zones", "editorView", "creationMode", "referenceLabels", "lighting"}, key) {
			return kernel.BadAuthRequest("导演戏段含未知字段或嵌套资源")
		}
	}
	duration, ok := state["duration"].(float64)
	fps, fpsOK := state["fps"].(float64)
	aspect, _ := state["aspect"].(string)
	if !ok || duration <= 0 || duration > 86400 || !fpsOK || !containsDirectorNumber([]float64{24, 30, 50, 59, 60, 90, 120}, fps) || !containsDirectorString([]string{"9:16", "16:9", "21:9", "3:4", "4:3", "1:1"}, aspect) {
		return kernel.BadAuthRequest("导演戏段时长、帧率或画幅无效")
	}
	if _, ok := state["entities"].([]any); !ok {
		return kernel.BadAuthRequest("导演戏段对象列表无效")
	}
	references, ok := state["references"].([]any)
	if !ok {
		return kernel.BadAuthRequest("导演戏段参考图列表无效")
	}
	for _, item := range references {
		reference, ok := item.(map[string]any)
		if !ok {
			return kernel.BadAuthRequest("导演参考图格式无效")
		}
		ref, _ := reference["dataRef"].(string)
		if manifest[ref].Kind != "reference" || reference["data"] != nil {
			return kernel.BadAuthRequest("导演参考图必须引用外置资源")
		}
		used[ref] = true
	}
	if !directorSourceReferencesValid(state, sourceIDs) {
		return kernel.BadAuthRequest("导演场景引用了不存在的源模型或媒体")
	}
	return nil
}

func directorSourceReferencesValid(value any, sourceIDs map[string]bool) bool {
	switch item := value.(type) {
	case map[string]any:
		for key, child := range item {
			if key == "resourceId" {
				id, ok := child.(string)
				if !ok || !sourceIDs[id] {
					return false
				}
			}
			if !directorSourceReferencesValid(child, sourceIDs) {
				return false
			}
		}
	case []any:
		for _, child := range item {
			if !directorSourceReferencesValid(child, sourceIDs) {
				return false
			}
		}
	}
	return true
}

func validateDirectorArchives(previous, current directorPayload) error {
	archives := map[string]directorArchive{}
	for _, archive := range current.Archives {
		_, err := time.Parse(time.RFC3339Nano, archive.ArchivedAt)
		if !directorID.MatchString(archive.ID) || err != nil || len(archive.Scene) == 0 || string(archive.Scene) == "null" || archive.Bindings == nil {
			return kernel.BadAuthRequest("旧导演工程档案格式无效")
		}
		if _, exists := archives[archive.ID]; exists {
			return kernel.BadAuthRequest("旧导演工程档案 ID 重复")
		}
		archives[archive.ID] = archive
	}
	for _, archive := range previous.Archives {
		next, exists := archives[archive.ID]
		oldRaw, _ := json.Marshal(archive)
		newRaw, _ := json.Marshal(next)
		if !exists || !sameDirectorJSON(oldRaw, newRaw) {
			return directorError(http.StatusConflict, "director_archive_protected", "旧导演工程档案只读，不能删除或修改原始数据")
		}
	}
	for _, scene := range previous.LegacyScenes {
		found := false
		for _, archive := range current.Archives {
			if sameDirectorJSON(scene, archive.Scene) {
				found = true
				break
			}
		}
		if !found {
			return directorError(http.StatusConflict, "director_archive_required", "升级前必须原样归档全部旧导演工程")
		}
	}
	return nil
}

func sameDirectorJSON(a, b []byte) bool {
	var left, right any
	return json.Unmarshal(a, &left) == nil && json.Unmarshal(b, &right) == nil && reflect.DeepEqual(left, right)
}
func directorName(value string) bool {
	return strings.TrimSpace(value) != "" && utf8.RuneCountInString(value) <= 200
}
func containsDirectorString(values []string, value string) bool {
	for _, candidate := range values {
		if candidate == value {
			return true
		}
	}
	return false
}
func containsDirectorNumber(values []float64, value float64) bool {
	for _, candidate := range values {
		if candidate == value {
			return true
		}
	}
	return false
}

// Restoring an older canvas never resurrects the retired editor or drops the
// immutable archive. A fresh document identity invalidates in-flight exports.
func prepareDirectorHistoryRestore(payload map[string]json.RawMessage, currentRaw string) error {
	if !hasDirectorContract(currentRaw) && payload["directorDocuments"] == nil {
		return nil
	}
	var current directorPayload
	if err := json.Unmarshal([]byte(currentRaw), &current); err != nil {
		return err
	}
	restoredRaw, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	var restored directorPayload
	if err := json.Unmarshal(restoredRaw, &restored); err != nil {
		return err
	}
	archives := append([]directorArchive{}, current.Archives...)
	known := map[string]directorArchive{}
	for _, archive := range archives {
		known[archive.ID] = archive
	}
	for _, archive := range restored.Archives {
		if existing, found := known[archive.ID]; found {
			a, _ := json.Marshal(existing)
			b, _ := json.Marshal(archive)
			if !sameDirectorJSON(a, b) {
				return directorError(http.StatusConflict, "director_archive_protected", "历史档案与现有档案冲突，已停止恢复")
			}
		} else {
			archives = append(archives, archive)
			known[archive.ID] = archive
		}
	}
	for _, source := range []string{currentRaw, string(restoredRaw)} {
		var legacy struct {
			Scenes []json.RawMessage `json:"directorScenes"`
			Nodes  []struct {
				ID       string         `json:"id"`
				Metadata map[string]any `json:"metadata"`
			} `json:"nodes"`
		}
		if err := json.Unmarshal([]byte(source), &legacy); err != nil {
			return err
		}
		for _, scene := range legacy.Scenes {
			found := false
			for _, archive := range archives {
				if sameDirectorJSON(scene, archive.Scene) {
					found = true
					break
				}
			}
			if found {
				continue
			}
			var identity struct {
				ID string `json:"id"`
			}
			_ = json.Unmarshal(scene, &identity)
			bindings := []json.RawMessage{}
			for _, node := range legacy.Nodes {
				if identity.ID != "" && node.Metadata["directorSceneId"] == identity.ID {
					binding, _ := json.Marshal(map[string]any{"nodeId": node.ID, "metadata": node.Metadata})
					bindings = append(bindings, binding)
				}
			}
			archives = append(archives, directorArchive{ID: kernel.NewID(), ArchivedAt: time.Now().UTC().Format(time.RFC3339Nano), Scene: scene, Bindings: bindings})
		}
	}
	documentIDs := map[string]string{}
	var rawDocuments []map[string]any
	if len(payload["directorDocuments"]) != 0 {
		if err := json.Unmarshal(payload["directorDocuments"], &rawDocuments); err != nil {
			return err
		}
	}
	if rawDocuments == nil {
		rawDocuments = []map[string]any{}
	}
	for _, doc := range rawDocuments {
		old, _ := doc["documentId"].(string)
		fresh := kernel.NewID()
		documentIDs[old], doc["documentId"] = fresh, fresh
		if outputs, ok := doc["outputs"].([]any); ok {
			for _, value := range outputs {
				if output, ok := value.(map[string]any); ok {
					output["documentId"] = fresh
				}
			}
		}
	}
	bindings := append([]directorBinding{}, restored.Bindings...)
	for index := range bindings {
		bindings[index].DocumentID = documentIDs[bindings[index].DocumentID]
	}
	var nodes []map[string]any
	if err := json.Unmarshal(payload["nodes"], &nodes); err != nil {
		return err
	}
	for _, node := range nodes {
		metadata, _ := node["metadata"].(map[string]any)
		old, _ := metadata["directorDocumentId"].(string)
		if fresh := documentIDs[old]; fresh != "" {
			metadata["directorDocumentId"] = fresh
		}
	}
	for key, value := range map[string]any{"directorDocuments": rawDocuments, "directorBindings": bindings, "directorLegacyArchives": archives, "directorScenes": []any{}, "nodes": nodes} {
		payload[key], err = json.Marshal(value)
		if err != nil {
			return err
		}
	}
	return nil
}
