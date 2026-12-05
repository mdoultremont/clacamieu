import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup as ToggleGroupPrimitive } from "@base-ui/react/toggle-group";
import * as React from "react";
import { cn } from "cn";

/** A single-choice switch drawn like shadcn tabs: a muted track and a raised pill. */
function Segmented({
  className,
  value,
  onValueChange,
  ...props
}: Omit<
  React.ComponentProps<typeof ToggleGroupPrimitive>,
  "multiple" | "value" | "defaultValue" | "onValueChange"
> & {
  value: string;
  onValueChange: (value: string) => void;
}) {
  return (
    <ToggleGroupPrimitive
      data-slot="segmented"
      value={[value]}
      className={cn(
        "inline-flex w-fit items-center rounded-lg bg-muted p-[3px] text-muted-foreground",
        className,
      )}
      onValueChange={(next) => {
        const selected = next[0];
        if (typeof selected === "string" && selected) onValueChange(selected);
      }}
      {...props}
    />
  );
}

function SegmentedItem({
  className,
  ...props
}: React.ComponentProps<typeof Toggle>) {
  return (
    <Toggle
      data-slot="segmented-item"
      className={cn(
        "inline-flex h-full min-w-0 flex-1 items-center justify-center rounded-md border border-transparent px-2.5 py-1 text-sm font-medium whitespace-nowrap transition-[color,background-color,box-shadow] outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50",
        "data-[pressed]:bg-card data-[pressed]:text-foreground data-[pressed]:shadow-sm dark:data-[pressed]:border-input dark:data-[pressed]:bg-input/30",
        className,
      )}
      {...props}
    />
  );
}

export { Segmented, SegmentedItem };
