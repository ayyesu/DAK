import { ThreadId } from "@dak/contracts";
import { createFileRoute } from "@tanstack/react-router";
import CanvasWorkView from "../components/canvas/CanvasWorkView";

type CanvasWorkSearch = {
  page?: string;
  chat?: ThreadId;
};

function CanvasWorkRoute() {
  const { workId } = Route.useParams();
  const { page, chat } = Route.useSearch();
  return <CanvasWorkView workId={workId} pageId={page} chatThreadId={chat} />;
}

export const Route = createFileRoute("/design/$workId")({
  validateSearch: (raw: Record<string, unknown>): CanvasWorkSearch => ({
    ...(typeof raw.page === "string" && raw.page.trim() ? { page: raw.page } : {}),
    ...(typeof raw.chat === "string" && raw.chat.trim() ? { chat: ThreadId.make(raw.chat) } : {}),
  }),
  component: CanvasWorkRoute,
});
