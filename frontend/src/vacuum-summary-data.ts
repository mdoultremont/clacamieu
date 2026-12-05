import { hassIndex } from "./hass-index";
import { numeric } from "./home-view";
import { locale, messages, numberFormat, type Messages } from "./i18n";
import type { DashboardConfig, HassLike, HassEntity } from "./types";
import type { VacuumView, VacuumRoom } from "./vacuum-view";

export function selectedVacuum(hass: HassLike, config: DashboardConfig) {
  const configured = config.home_cards?.find(
    (card) => card.type === "vacuum" && !card.hidden,
  );
  return configured && "entity_id" in configured
    ? hass.states[configured.entity_id]
    : (hassIndex(hass).domain.get("vacuum") ?? []).find(
        (entity) => !hass.entities[entity.entity_id]?.hidden,
      );
}

export function vacuumContext(hass: HassLike, config: DashboardConfig) {
  const vacuum = selectedVacuum(hass, config);
  if (!vacuum) return null;
  const t = messages(hass.language);
  const number = numberFormat(hass.language, 0, 1);
  const deviceId = hass.entities[vacuum.entity_id]?.device_id;
  const siblings = deviceId
    ? (hassIndex(hass).device.get(deviceId) ?? []).filter(
        (entity) => !hass.entities[entity.entity_id]?.hidden,
      )
    : [];
  // A longer match adds a qualifier, such as total_cleaning_time or room_1_cleaning_mode.
  const sibling = (domain: string, key: string) =>
    siblings
      .filter(
        (entity) =>
          entity.entity_id.startsWith(`${domain}.`) &&
          entity.entity_id.endsWith(`_${key}`),
      )
      .sort((a, b) => a.entity_id.length - b.entity_id.length)[0];
  const sensor = (key: string) => sibling("sensor", key);
  return { vacuum, siblings, sibling, sensor, number, t };
}

export function vacuumReadings(
  { vacuum, sensor }: NonNullable<ReturnType<typeof vacuumContext>>,
  language: string,
  mapRooms: VacuumRoom[],
) {
  const attributes = vacuum.attributes;
  const roomSensor = sensor("current_room");
  const currentRoom =
    roomSensor && !["unknown", "unavailable"].includes(roomSensor.state)
      ? roomSensor.state
      : typeof attributes.current_room === "string"
        ? attributes.current_room
        : (mapRooms.find(({ id }) => id === attributes.current_segment)?.name ??
          null);
  const progress = numeric(sensor("cleaning_progress")?.state);
  const lastCleanedAt = lastCleaned(
    sensor("cleaning_history")?.state,
    language,
  );
  return { roomSensor, currentRoom, progress, lastCleaned: lastCleanedAt };
}

type PartKey = keyof Messages["vacuumParts"];

// Dreame names each consumable by the key its maintenance sensor lists and
// its reset button uses; some percentage sensors add a qualifier to that key.
// Most parts wear with cleaning time, which Home Assistant may display in days;
// the rest expire with calendar time.
const parts: [PartKey, string, "use" | "calendar"][] = [
  ["main_brush", "main_brush", "use"],
  ["side_brush", "side_brush", "use"],
  ["filter", "filter", "use"],
  ["tank_filter", "tank_filter", "use"],
  ["sensor", "sensor_dirty", "use"],
  ["mop_pad", "mop_pad", "use"],
  ["silver_ion", "silver_ion", "calendar"],
  ["detergent", "detergent", "calendar"],
  ["squeegee", "squeegee", "use"],
  ["onboard_dirty_water_tank", "onboard_dirty_water_tank", "use"],
  ["dirty_water_channel", "dirty_water_channel_dirty", "use"],
  ["deodorizer", "deodorizer", "calendar"],
  ["wheel", "wheel_dirty", "use"],
  ["scale_inhibitor", "scale_inhibitor", "calendar"],
  ["fluffing_roller", "fluffing_roller_dirty", "use"],
  ["roller_mop_filter", "roller_mop_filter_dirty", "use"],
  ["water_outlet_filter", "water_outlet_filter_dirty", "use"],
  ["washboard_cleaning", "washboard_cleaning", "calendar"],
];

const stationParts = [
  ["dust_bag_status", "dust_bag"],
  ["clean_water_tank_status", "clean_water"],
  ["dirty_water_tank_status", "dirty_water"],
  ["detergent_status", "detergent"],
] as const;

