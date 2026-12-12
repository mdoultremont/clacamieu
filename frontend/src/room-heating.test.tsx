import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Home } from "./components/home";
import { Room } from "./components/room";
import { RoomCard } from "./components/room-card";
import { RoomLargeCard } from "./components/room-large-card";
import { PortalContainerContext } from "./portal-container";
import { buildHomeView } from "./home-view";
import { buildRoomCards, buildRoomFooter } from "./room-card";
import { buildRoomView } from "./room-view";
import { buildSecurityView } from "./security-view";
import { homeVacuumSummary } from "./home-vacuum-summary";
import type { DashboardConfig, HassEntity, HassLike } from "./types";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
let portal: HTMLDivElement;

afterEach(async () => {
  vi.useRealTimers();
  await act(async () => root?.unmount());
  container?.remove();
  portal?.remove();
});

function fixture(): HassLike {
  const states: HassLike["states"] = {};
  const entities: HassLike["entities"] = {};
  const add = (
    id: string,
    state: string,
    attributes: HassEntity["attributes"],
    device: string,
  ) => {
    states[id] = {
      entity_id: id,
      state,
      attributes,
      last_changed: "",
      last_updated: "",
      context: { id: "test", parent_id: null, user_id: null },
    };
    entities[id] = { entity_id: id, device_id: device };
  };
  add(
    "sensor.clara_temp",
    "18.4",
    { device_class: "temperature", unit_of_measurement: "°C" },
    "room_sensor",
  );
  add(
    "climate.clara_trv",
    "heat",
    {
      friendly_name: "Thermostat Clara",
      current_temperature: 17.0,
      temperature: 18.0,
      hvac_modes: ["off", "heat"],
      hvac_action: "heating",
      preset_mode: "none",
      preset_modes: ["home", "away", "none"],
      min_temp: 5,
      max_temp: 35,
    },
    "trv",
  );
  return {
    states,
    entities,
    devices: {
      room_sensor: {
        id: "room_sensor",
        area_id: "clara",
        name: "Sensor",
        name_by_user: null,
      },
      trv: { id: "trv", area_id: "clara", name: "TRV", name_by_user: null },
    },
    areas: {
      clara: { area_id: "clara", name: "Chambre Clara", icon: null },
    },
    panels: {},
    language: "fr",
    user: { id: "u1", name: "User", is_admin: true },
    callWS: vi.fn(async () => ({})) as HassLike["callWS"],
    callService: vi.fn(),
  };
}

const config: DashboardConfig = { home_cards: null, rooms: null };

