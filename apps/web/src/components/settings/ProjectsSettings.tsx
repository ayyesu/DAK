import { EnvironmentId } from "@dak/contracts";

import { Button } from "../ui/button";
import { ProjectSettingsPanel } from "./ProjectSettingsPanel";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsPageContainer } from "./settingsLayout";
import { useSettingsProjectGroups } from "./useSettingsProjectGroups";

/**
 * Project identity and checkout management for the selected project. Arriving
 * without a scoped project shows the project list itself, so the page is never
 * a dead end that only tells you to pick elsewhere first.
 */
export function ProjectsSettings() {
  const { search: value, scope, selectScope } = useSettingsScope();
  const groups = useSettingsProjectGroups();
  // The panel follows remembered members when grouping replaces a project key.
  const projectScope =
    scope.kind === "project" ||
    scope.kind === "checkout" ||
    (scope.kind === "unavailable" &&
      (scope.reason === "project-missing" || scope.reason === "checkout-missing"));
  if (value.project && projectScope)
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <ProjectSettingsPanel
          projectKey={value.project}
          environmentId={value.machine ? EnvironmentId.make(value.machine) : null}
          checkoutKey={value.checkout ?? null}
        />
      </div>
    );
  if (scope.kind === "unavailable" && !projectScope)
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <SettingsPageContainer>
          <p className="text-sm text-muted-foreground">{scope.message}</p>
        </SettingsPageContainer>
      </div>
    );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <SettingsPageContainer>
        <div className="space-y-3">
          <div>
            <h2 className="text-sm font-medium">Choose a project</h2>
            <p className="text-sm text-muted-foreground">
              Manage its name, icon, repositories, defaults and setup actions.
            </p>
          </div>
          {groups.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No projects yet. Add one from the sidebar to get started.
            </p>
          ) : (
            <div className="flex flex-col gap-1">
              {groups.map((group) => (
                <Button
                  key={group.projectKey}
                  variant="outline"
                  className="justify-start"
                  onClick={() => selectScope({ project: group.projectKey })}
                >
                  {group.displayName}
                </Button>
              ))}
            </div>
          )}
        </div>
      </SettingsPageContainer>
    </div>
  );
}
