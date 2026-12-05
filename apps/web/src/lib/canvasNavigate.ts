import { useNavigate } from "@tanstack/react-router";

/**
 * The only full-page routes the design surfaces navigate to. Kept as a closed union so a
 * mistyped target (e.g. an env-less "/$threadId", which does not exist) fails typecheck
 * instead of landing users on the not-found screen; params stay loose because the docked
 * editor mounts without route registration.
 */
export type CanvasRoutePath =
  | "/"
  | "/design"
  | "/design/$workId"
  | "/$environmentId/$threadId"
  | "/draft/$draftId";

type CanvasNavigateOptions = {
  to: CanvasRoutePath;
  params?: Record<string, string>;
  search?: Record<string, unknown>;
};

/**
 * The design editor's full-page links are optional surfaces. Keep their navigation
 * params untyped here so the docked editor does not depend on route registration.
 */
export function useCanvasNavigate(): (options: CanvasNavigateOptions) => void | Promise<void> {
  return useNavigate() as unknown as (options: CanvasNavigateOptions) => void | Promise<void>;
}
