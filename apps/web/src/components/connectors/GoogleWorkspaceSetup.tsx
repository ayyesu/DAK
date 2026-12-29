import type { EnvironmentId, McpConnectorGoogleSetupStatus } from "@dak/contracts";
import { squashAtomCommandFailure } from "@dak/client-runtime/state/runtime";
import { useState } from "react";
import { Check, Copy, ExternalLink } from "lucide-react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { toastManager } from "~/components/ui/toast";
import { connectFailureMessage } from "~/components/settings/McpConnectorsSettings.logic";
import { mcpConnectorEnvironment } from "~/state/mcpConnectors";
import { useAtomCommand } from "~/state/use-atom-command";

const GOOGLE_PERSONAL_SETUP_URL =
  "https://console.cloud.google.com/auth/overview/personal?apis=ws,wsmcp,tasksmcp&clientType=web&isAgent=true";
const GOOGLE_MCP_GUIDE_URL = "https://developers.google.com/workspace/guides/configure-mcp-servers";

/**
 * Google Workspace MCP servers have no dynamic OAuth client registration, so
 * each environment needs one Google Cloud OAuth client shared by every Google
 * preset. The setup collects that client once and shows the exact loopback
 * redirect URI to register in Google Cloud Console.
 */
export function GoogleWorkspaceSetup(props: {
  readonly environmentId: EnvironmentId;
  readonly status: McpConnectorGoogleSetupStatus;
  readonly disabled: boolean;
  readonly compact?: boolean;
  readonly onSaved?: () => void;
}) {
  const { environmentId, status, disabled, compact = false, onSaved } = props;
  const save = useAtomCommand(mcpConnectorEnvironment.googleSetupSave, { reportFailure: false });
  const clear = useAtomCommand(mcpConnectorEnvironment.googleSetupClear, { reportFailure: false });
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [editing, setEditing] = useState(!status.configured);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const showForm = editing || !status.configured;

  const handleSave = async () => {
    if (disabled || busy || clientId.trim().length === 0 || clientSecret.trim().length === 0)
      return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await save({
        environmentId,
        input: { clientId: clientId.trim(), clientSecret: clientSecret.trim() },
      });
      if (result._tag === "Failure") {
        setNotice(connectFailureMessage(squashAtomCommandFailure(result)));
        return;
      }
      setClientId("");
      setClientSecret("");
      setEditing(false);
      toastManager.add({ type: "success", title: "Google Workspace setup saved" });
      onSaved?.();
    } finally {
      setBusy(false);
    }
  };

  const handleClear = async () => {
    if (disabled || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await clear({ environmentId, input: {} });
      if (result._tag === "Failure") {
        setNotice(connectFailureMessage(squashAtomCommandFailure(result)));
        return;
      }
      setEditing(true);
      toastManager.add({ type: "success", title: "Google OAuth client removed" });
      onSaved?.();
    } finally {
      setBusy(false);
    }
  };

  const copyCallback = async () => {
    try {
      await navigator.clipboard.writeText(status.callbackUri);
      setCopied(true);
    } catch {
      setNotice("Select the redirect URI above and copy it manually.");
    }
  };

  const textClass = compact ? "text-2xs" : "text-xs";

  return (
    <div className="flex flex-col gap-2">
      <p className={textClass + " text-muted-foreground"}>
        Google requires a personal OAuth client before DAK can connect Gmail, Drive, Docs, Sheets,
        Slides, Calendar, Chat, Tasks, or Contacts.
      </p>

      {showForm ? (
        <>
          <div className={textClass + " flex flex-col gap-1"}>
            <div>
              <span className="font-medium">1. </span>
              <a
                href={GOOGLE_PERSONAL_SETUP_URL}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-primary underline underline-offset-2 hover:underline"
              >
                Create a Google personal-mode client
                <ExternalLink className="size-3" />
              </a>
              <span>
                {" "}
                — choose <strong>Web application</strong> and keep “Use this client for an
                AI-powered agent” selected.
              </span>
            </div>
            <div>
              <span className="font-medium">2. </span>
              <span>Add this Authorized redirect URI:</span>{" "}
              <code className="break-all rounded bg-muted px-1 py-0.5 font-mono">
                {status.callbackUri}
              </code>{" "}
              <Button
                size="xs"
                variant="ghost"
                disabled={disabled}
                onClick={() => void copyCallback()}
                aria-label="Copy redirect URI"
              >
                {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
                {copied ? "Copied" : "Copy"}
              </Button>
            </div>
            <div>
              <span className="font-medium">3. </span>
              <span>Paste the Client ID and Client Secret here.</span>{" "}
              <a
                href={GOOGLE_MCP_GUIDE_URL}
                target="_blank"
                rel="noreferrer"
                className="text-muted-foreground underline underline-offset-2 hover:text-foreground"
              >
                Google's guide
              </a>
            </div>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              aria-label="Google OAuth client ID"
              placeholder="Client ID"
              value={clientId}
              disabled={disabled || busy}
              onChange={(event) => setClientId(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void handleSave();
                }
              }}
              autoComplete="off"
              spellCheck={false}
            />
            <Input
              aria-label="Google OAuth client secret"
              type="password"
              placeholder="Client secret"
              value={clientSecret}
              disabled={disabled || busy}
              onChange={(event) => setClientSecret(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void handleSave();
                }
              }}
              autoComplete="off"
            />
            <Button
              size="xs"
              disabled={
                disabled || busy || clientId.trim().length === 0 || clientSecret.trim().length === 0
              }
              onClick={() => void handleSave()}
            >
              {busy ? "Saving…" : status.configured ? "Update client" : "Save setup"}
            </Button>
            {status.configured ? (
              <Button
                size="xs"
                variant="ghost"
                disabled={disabled || busy}
                onClick={() => setEditing(false)}
              >
                Cancel
              </Button>
            ) : null}
          </div>
          <p className="text-2xs text-muted-foreground">
            The client secret stays on this DAK server. Every Google connector reuses it.
          </p>
        </>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="success">Google client configured</Badge>
          <Button
            size="xs"
            variant="outline"
            disabled={disabled || busy}
            onClick={() => setEditing(true)}
          >
            Replace
          </Button>
          <Button
            size="xs"
            variant="ghost-destructive"
            disabled={disabled || busy}
            onClick={() => void handleClear()}
          >
            Remove
          </Button>
        </div>
      )}

      {notice ? <p className="text-2xs text-destructive">{notice}</p> : null}
    </div>
  );
}

