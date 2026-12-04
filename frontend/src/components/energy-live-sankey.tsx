import { useId, useLayoutEffect, useRef, useState } from "react";
import type { EnergyLiveView, LiveFlowBranch } from "../energy-live-view";
import { locale, messages } from "../i18n";
import { Tray } from "./tray";

const roomColors = ["var(--chart-1)", "var(--chart-2)", "var(--chart-3)"];
const cardHeight = 50;
const cardGap = 8;

// SVG text has no layout, so names are cut on an estimated glyph width and
// dedicated clip paths keep labels from colliding with right-aligned watts.
function fit(text: string, width: number, fontSize: number) {
  const max = Math.max(1, Math.floor(width / (fontSize * 0.62)));
  return text.length > max
    ? `${text.slice(0, Math.max(1, max - 1)).trimEnd()}…`
    : text;
}

export function EnergyLiveSankey({
  view,
  language,
  currency,
}: {
  view: EnergyLiveView;
  language: string;
  /** ISO 4217 code of the Home Assistant instance. */
  currency: string;
}) {
  const t = messages(language);
  const id = useId().replace(/\W/g, "");
  const frame = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(318);
  const idle = view.totalWatts === 0 || view.branches.length === 0;
  useLayoutEffect(() => {
    const element = frame.current;
    if (!element) return;
    const measure = () => {
      if (element.clientWidth > 0) setWidth(element.clientWidth);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [idle]);
  const number = (value: number, digits = 0) =>
    new Intl.NumberFormat(locale(language), {
      maximumFractionDigits: digits,
    }).format(value);
  const money = (value: number, digits: number) =>
    new Intl.NumberFormat(locale(language), {
      style: "currency",
      currency,
      minimumFractionDigits: Math.min(digits, 2),
      maximumFractionDigits: digits,
    }).format(value);
  const watts = (value: number) => `${number(value)} W`;
  const title = t.energyLiveTitle[view.source];
  const pill = [
    t.energyLiveSource[view.source],
    ...(view.pricePerKwh === null
      ? []
      : [t.energyLivePrice(money(view.pricePerKwh, 3))]),
  ].join(" · ");
  const baseload = view.baseload;

  const label = (branch: LiveFlowBranch) =>
    branch.kind === "cycle"
      ? t.energyLiveCycle(branch.label)
      : branch.kind === "unmeasured"
        ? t.energyLiveUnmeasured
        : branch.kind === "other_rooms"
          ? `${branch.label} (${branch.roomCount})`
          : branch.label;
  const detail = (branch: LiveFlowBranch) => {
    if (branch.kind === "unmeasured") return t.energyLiveUnmeasuredDetail;
    if (branch.cycle)
      return [
        t.cycleRunning,
        `${number(branch.cycle.kwh, 2)} kWh`,
        ...(branch.cycle.cost === null ? [] : [money(branch.cycle.cost, 2)]),
      ].join(" · ");
    const plugs = [...branch.plugs]
      .sort((a, b) => b.watts - a.watts)
      .slice(0, wide ? 2 : 1)
      .map((plug) => `${plug.name} ${watts(plug.watts)}`)
      .join(" · ");
    const suffix = !wide && branch.plugs.length > 1 ? ` +${branch.plugs.length - 1}` : "";
    const detail = plugs + suffix;
    if (!wide && detail.length * 6.51 > cardWidth - 20) return `+${branch.plugs.length}`;
    return detail;
  };

  const wide = width >= 440;
  const rootWidth = wide ? 112 : 82;
  const cardX = wide ? 168 : 116;
  const cardWidth = Math.max(1, width - cardX - 2);
  const count = view.branches.length;
  const height = count * (cardHeight + cardGap) - cardGap + 4;
  const rootHeight = Math.min(110, height - 4);
  const rootRight = 2 + rootWidth;
  const bands = view.branches.map(
    (branch) => 4 + (Math.min(100, Math.max(0, branch.share)) / 100) * 18,
  );
  const stack = bands.reduce((sum, band) => sum + band, 0) + (count - 1) * 2;
  let cursor = height / 2 - stack / 2;
  let room = 0;
  const flows = view.branches.map((branch, index) => {
    const from = cursor + bands[index] / 2;
    cursor += bands[index] + 2;
    const y = 2 + index * (cardHeight + cardGap);
    const color =
      branch.kind === "cycle"
        ? "var(--running)"
        : branch.kind === "room"
          ? roomColors[room++ % roomColors.length]
          : "var(--muted-foreground)";
    const middle = (rootRight + cardX) / 2;
    const to = y + cardHeight / 2;
    const value =
      watts(branch.watts) + (wide ? ` · ${number(branch.share)} %` : "");
    const valueReserve = Math.ceil(value.length * 7.4) + 18;
    const nameWidth = Math.max(0, cardWidth - valueReserve - 11);
    return {
      branch,
      y,
      color,
      value,
      nameWidth,
      band: bands[index],
      path: `M ${rootRight} ${from} C ${middle} ${from}, ${middle} ${to}, ${cardX} ${to}`,
      name: fit(label(branch), nameWidth, 12),
      detail: fit(detail(branch), Math.max(0, cardWidth - 20), 10.5),
    };
  });

  return (
    <Tray
      info={
        baseload && (
          <>
            <span
              className="size-1.5 shrink-0 rounded-full"
              style={{ background: "var(--chart-2)" }}
            />
            <span className="truncate tabular-nums">
              {t.energyLiveBaseload(
                baseload.source,
                baseload.days,
                watts(baseload.watts),
                baseload.annualCost === null
                  ? null
                  : money(baseload.annualCost, 0),
              )}
            </span>
          </>
        )
      }
    >
      <section aria-labelledby={id} className="tray-card space-y-3 p-4">
        <div className="flex min-w-0 items-center justify-between gap-2">
          <h2 id={id} className="truncate font-medium">
            {title}
          </h2>
          <span
            className="shrink-0 rounded-full border px-2 py-0.5 text-xs tabular-nums"
            style={{
              background: "var(--secondary)",
              borderColor: "var(--border)",
              color: "var(--muted-foreground)",
            }}
          >
            {pill}
          </span>
        </div>
        {idle ? (
          <div>
            <p className="text-2xl font-semibold tabular-nums">{watts(0)}</p>
            <p className="text-xs text-muted-foreground">{t.energyLiveIdle}</p>
          </div>
        ) : (
          <div ref={frame}>
            <svg
              viewBox={`0 0 ${width} ${height}`}
              className="block w-full tabular-nums"
              role="img"
              aria-label={[
                `${title} · ${watts(view.totalWatts)}`,
                ...view.branches.map(
                  (branch) => `${label(branch)} ${watts(branch.watts)}`,
                ),
              ].join(", ")}
            >
              {flows.map(({ branch, path, color, band }) => (
                <g key={branch.id} fill="none" stroke={color}>
                  <path d={path} strokeWidth={band} strokeOpacity={0.28} />
                  <path d={path} strokeWidth={1.8} strokeOpacity={0.9} />
                </g>
              ))}
              <rect
                x={2}
                y={(height - rootHeight) / 2}
                width={rootWidth}
                height={rootHeight}
                rx={12}
                data-live-root
                fill="color-mix(in oklab, var(--foreground) 9%, var(--card))"
                stroke="color-mix(in oklab, var(--foreground) 24%, transparent)"
                strokeWidth={1}
              />
              <text
                x={2 + rootWidth / 2}
                y={height / 2 - 7}
                textAnchor="middle"
                fontSize={wide ? 11 : 10.5}
                fill="var(--muted-foreground)"
              >
                {t.energyLiveRoot[view.source]}
              </text>
              <text
                x={2 + rootWidth / 2}
                y={height / 2 + 12}
                textAnchor="middle"
                fontSize={wide ? 16 : 13.5}
                fontWeight={600}
                fill="var(--foreground)"
              >
                {watts(view.totalWatts)}
              </text>
              {flows.map(
                ({ branch, y, color, value, nameWidth, name, detail }, index) => (
                  <g key={branch.id}>
                    <clipPath id={`${id}-${index}`}>
                      <rect
                        x={cardX}
                        y={y}
                        width={Math.max(0, cardWidth - 6)}
                        height={cardHeight}
                      />
                    </clipPath>
                    <clipPath id={`${id}-name-${index}`}>
                      <rect
                        x={cardX + 11}
                        y={y}
                        width={nameWidth}
                        height={28}
                      />
                    </clipPath>
                    <rect
                      x={cardX}
                      y={y}
                      width={cardWidth}
                      height={cardHeight}
                      rx={10}
                      fill="var(--secondary)"
                      stroke="var(--border)"
                      strokeWidth={1}
                    />
                    <rect
                      x={cardX}
                      y={y + 9}
                      width={3.5}
                      height={32}
                      rx={2}
                      fill={color}
                    />
                    <g clipPath={`url(#${id}-${index})`}>
                      <text
                        x={cardX + 11}
                        y={y + 21}
                        fontSize={12}
                        fontWeight={500}
                        fill="var(--foreground)"
                        clipPath={`url(#${id}-name-${index})`}
                      >
                        {name}
                      </text>
                      <text
                        x={cardX + cardWidth - 9}
                        y={y + 21}
                        textAnchor="end"
                        fontSize={11.5}
                        fontWeight={600}
                        fill="var(--foreground)"
                      >
                        {value}
                      </text>
                      <text
                        x={cardX + 11}
                        y={y + 38}
                        fontSize={10.5}
                        fill="var(--muted-foreground)"
                      >
                        {detail}
                      </text>
                    </g>
                  </g>
                ),
              )}
            </svg>
          </div>
        )}
      </section>
    </Tray>
  );
}
