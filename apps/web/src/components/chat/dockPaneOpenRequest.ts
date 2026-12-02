interface DockPaneOpenRequestInput {
  readonly currentThreadId: string;
  readonly requestedThreadId: string;
  readonly requestImmediateHydration: () => void;
  readonly openPane: (threadId: string) => void;
}

export function routeSingleDockPaneOpenRequest(input: DockPaneOpenRequestInput): void {
  if (input.requestedThreadId === input.currentThreadId) {
    input.requestImmediateHydration();
  }
  input.openPane(input.requestedThreadId);
}
