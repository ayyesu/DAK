import { useNavigate } from "@tanstack/react-router";

type CanvasNavigateOptions = {
  to: string;
  params?: Record<string, string>;
  search?: Record<string, unknown>;
};

/**
 * The design editor's full-page links are optional surfaces. Keep their navigation
 * untyped here so the docked editor does not depend on route registration.
 */
export function useCanvasNavigate(): (options: CanvasNavigateOptions) => void | Promise<void> {
  return useNavigate() as unknown as (options: CanvasNavigateOptions) => void | Promise<void>;
}
