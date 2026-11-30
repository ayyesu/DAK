"use client";

import { SearchIcon } from "lucide-react";
import { forwardRef } from "react";

import { cn } from "~/lib/utils";

import { Input, type InputProps } from "./input";

type SearchInputProps = Omit<InputProps, "size"> & {
  /** Source-only sizes and styling are accepted and mapped to DAK Input tokens. */
  size?: InputProps["size"] | "xs";
  variant?: string;
  shape?: string;
};

export const SearchInput = forwardRef<HTMLInputElement, SearchInputProps>(function SearchInput(
  { className, size: sizeProp, variant: _variant, shape: _shape, type = "text", ...props },
  ref,
) {
  const size = sizeProp === "xs" ? "compact" : (sizeProp ?? "sm");

  return (
    <div className="relative w-full">
      <Input
        {...props}
        ref={ref}
        className={cn(
          "[&>[data-slot=input]]:ps-8",
          _shape === "capsule" && "rounded-full",
          className,
        )}
        size={size}
        type={type}
      />
      <SearchIcon
        aria-hidden="true"
        className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground/70"
      />
    </div>
  );
});
