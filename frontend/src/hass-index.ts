import type { HassEntity, HassLike } from "./types";

type Bucket = Map<string, HassEntity[]>;
interface HassIndex {
  area: Bucket;
  device: Bucket;
  domain: Bucket;
}

const indexes = new WeakMap<HassLike, HassIndex>();

function append(
  bucket: Bucket,
  key: string | null | undefined,
  entity: HassEntity,
) {
  if (!key) return;
  const entries = bucket.get(key);
  if (entries) entries.push(entity);
  else bucket.set(key, [entity]);
}

export function hassIndex(hass: HassLike): HassIndex {
  const cached = indexes.get(hass);
  if (cached) return cached;
  const index: HassIndex = {
    area: new Map(),
    device: new Map(),
    domain: new Map(),
  };
  for (const entity of Object.values(hass.states)) {
    const entry = hass.entities[entity.entity_id];
    const device = entry?.device_id;
    append(index.device, device, entity);
    append(
      index.area,
      entry?.area_id ?? (device && hass.devices[device]?.area_id),
      entity,
    );
    append(index.domain, entity.entity_id.split(".", 1)[0], entity);
  }
  indexes.set(hass, index);
  return index;
}