/**
 * Per-preset OAuth client entry for servers without dynamic client
 * registration (GitHub, Atlassian, Render), mirroring Claude Code's
 * pre-configured credentials flow: register an OAuth app at the provider
 * with the callback URI below, paste its client ID (and secret, if any),
 * then connect. The secret is stored only on this DAK server.
 */
export function PresetOAuthClientSetup(props: {
  readonly environmentId: EnvironmentId;
  readonly presetId: string;
  readonly presetName: string;
  readonly callbackUri: string;
  readonly configured: boolean;
  readonly disabled: boolean;
  readonly compact?: boolean;
  readonly onSaved?: () => void;
}) {
  const {
    environmentId,
    presetId,
    presetName,
    callbackUri,
    configured,
    disabled,
    compact = false,
    onSaved,
  } = props;
  const save = useAtomCommand(mcpConnectorEnvironment.oauthClientSave, { reportFailure: false });
  const clear = useAtomCommand(mcpConnectorEnvironment.oauthClientClear, { reportFailure: false });
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [editing, setEditing] = useState(!configured);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const handleSave = async () => {
    if (disabled || busy || clientId.trim().length === 0) return;
    setBusy(true);
    setNotice(null);
    try {
      const secret = clientSecret.trim();
      const result = await save({
        environmentId,
        input: {
          presetId,
          clientId: clientId.trim(),
          ...(secret.length === 0 ? {} : { clientSecret: secret }),
        },
      });
      if (result._tag === "Failure") {
        setNotice(connectFailureMessage(squashAtomCommandFailure(result)));
        return;
      }
      setClientId("");
      setClientSecret("");
      setEditing(false);
      toastManager.add({ type: "success", title: `${presetName} OAuth client saved` });
      onSaved?.();
    } finally {
      setBusy(false);
    }
  };

  const handleClear = async () => {
    if (disabled || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const result = await clear({ environmentId, input: { presetId } });
      if (result._tag === "Failure") {
        setNotice(connectFailureMessage(squashAtomCommandFailure(result)));
        return;
      }
      setEditing(true);
      onSaved?.();
    } finally {
      setBusy(false);
    }
  };

  const textClass = compact ? "text-2xs" : "text-xs";
  if (!editing && configured) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="success">{presetName} client configured</Badge>
        <Button
          size="xs"
          variant="outline"
          disabled={disabled || busy}
          onClick={() => setEditing(true)}
        >
          Replace
        </Button>
        <Button
          size="xs"
          variant="ghost-destructive"
          disabled={disabled || busy}
          onClick={() => void handleClear()}
        >
          Remove
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <p className={textClass + " text-muted-foreground"}>
        {presetName} does not support automatic OAuth setup. Register an OAuth app at {presetName}{" "}
        with this redirect URI, then paste its client ID{` `}
        (and secret, only if the app has one):
      </p>
      <code className="break-all rounded bg-muted px-1 py-0.5 font-mono text-2xs">
        {callbackUri}
      </code>
      <p className="text-2xs text-muted-foreground">
        Keep the URI stable across restarts by setting{" "}
        <code className="font-mono">DAK_MCP_OAUTH_CALLBACK_PORT</code> before starting DAK.
      </p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Input
          aria-label={`${presetName} OAuth client ID`}
          placeholder="Client ID"
          value={clientId}
          disabled={disabled || busy}
          onChange={(event) => setClientId(event.target.value)}
          autoComplete="off"
          spellCheck={false}
        />
        <Input
          aria-label={`${presetName} OAuth client secret (optional)`}
          type="password"
          placeholder="Client secret (optional)"
          value={clientSecret}
          disabled={disabled || busy}
          onChange={(event) => setClientSecret(event.target.value)}
          autoComplete="off"
        />
        <Button
          size="xs"
          disabled={disabled || busy || clientId.trim().length === 0}
          onClick={() => void handleSave()}
        >
          {busy ? "Saving…" : configured ? "Update client" : "Save client"}
        </Button>
        {configured ? (
          <Button
            size="xs"
            variant="ghost"
            disabled={disabled || busy}
            onClick={() => setEditing(false)}
          >
            Cancel
          </Button>
        ) : null}
      </div>
      {notice ? <p className="text-2xs text-destructive">{notice}</p> : null}
    </div>
  );
}