export function orderedRooms(
  attributes: HassEntity["attributes"],
): VacuumRoom[] {
  const raw: unknown = attributes.rooms;
  const list: unknown =
    raw &&
    typeof raw === "object" &&
    !Array.isArray(raw) &&
    typeof attributes.selected_map === "string"
      ? (raw as Record<string, unknown>)[attributes.selected_map]
      : raw;
  const rooms = Array.isArray(list)
    ? list.flatMap((room: unknown) => {
        if (!room || typeof room !== "object") return [];
        const { id, name, icon } = room as Record<string, unknown>;
        return typeof id === "number" &&
          Number.isInteger(id) &&
          id > 0 &&
          typeof name === "string"
          ? [{ id, name, icon: typeof icon === "string" ? icon : null }]
          : [];
      })
    : [];
  const sequence: unknown[] = Array.isArray(attributes.cleaning_sequence)
    ? attributes.cleaning_sequence
    : [];
  const position = (id: number) => {
    const index = sequence.indexOf(id);
    return index < 0 ? sequence.length : index;
  };
  return rooms
    .map((room, index) => ({ room, index }))
    .sort(
      (a, b) => position(a.room.id) - position(b.room.id) || a.index - b.index,
    )
    .map(({ room }, index) => ({ ...room, sequence: index + 1 }));
}

export function station(
  attributes: HassEntity["attributes"],
  t: ReturnType<typeof messages>,
): VacuumView["station"] {
  const present = stationParts.filter(
    ([attribute]) => typeof attributes[attribute] === "string",
  );
  if (!present.length) return null;
  const problems = [
    ...present
      .filter(
        ([attribute]) =>
          !["installed", "disabled", "checking", "unknown"].includes(
            normalize(attributes[attribute]),
          ),
      )
      .map(([, part]) => t.stationParts[part]),
    ...(typeof attributes.low_water_warning === "string" &&
    normalize(attributes.low_water_warning) !== "no_warning"
      ? [t.stationLowWater]
      : []),
  ];
  const autoEmpty =
    typeof attributes.auto_empty_mode === "string"
      ? normalize(attributes.auto_empty_mode)
      : null;
  const hotWater =
    typeof attributes.hot_water_status === "string"
      ? normalize(attributes.hot_water_status)
      : null;
  const info = [
    autoEmpty &&
      (t.autoEmptyModes[autoEmpty as keyof typeof t.autoEmptyModes] ??
        humanize(autoEmpty)),
    hotWater === "enabled" || hotWater === "disabled"
      ? t.hotWater[hotWater]
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return {
    ready: !problems.length,
    parts: present.map(([, part]) => t.stationParts[part]),
    alert: problems.length ? problems.join(" · ") : null,
    info: info || null,
  };
}

/** Dreame attributes carry display names such as "Not installed". */
export function normalize(value: unknown) {
  return String(value).trim().toLowerCase().replaceAll(" ", "_");
}

export function humanize(value: string) {
  const text = value.replaceAll("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function lastCleaned(state: string | undefined, language: string) {
  const time = state ? Date.parse(state) : Number.NaN;
  return Number.isFinite(time)
    ? new Intl.DateTimeFormat(locale(language), {
        weekday: "short",
        day: "numeric",
        month: "short",
      }).format(time)
    : null;
}

export function consumables(siblings: HassEntity[]) {
  const flags: unknown = siblings.find(
    (entity) =>
      entity.entity_id.startsWith("binary_sensor.") &&
      entity.entity_id.endsWith("_maintenance"),
  )?.attributes.items;
  return siblings
    .flatMap((entity) => {
      const percent = numeric(entity.state);
      const part = parts
        .filter(([, key]) => entity.entity_id.endsWith(`_${key}_left`))
        .sort((a, b) => b[1].length - a[1].length)[0];
      if (
        !part ||
        !entity.entity_id.startsWith("sensor.") ||
        entity.attributes.unit_of_measurement !== "%" ||
        percent === null ||
        percent < 0 ||
        percent > 100
      )
        return [];
      const [item, key, clock] = part;
      return [
        {
          entity,
          item,
          key,
          clock,
          percent,
          flagged: Array.isArray(flags) ? flags.includes(item) : percent < 10,
        },
      ];
    })
    .sort((a, b) => a.percent - b.percent);
}