describe("RoomCard heating chip and drawer", () => {
  it("opens the heating drawer, accumulates rapid taps into one debounced call, and switches modes", async () => {
    vi.useFakeTimers();
    const hass = fixture();
    const [card] = buildRoomCards(hass, config, new Set());
    const onAction = vi.fn(async () => true);

    container = document.createElement("div");
    portal = document.createElement("div");
    document.body.append(container, portal);
    root = createRoot(container);

    await act(async () =>
      root.render(
        <PortalContainerContext value={portal}>
          <RoomCard
            room={card}
            today={null}
            language="fr"
            isBusy={() => false}
            onAction={onAction}
          />
        </PortalContainerContext>,
      ),
    );

    const chip = container.querySelector(
      'button[aria-label^="Régler le chauffage dans Chambre Clara"]',
    ) as HTMLButtonElement | null;
    expect(chip).not.toBeNull();
    expect(chip?.textContent).toContain("→ 18°");

    await act(async () => chip!.click());

    expect(portal.textContent).toContain("Pièce à 18,4° · Vanne à 17°");
    const close = portal.querySelector(
      'button[aria-label="Fermer"]',
    ) as HTMLButtonElement | null;
    expect(close).not.toBeNull();
    const raise = portal.querySelector(
      'button[aria-label="Monter la consigne de Thermostat Clara"]',
    ) as HTMLButtonElement | null;
    expect(raise).not.toBeNull();

    // Three rapid taps: 18 -> 18.5 -> 19 -> 19.5, committed once after debounce.
    await act(async () => {
      raise!.click();
      raise!.click();
      raise!.click();
    });
    expect(portal.textContent).toContain("19,5°");
    expect(onAction).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(400);
    });
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction).toHaveBeenCalledWith(
      expect.objectContaining({
        domain: "climate",
        service: "set_temperature",
        entityId: "climate.clara_trv",
        data: { temperature: 19.5 },
      }),
    );

    const away = [...portal.querySelectorAll("button")].find(
      (btn) => btn.textContent === "Absent",
    );
    expect(away).toBeDefined();
    await act(async () => away!.click());
    expect(onAction).toHaveBeenCalledWith(
      expect.objectContaining({
        domain: "climate",
        service: "set_preset_mode",
        entityId: "climate.clara_trv",
        data: { preset_mode: "away" },
      }),
    );
  });

  it("does not emit No sensors for a heater-only room", () => {
    const hass = fixture();
    delete hass.states["sensor.clara_temp"];
    const [card] = buildRoomCards(hass, config, new Set());
    expect(card.heaters).toHaveLength(1);
    expect(buildRoomFooter(card, null, "fr")).toEqual([]);
  });

  it("places the heater chip on the right alongside the room name in RoomCard and under the temperature in RoomLargeCard", async () => {
    const hass = fixture();
    const [card] = buildRoomCards(hass, config, new Set());

    container = document.createElement("div");
    portal = document.createElement("div");
    document.body.append(container, portal);
    root = createRoot(container);

    await act(async () =>
      root.render(
        <PortalContainerContext value={portal}>
          <RoomCard
            room={card}
            today={null}
            language="fr"
            isBusy={() => false}
            onAction={vi.fn()}
          />
          <RoomLargeCard
            room={card}
            today={null}
            language="fr"
            isBusy={() => false}
            onAction={vi.fn()}
          />
        </PortalContainerContext>,
      ),
    );

    const [smallCard, largeCard] = container.querySelectorAll(".tray-card");
    const smallChip = smallCard.querySelector(
      'button[aria-label^="Régler le chauffage"]',
    )!;
    const smallName = smallCard.querySelector("p")!;
    expect(smallChip.parentElement).toBe(smallName.parentElement);
    expect(smallChip.parentElement?.className).toContain("flex-wrap");
    expect(smallChip.className).toContain("ml-auto");

    const largeChip = largeCard.querySelector(
      'button[aria-label^="Régler le chauffage"]',
    )!;
    const largeTemp = [...largeCard.querySelectorAll("span")].find(
      (el) => el.textContent === "18,4°",
    )!;
    expect(largeChip.parentElement).toBe(largeTemp.parentElement);
    expect(largeChip.parentElement?.className).toContain("items-end");
  });

  it.each(["small", "large", undefined] as const)(
    "preserves heating controls on Home with room size %s",
    async (size) => {
      const hass = fixture();
      const homeConfig: DashboardConfig = {
        home_cards: [{ id: "rooms", type: "rooms", area_ids: ["clara"] }],
        rooms: [{ area_id: "clara", size }],
      };
      const view = buildHomeView(hass, homeConfig, new Date());

      container = document.createElement("div");
      portal = document.createElement("div");
      document.body.append(container, portal);
      root = createRoot(container);

      await act(async () =>
        root.render(
          <PortalContainerContext value={portal}>
            <Home
              view={view}
              now={new Date()}
              hass={hass}
              language="fr"
              security={buildSecurityView(hass, homeConfig)}
              vacuum={homeVacuumSummary(hass, homeConfig)}
              isBusy={() => false}
              onAction={vi.fn()}
            />
          </PortalContainerContext>,
        ),
      );

      expect(container.querySelector(".grid-cols-2")).not.toBeNull();
      const chip = container.querySelector(
        'button[aria-label^="Régler le chauffage dans Chambre Clara"]',
      )!;
      expect(chip).not.toBeNull();
      expect(chip.parentElement?.className).toContain(
        size === "large" ? "items-end" : "flex-wrap",
      );
    },
  );
});

