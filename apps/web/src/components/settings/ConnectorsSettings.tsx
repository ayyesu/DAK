import { McpConnectorsSettings } from "./McpConnectorsSettings";
import { SettingsPageContainer } from "./settingsLayout";

export function ConnectorsSettingsPanel() {
  return (
    <SettingsPageContainer>
      <McpConnectorsSettings />
    </SettingsPageContainer>
  );
}
