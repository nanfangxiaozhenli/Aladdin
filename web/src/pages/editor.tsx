import { CutEditor } from "@/components/editor/easycut/project-cut-editor";
import { WorkspacePage } from "@/components/layout/workspace-page";
import { useUserStore } from "@/stores/use-user-store";

export default function EditorPage() {
    const userId = useUserStore(state => state.user?.id);
    if (!userId) return null;
    return <WorkspacePage fluid scroll={false} className="min-h-0"><CutEditor key={String(userId)} scope={String(userId)} workspace={{ kind: "personal" }} /></WorkspacePage>;
}
