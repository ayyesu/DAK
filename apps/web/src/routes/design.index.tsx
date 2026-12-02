import { createFileRoute } from "@tanstack/react-router";
import CanvasLibraryView from "../components/canvas/CanvasLibraryView";

export const Route = createFileRoute("/design/")({
  component: CanvasLibraryView,
});
