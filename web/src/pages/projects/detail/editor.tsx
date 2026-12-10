import type { ProjectDetail } from "@/services/api/projects";
import { useUserStore } from "@/stores/use-user-store";
import { CutEditor } from "@/components/editor/easycut/project-cut-editor";

export default function ProjectEditorView({ detail }: { detail: ProjectDetail }) {
    const userId = useUserStore(state => state.user?.id);
    if (!userId) return <p className="p-6 text-sm text-[var(--director-dock-fg)]">请登录后使用剪辑工作台。</p>;
    return <CutEditor key={`${userId}:${detail.project.id}`} scope={String(userId)} workspace={{ kind: "project", detail }} />;
}