describe("Room page heating section", () => {
  it("renders the heating card with stepper, valve temp subtitle, and mode controls", async () => {
    vi.useFakeTimers();
    const hass = fixture();
    const view = buildRoomView(hass, config, "clara")!;
    const onAction = vi.fn(async () => true);
    const onMoreInfo = vi.fn();

    container = document.createElement("div");
    portal = document.createElement("div");
    document.body.append(container, portal);
    root = createRoot(container);

    await act(async () =>
      root.render(
        <PortalContainerContext value={portal}>
          <Room
            view={view}
            hass={hass}
            now={new Date()}
            lighting={null}
            language="fr"
            onMoreInfo={onMoreInfo}
            isBusy={() => false}
            onAction={onAction}
          />
        </PortalContainerContext>,
      ),
    );

    expect(container.textContent).toContain("Chauffage");
    expect(container.textContent).toContain("Thermostat Clara");
    expect(container.textContent).toContain("Vanne à 17°");

    const lower = container.querySelector(
      'button[aria-label="Baisser la consigne de Thermostat Clara"]',
    ) as HTMLButtonElement | null;
    expect(lower).not.toBeNull();
    await act(async () => {
      lower!.click();
      vi.advanceTimersByTime(400);
    });
    expect(onAction).toHaveBeenCalledWith(
      expect.objectContaining({
        domain: "climate",
        service: "set_temperature",
        entityId: "climate.clara_trv",
        data: { temperature: 17.5 },
      }),
    );

    const off = [...container.querySelectorAll("button")].find(
      (btn) => btn.textContent === "Arrêt",
    );
    expect(off).toBeDefined();
    await act(async () => off!.click());
    expect(onAction).toHaveBeenCalledWith(
      expect.objectContaining({
        domain: "climate",
        service: "set_hvac_mode",
        entityId: "climate.clara_trv",
        data: { hvac_mode: "off" },
      }),
    );
  });

  async function mountRoom(
    hass: HassLike,
    onAction: (action: unknown) => Promise<boolean>,
  ) {
    container = document.createElement("div");
    portal = document.createElement("div");
    document.body.append(container, portal);
    root = createRoot(container);
    const render = (next = hass) =>
      act(async () =>
        root.render(
          <PortalContainerContext value={portal}>
            <Room
              view={buildRoomView(next, config, "clara")!}
              hass={next}
              now={new Date()}
              lighting={null}
              language="fr"
              onMoreInfo={vi.fn()}
              isBusy={() => false}
              onAction={onAction}
            />
          </PortalContainerContext>,
        ),
      );
    await render();
    const raise = container.querySelector(
      'button[aria-label="Monter la consigne de Thermostat Clara"]',
    ) as HTMLButtonElement;
    return { render, raise };
  }
  const temperatures = (onAction: ReturnType<typeof vi.fn>) =>
    onAction.mock.calls.map(([action]) => action.data.temperature);
  // Home Assistant hands over a new object on every state change.
  const report = (hass: HassLike, temperature: number): HassLike => {
    const valve = hass.states["climate.clara_trv"];
    return {
      ...hass,
      states: {
        ...hass.states,
        "climate.clara_trv": {
          ...valve,
          attributes: { ...valve.attributes, temperature },
        },
      },
    };
  };

  it("steps from the committed target while the valve has not reported it", async () => {
    vi.useFakeTimers();
    const onAction = vi.fn(async () => true);
    const { raise } = await mountRoom(fixture(), onAction);

    await act(async () => {
      raise.click();
      raise.click();
    });
    await act(async () => {
      vi.advanceTimersByTime(350);
    });
    expect(temperatures(onAction)).toEqual([19]);

    // The valve still reports 18°, so the next tap builds on the 19° just sent.
    await act(async () => raise.click());
    expect(container.textContent).toContain("19,5°");
    await act(async () => {
      vi.advanceTimersByTime(350);
    });
    expect(temperatures(onAction)).toEqual([19, 19.5]);
  });

  it("steps from the valve's target again once it reports", async () => {
    vi.useFakeTimers();
    const hass = fixture();
    const onAction = vi.fn(async () => true);
    const { raise, render } = await mountRoom(hass, onAction);

    await act(async () => raise.click());
    await act(async () => {
      vi.advanceTimersByTime(350);
    });
    // Someone turned the valve by hand while the commit was on its way.
    await render(report(hass, 21));
    expect(container.textContent).toContain("21°");
    await act(async () => raise.click());
    await act(async () => {
      vi.advanceTimersByTime(350);
    });
    expect(temperatures(onAction)).toEqual([18.5, 21.5]);
  });

  it("drops a committed target the valve never reports", async () => {
    vi.useFakeTimers();
    const onAction = vi.fn(async () => true);
    const { raise } = await mountRoom(fixture(), onAction);

    await act(async () => raise.click());
    await act(async () => {
      vi.advanceTimersByTime(350);
    });
    expect(container.textContent).toContain("18,5°");
    await act(async () => {
      vi.advanceTimersByTime(30_000);
    });
    expect(container.textContent).not.toContain("18,5°");
    await act(async () => raise.click());
    await act(async () => {
      vi.advanceTimersByTime(350);
    });
    expect(temperatures(onAction)).toEqual([18.5, 18.5]);
  });

  it("reverts pending target when onAction returns false and cancels debounce on mode switch", async () => {
    vi.useFakeTimers();
    const hass = fixture();
    const view = buildRoomView(hass, config, "clara")!;
    const onAction = vi.fn(async () => false);

    container = document.createElement("div");
    portal = document.createElement("div");
    document.body.append(container, portal);
    root = createRoot(container);

    await act(async () =>
      root.render(
        <PortalContainerContext value={portal}>
          <Room
            view={view}
            hass={hass}
            now={new Date()}
            lighting={null}
            language="fr"
            onMoreInfo={vi.fn()}
            isBusy={() => false}
            onAction={onAction}
          />
        </PortalContainerContext>,
      ),
    );

    const raise = container.querySelector(
      'button[aria-label="Monter la consigne de Thermostat Clara"]',
    ) as HTMLButtonElement;
    await act(async () => raise.click());
    expect(container.textContent).toContain("18,5°");

    // Failed commit reverts pending target back to 18°.
    await act(async () => {
      vi.advanceTimersByTime(400);
      await Promise.resolve();
    });
    expect(container.textContent).toContain("18°");
    expect(container.textContent).not.toContain("18,5°");

    // Switching mode cancels a pending debounce timer so set_temperature is not sent.
    onAction.mockClear();
    await act(async () => raise.click());
    const off = [...container.querySelectorAll("button")].find(
      (btn) => btn.textContent === "Arrêt",
    )!;
    await act(async () => off.click());
    await act(async () => {
      vi.advanceTimersByTime(400);
    });
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction).toHaveBeenCalledWith(
      expect.objectContaining({ service: "set_hvac_mode" }),
    );
  });
});
