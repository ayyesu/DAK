import { createFileRoute, Outlet } from "@tanstack/react-router";
import { CanvasRouteBinding } from "../components/canvas/CanvasRouteBinding";

export const Route = createFileRoute("/design")({
  component: () => (
    <CanvasRouteBinding>
      <Outlet />
    </CanvasRouteBinding>
  ),
});
