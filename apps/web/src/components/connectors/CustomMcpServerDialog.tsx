import { useEffect, useState, type FormEvent } from "react";

import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  dialogFieldLabelClassName,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { checkCustomUrl } from "~/components/settings/McpConnectorsSettings.logic";
import { McpConnectorLogo } from "~/components/settings/McpConnectorLogo";

export interface CustomMcpServerValues {
  readonly name: string;
  readonly url: string;
  readonly authorizationToken?: string;
  readonly oauthClientId?: string;
  readonly oauthClientSecret?: string;
}

export type CustomMcpConnectOutcome = "connected" | "pending" | "failed";

interface CustomMcpServerDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly connecting: boolean;
  readonly errorMessage?: string | null;
  readonly onSubmit: (values: CustomMcpServerValues) => Promise<CustomMcpConnectOutcome>;
}

/**
 * Claude-style "add a custom connector" sheet: name and URL up front, optional
 * bearer token, and OAuth client credentials hidden under advanced settings.
 * OAuth itself starts automatically after Add when the server requires it.
 */
export function CustomMcpServerDialog({
  open,
  onOpenChange,
  connecting,
  errorMessage,
  onSubmit,
}: CustomMcpServerDialogProps) {
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName("");
    setUrl("");
    setToken("");
    setClientId("");
    setClientSecret("");
    setShowAdvanced(false);
    setTouched(false);
  }, [open]);

  const urlCheck = checkCustomUrl(url);
  const urlInvalid = touched && urlCheck.kind === "invalid";
  const canSubmit = urlCheck.kind === "valid" && !connecting;
  const previewUrl = urlCheck.kind === "valid" ? urlCheck.url : url.trim();
  const previewName =
    name.trim().length > 0
      ? name.trim()
      : (() => {
          try {
            return new URL(previewUrl).hostname;
          } catch {
            return "MCP";
          }
        })();

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setTouched(true);
    if (urlCheck.kind !== "valid" || connecting) return;
    const outcome = await onSubmit({
      name: name.trim(),
      url: urlCheck.url,
      ...(token.trim().length > 0 ? { authorizationToken: token.trim() } : {}),
      ...(clientId.trim().length > 0 ? { oauthClientId: clientId.trim() } : {}),
      ...(clientSecret.trim().length > 0 ? { oauthClientSecret: clientSecret.trim() } : {}),
    });
    if (outcome === "connected" || outcome === "pending") onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!connecting) onOpenChange(next);
      }}
    >
      <DialogPopup className="max-w-lg">
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>Add custom connector</DialogTitle>
            <DialogDescription>
              Connect any remote MCP server over streamable HTTP. Sign-in starts automatically when
              the server requires OAuth.
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex items-center gap-3">
              <McpConnectorLogo
                key={previewUrl || "empty"}
                presetId={null}
                url={previewUrl}
                name={previewName}
                size="md"
              />
              <div className="min-w-0 flex-1 space-y-1.5">
                <label htmlFor="custom-mcp-name" className={dialogFieldLabelClassName}>
                  Name
                </label>
                <Input
                  id="custom-mcp-name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="My MCP server (optional)"
                  autoComplete="off"
                  spellCheck={false}
                  disabled={connecting}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="custom-mcp-url" className={dialogFieldLabelClassName}>
                Server URL
              </label>
              <Input
                id="custom-mcp-url"
                font="mono"
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                onBlur={() => setTouched(true)}
                placeholder="https://mcp.example.com/mcp"
                aria-invalid={urlInvalid}
                autoComplete="off"
                spellCheck={false}
                disabled={connecting}
              />
              {urlInvalid ? (
                <p role="alert" className="text-xs text-destructive-foreground">
                  {urlCheck.kind === "invalid" ? urlCheck.message : null}
                </p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  The server&apos;s name and icon are detected automatically when available.
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label htmlFor="custom-mcp-token" className={dialogFieldLabelClassName}>
                Access token <span className="font-normal opacity-70">(optional)</span>
              </label>
              <Input
                id="custom-mcp-token"
                type="password"
                value={token}
                onChange={(event) => setToken(event.target.value)}
                placeholder="Bearer token"
                autoComplete="off"
                disabled={connecting}
              />
              <p className="text-xs text-muted-foreground">
                Leave blank to sign in with OAuth when the server supports it.
              </p>
            </div>

            <div className="rounded-lg border border-border/70">
              <button
                type="button"
                onClick={() => setShowAdvanced((value) => !value)}
                aria-expanded={showAdvanced}
                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
              >
                <span>OAuth client credentials (optional)</span>
                <span aria-hidden="true">{showAdvanced ? "−" : "+"}</span>
              </button>
              {showAdvanced ? (
                <div className="space-y-2 border-t border-border/70 p-3">
                  <p className="text-xs text-muted-foreground">
                    For servers without dynamic client registration. Most servers leave these blank.
                  </p>
                  <Input
                    aria-label="OAuth client ID"
                    value={clientId}
                    onChange={(event) => setClientId(event.target.value)}
                    placeholder="OAuth client ID"
                    autoComplete="off"
                    spellCheck={false}
                    disabled={connecting}
                  />
                  <Input
                    aria-label="OAuth client secret"
                    type="password"
                    value={clientSecret}
                    onChange={(event) => setClientSecret(event.target.value)}
                    placeholder="OAuth client secret (optional)"
                    autoComplete="off"
                    disabled={connecting}
                  />
                </div>
              ) : null}
            </div>

            {errorMessage ? (
              <p role="alert" className="text-xs text-destructive-foreground">
                {errorMessage}
              </p>
            ) : null}
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
              disabled={connecting}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={!canSubmit}>
              {connecting ? "Connecting…" : "Add connector"}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
