import { McpConnectorsControls } from "~/components/connectors/McpConnectorsControls";
import { useSettingsScope } from "./SettingsScopeContext";
import { SettingsRow, SettingsSection } from "./settingsLayout";

export function McpConnectorsSettings() {
  const { environment: selected } = useSettingsScope();
  const connected = selected?.connection.phase === "connected" && selected.serverConfig !== null;
  const environmentId = connected ? selected.environmentId : null;

  return (
    <SettingsSection id="connectors" title="Connectors">
      {environmentId === null ? (
        <SettingsRow
          title="No environment connected"
          description="Connect to an environment to manage the MCP servers its agents can use."
        />
      ) : (
        <McpConnectorsControls key={environmentId} environmentId={environmentId} />
      )}
    </SettingsSection>
  );
}
