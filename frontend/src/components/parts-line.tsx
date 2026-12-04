import { cn } from "cn";

/**
 * Short parts on one line, separated by middots. The line wraps between parts
 * and never inside one, and no line starts with a separator: each part leads
 * with its own, and the negative margin pushes the one that starts a line out
 * of sight.
 */
export function PartsLine({
  parts,
  className,
}: {
  parts: readonly string[];
  className?: string;
}) {
  return (
    <div className={cn("overflow-hidden text-sm text-muted-foreground", className)}>
      <p className="-ml-3.5 flex flex-wrap">
        {parts.map((part, index) => (
          <span key={index} className="flex max-w-full min-w-0">
            <span className="w-3.5 shrink-0 text-center whitespace-pre">
              {index > 0 && " · "}
            </span>
            <span className="truncate">{part}</span>
          </span>
        ))}
      </p>
    </div>
  );
}
