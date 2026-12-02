"use client";

import { ChevronRightIcon } from "lucide-react";

import { disclosureChevronClassName } from "~/lib/disclosureMotion";
import { cn } from "~/lib/utils";

export function DisclosureChevron({
  open,
  className,
}: {
  open: boolean;
  className?: string | undefined;
}) {
  return (
    <ChevronRightIcon
      aria-hidden="true"
      className={cn(disclosureChevronClassName(open), className)}
    />
  );
}
