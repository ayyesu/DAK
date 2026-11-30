import { forwardRef, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { X as XIcon } from "lucide-react";
import { cn } from "~/lib/utils";

export type AttachmentCardSize = "sm" | "md";

type AttachmentCardOwnProps = {
  icon: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  size?: AttachmentCardSize;
  onRemove?: () => void;
  removeLabel?: string;
};

type AttachmentCardProps = AttachmentCardOwnProps &
  Omit<ComponentPropsWithoutRef<"span">, keyof AttachmentCardOwnProps | "title">;

const SIZE_STYLES: Record<
  AttachmentCardSize,
  { shell: string; withRemove: string; withoutRemove: string; tile: string; title: string }
> = {
  sm: {
    shell: "max-w-[16rem] gap-2 rounded-lg py-1 pl-1",
    withRemove: "pr-5",
    withoutRemove: "pr-2",
    tile: "size-6 rounded-md",
    title: "text-sm leading-snug",
  },
  md: {
    shell: "h-14 w-60 max-w-full gap-2.5 rounded-xl py-2 pl-2",
    withRemove: "pr-8",
    withoutRemove: "pr-3",
    tile: "size-10 rounded-lg",
    title: "text-sm font-medium",
  },
};

export const AttachmentCard = forwardRef<HTMLSpanElement, AttachmentCardProps>(
  function AttachmentCard(
    { icon, title, subtitle, size = "md", onRemove, removeLabel, className, ...rest },
    ref,
  ) {
    const styles = SIZE_STYLES[size];
    return (
      <span
        ref={ref}
        className={cn(
          "group relative inline-flex items-center border border-border bg-muted/40",
          styles.shell,
          onRemove ? styles.withRemove : styles.withoutRemove,
          className,
        )}
        {...rest}
      >
        <span
          className={cn(
            "flex shrink-0 items-center justify-center bg-background text-muted-foreground",
            styles.tile,
          )}
        >
          {icon}
        </span>
        <span className="flex min-w-0 flex-1 flex-col justify-center gap-0.5 leading-tight">
          <span className={cn("truncate text-foreground", styles.title)}>{title}</span>
          {subtitle ? (
            <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-muted-foreground">
              {subtitle}
            </span>
          ) : null}
        </span>
        {onRemove ? (
          <button
            type="button"
            aria-label={removeLabel ?? "Remove attachment"}
            title={removeLabel ?? "Remove attachment"}
            className="absolute end-1 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={onRemove}
          >
            <XIcon className="size-3.5" />
          </button>
        ) : null}
      </span>
    );
  },
);
