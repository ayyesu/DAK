import { useAtomValue } from "@effect/atom-react";
import { EnvironmentId } from "@dak/contracts";
import {
  AVAILABLE_CONNECTION_STATE,
  connectionProjectionPhase,
} from "@dak/client-runtime/connection";
import type { ReactNode } from "react";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";

import { environmentCatalog } from "~/connection/catalog";
import { useTranslation } from "~/i18n";
import { setCanvasNativeApiEnvironment } from "~/nativeApi";
import { useActiveEnvironmentId } from "~/state/entities";

const NO_ENVIRONMENT_ID = EnvironmentId.make("canvas-route-no-environment");

/**
 * Full-page canvas routes do not mount a thread panel, so nothing else binds the imperative
 * canvas bridge to an environment. Wait for that environment to be connected before rendering
 * the editor, otherwise its first queries race the socket and fail with a stale error.
 */
export function CanvasRouteBinding({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const environmentId = useActiveEnvironmentId();
  const connectionResult = useAtomValue(
    environmentCatalog.stateAtom(environmentId ?? NO_ENVIRONMENT_ID),
  );
  const connection = Option.getOrElse(
    AsyncResult.value(connectionResult),
    () => AVAILABLE_CONNECTION_STATE,
  );

  if (!environmentId || connectionProjectionPhase(connection) !== "ready") {
    return (
      <div className="flex h-full items-center justify-center text-ui-sm text-muted-foreground">
        {t("computer:connecting")}
      </div>
    );
  }

  setCanvasNativeApiEnvironment(environmentId);
  return <>{children}</>;
}
