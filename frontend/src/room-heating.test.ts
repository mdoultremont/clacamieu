import { describe, expect, it } from "vitest";
import { buildRoomHeaters } from "./room-heating";
import { areaSensor } from "./room-sensors";
import type { HassEntity, HassLike } from "./types";

function makeHass(
  states: Record<string, Partial<HassEntity>>,
  entities: HassLike["entities"] = {},
  devices: HassLike["devices"] = {},
  language = "fr",
): HassLike {
  const fullStates: HassLike["states"] = {};
  for (const [id, partial] of Object.entries(states)) {
    fullStates[id] = {
      entity_id: id,
      state: partial.state ?? "heat",
      attributes: partial.attributes ?? {},
      last_changed: "",
      last_updated: "",
      context: { id: "test", parent_id: null, user_id: null },
    };
  }
  return {
    states: fullStates,
    entities,
    devices,
    areas: {
      clara: { area_id: "clara", name: "Chambre Clara", icon: null },
    },
    panels: {},
    language,
    user: { id: "u1", name: "User", is_admin: true },
    callWS: async () => ({}) as never,
    callService: async () => ({}),
  };
}

describe("buildRoomHeaters", () => {
  it("derives heating state, 0.5° default step, and Normal/Away/Off modes", () => {
    const hass = makeHass(
      {
        "climate.clara_trv": {
          state: "heat",
          attributes: {
            friendly_name: "Thermostat Clara",
            current_temperature: 17.0,
            temperature: 18.0,
            hvac_modes: ["off", "heat"],
            hvac_action: "heating",
            preset_mode: "none",
            preset_modes: ["home", "away", "none"],
            min_temp: 5.0,
            max_temp: 35.0,
            target_temp_step: null,
          },
        },
      },
      {
        "climate.clara_trv": {
          entity_id: "climate.clara_trv",
          device_id: "dev_trv",
        },
      },
      {
        dev_trv: {
          id: "dev_trv",
          area_id: "clara",
          name: "TRV",
          name_by_user: null,
        },
      },
    );

    const [heater] = buildRoomHeaters(hass, "clara");
    expect(heater).toMatchObject({
      id: "climate.clara_trv",
      name: "Thermostat Clara",
      available: true,
      heating: true,
      off: false,
      away: false,
      targetTemperature: 18,
      targetDisplay: "18",
      currentTemperature: 17,
      currentDisplay: "17",
      step: 0.5,
    });
    expect(heater.stepDown).toMatchObject({
      domain: "climate",
      service: "set_temperature",
      data: { temperature: 17.5 },
    });
    expect(heater.stepUp).toMatchObject({
      domain: "climate",
      service: "set_temperature",
      data: { temperature: 18.5 },
    });
    expect(heater.modes.map((m) => [m.key, m.active, m.action.service])).toEqual([
      ["normal", true, "set_hvac_mode"],
      ["away", false, "set_preset_mode"],
      ["off", false, "set_hvac_mode"],
    ]);
  });

  it("uses set_preset_mode to leave Away back to Normal", () => {
    const hass = makeHass(
      {
        "climate.clara_trv": {
          state: "heat",
          attributes: {
            friendly_name: "Thermostat Clara",
            temperature: 16.5,
            hvac_modes: ["off", "heat"],
            hvac_action: "idle",
            preset_mode: "away",
            preset_modes: ["home", "away", "none"],
          },
        },
      },
      { "climate.clara_trv": { entity_id: "climate.clara_trv", area_id: "clara" } },
    );

    const [heater] = buildRoomHeaters(hass, "clara");
    expect(heater.heating).toBe(false);
    expect(heater.away).toBe(true);
    expect(heater.targetDisplay).toBe("16,5");
    expect(heater.modes[0]).toMatchObject({
      key: "normal",
      active: false,
      action: {
        domain: "climate",
        service: "set_preset_mode",
        data: { preset_mode: "none" },
      },
    });
    expect(heater.modes[1]).toMatchObject({ key: "away", active: true });
  });

  it("disables stepping when off or at min/max bounds and respects custom step", () => {
    const offHass = makeHass(
      {
        "climate.clara_trv": {
          state: "off",
          attributes: {
            temperature: 18,
            hvac_modes: ["off", "heat"],
            hvac_action: "off",
          },
        },
      },
      { "climate.clara_trv": { entity_id: "climate.clara_trv", area_id: "clara" } },
    );
    const [offHeater] = buildRoomHeaters(offHass, "clara");
    expect(offHeater.off).toBe(true);
    expect(offHeater.stepDown).toBeNull();
    expect(offHeater.stepUp).toBeNull();
    expect(offHeater.modes.map((m) => [m.key, m.active])).toEqual([
      ["normal", false],
      ["off", true],
    ]);

    const boundHass = makeHass(
      {
        "climate.clara_trv": {
          state: "heat",
          attributes: {
            temperature: 30,
            min_temp: 10,
            max_temp: 30,
            target_temp_step: 1,
            hvac_modes: ["heat"],
          },
        },
      },
      { "climate.clara_trv": { entity_id: "climate.clara_trv", area_id: "clara" } },
    );
    const [boundHeater] = buildRoomHeaters(boundHass, "clara");
    expect(boundHeater.step).toBe(1);
    expect(boundHeater.stepUp).toBeNull();
    expect(boundHeater.stepDown).toMatchObject({ data: { temperature: 29 } });
    expect(boundHeater.modes).toEqual([]);
  });

  it("ignores hidden and diagnostic climate entities", () => {
    const hass = makeHass(
      {
        "climate.hidden_trv": { state: "heat", attributes: {} },
        "climate.diag_trv": { state: "heat", attributes: {} },
      },
      {
        "climate.hidden_trv": {
          entity_id: "climate.hidden_trv",
          area_id: "clara",
          hidden: true,
        },
        "climate.diag_trv": {
          entity_id: "climate.diag_trv",
          area_id: "clara",
          entity_category: "diagnostic",
        },
      },
    );
    expect(buildRoomHeaters(hass, "clara")).toEqual([]);
  });
});

describe("areaSensor temperature priority", () => {
  it("prefers a dedicated room temperature sensor over a radiator valve sensor", () => {
    const hass = makeHass(
      {
        "sensor.clara_trv_temperature": {
          state: "17.0",
          attributes: { device_class: "temperature" },
        },
        "climate.clara_trv": {
          state: "heat",
          attributes: {},
        },
        "sensor.clara_room_temperature": {
          state: "18.4",
          attributes: { device_class: "temperature" },
        },
      },
      {
        "sensor.clara_trv_temperature": {
          entity_id: "sensor.clara_trv_temperature",
          device_id: "dev_trv",
        },
        "climate.clara_trv": {
          entity_id: "climate.clara_trv",
          device_id: "dev_trv",
        },
        "sensor.clara_room_temperature": {
          entity_id: "sensor.clara_room_temperature",
          device_id: "dev_room",
        },
      },
      {
        dev_trv: {
          id: "dev_trv",
          area_id: "clara",
          name: "TRV",
          name_by_user: null,
        },
        dev_room: {
          id: "dev_room",
          area_id: "clara",
          name: "Room sensor",
          name_by_user: null,
        },
      },
    );
    expect(areaSensor(hass, "clara", "temperature")?.entity_id).toBe(
      "sensor.clara_room_temperature",
    );
  });
});
