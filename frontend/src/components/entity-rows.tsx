import type { LucideIcon } from "lucide-react";
import { Fragment } from "react";
import { cn } from "cn";
import { Tray } from "./tray";

export interface EntityRow {
  id: string;
  name: string;
  /** Short state or time shown on the right. */
  value: string;
  /** Muted text after the value, such as how long it has held. */
  detail?: string;
  /** A status dot before the name; none when absent. */
  dot?: "good" | "alert" | "off";
  icon?: LucideIcon;
  /** A state worth noticing that isn't a problem, such as an open window. */
  active?: boolean;
  alert?: boolean;
  unavailable?: boolean;
}

const dotClass = {
  good: "bg-air-good",
  alert: "bg-air-poor",
  off: "bg-muted-foreground/40",
};

/**
 * Entity rows that open Home Assistant's more-info dialog. A long name wraps
 * onto a second line, and on a narrow row the state stacks above its detail.
 */
export function EntityRows({
  rows,
  onMoreInfo,
  bare,
}: {
  rows: EntityRow[];
  onMoreInfo: (entityId: string) => void;
  /** Leaves the tray to the caller, which already draws one around the rows. */
  bare?: boolean;
}) {
  const Frame = bare ? Fragment : Tray;
  return (
    <Frame>
      <ul className="tray-card divide-y overflow-hidden">
        {rows.map(({ icon: Icon, ...row }) => (
          <li key={row.id}>
            <button
              type="button"
              onClick={() => onMoreInfo(row.id)}
              className="flex min-h-11 w-full items-center gap-3 px-4 py-2 text-left text-sm outline-none focus-visible:bg-muted/60 active:bg-muted/60"
            >
              {row.dot && (
                <span
                  aria-hidden
                  className={cn("size-2 shrink-0 rounded-full", dotClass[row.dot])}
                />
              )}
              {Icon && (
                <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              )}
              <span
                className={cn(
                  "line-clamp-2 min-w-0 flex-1 text-pretty [overflow-wrap:anywhere]",
                  row.unavailable && "text-muted-foreground",
                  row.alert && "font-medium",
                )}
              >
                {row.name}
              </span>
              <span
                className={cn(
                  "flex max-w-[55%] shrink-0 flex-col items-end text-right text-xs tabular-nums sm:max-w-none sm:flex-row sm:gap-1",
                  row.alert ? "text-air-poor" : "text-muted-foreground",
                )}
              >
                <span className={cn(row.active && "font-semibold text-foreground")}>
                  {row.value}
                </span>
                {row.detail && <span>{row.detail}</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Frame>
  );
}
