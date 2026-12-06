import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Room } from "./components/room";
import { RoomScenesEditor } from "./components/room-scenes-editor";
import { PortalContainerContext } from "./portal-container";
import { buildRoomLighting } from "./room-lighting";
import { buildRoomView } from "./room-view";
import type { HassEntity, HassLike } from "./types";
import type { RoomScenesApi } from "./use-room-scenes";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
let portal: HTMLDivElement;

afterEach(async () => {
  await act(async () => root?.unmount());
  container?.remove();
  portal?.remove();
});

async function mount(node: ReactElement) {
  container = document.createElement("div");
  portal = document.createElement("div");
  document.body.append(container, portal);
  root = createRoot(container);
  await act(async () => {
    root.render(
      <PortalContainerContext.Provider value={portal}>
        {node}
      </PortalContainerContext.Provider>,
    );
  });
}

function entity(
  entity_id: string,
  state: string,
  attributes: Record<string, unknown> = {},
): HassEntity {
  return {
    entity_id,
    state,
    attributes,
    last_changed: "",
    last_updated: "",
    context: { id: "", parent_id: null, user_id: null },
  };
}

function makeHass(isAdmin = true): HassLike {
  return {
    areas: { living: { area_id: "living", name: "Salon", icon: null } },
    devices: {},
    entities: {
      "light.salon_ceiling": { entity_id: "light.salon_ceiling", area_id: "living" },
      "scene.salon_ambiance": { entity_id: "scene.salon_ambiance", area_id: "living" },
    },
    states: {
      "light.salon_ceiling": entity("light.salon_ceiling", "on", {
        friendly_name: "Plafonnier",
        supported_color_modes: ["color_temp"],
        min_color_temp_kelvin: 2200,
        max_color_temp_kelvin: 4000,
        brightness: 191,
        color_mode: "color_temp",
        color_temp_kelvin: 2700,
      }),
      "scene.salon_ambiance": entity("scene.salon_ambiance", "unknown", {
        friendly_name: "Ambiance",
      }),
    },
    panels: {},
    user: { id: "u1", name: "User", is_admin: isAdmin },
    language: "fr",
    callService: vi.fn(async () => undefined),
    callWS: vi.fn(async () => ({}) as never),
  };
}

function makeScenesApi(overrides: Partial<RoomScenesApi> = {}): RoomScenesApi {
  return {
    data: {
      area_id: "living",
      active_scene_id: "scene.salon_ambiance",
      scenes: [
        {
          entity_id: "scene.salon_ambiance",
          scene_id: "sc1",
          name: "Ambiance",
          editable: true,
          platform: "homeassistant",
          in_cycle: true,
          lights: {
            "light.salon_ceiling": {
              on: true,
              brightness_pct: 75,
              color_temp_kelvin: 2700,
            },
          },
        },
      ],
    },
    loading: false,
    refresh: vi.fn(async () => undefined),
    seedDefaults: vi.fn(async () => ({
      area_id: "living",
      active_scene_id: null,
      scenes: [],
    })),
    saveScene: vi.fn(async () => ({
      area_id: "living",
      active_scene_id: "scene.salon_ambiance",
      scenes: [],
    })),
    deleteScene: vi.fn(async () => ({
      area_id: "living",
      active_scene_id: null,
      scenes: [],
    })),
    reorderScenes: vi.fn(async () => ({
      area_id: "living",
      active_scene_id: null,
      scenes: [],
    })),
    previewScene: vi.fn(async () => undefined),
    restorePreview: vi.fn(async () => undefined),
    ...overrides,
  };
}

describe("Room scenes integration & editor", () => {
  it("shows the admin edit scenes button and hides it for non-admins", async () => {
    const adminHass = makeHass(true);
    const api = makeScenesApi();
    const view = buildRoomView(adminHass, { home_cards: null, rooms: null }, "living")!;
    const lighting = buildRoomLighting(adminHass, "living", new Set(), api.data)!;

    await mount(
      <Room
        view={view}
        hass={adminHass}
        lighting={lighting}
        scenesApi={api}
        language="fr"
        now={new Date()}
        onMoreInfo={() => undefined}
        isBusy={() => false}
        onAction={async () => true}
      />,
    );
    expect(
      container.querySelector('button[aria-label="Modifier les scènes"]'),
    ).not.toBeNull();

    const guestHass = makeHass(false);
    await act(async () => {
      root.render(
        <PortalContainerContext.Provider value={portal}>
          <Room
            view={view}
            hass={guestHass}
            lighting={lighting}
            scenesApi={api}
            language="fr"
            now={new Date()}
            onMoreInfo={() => undefined}
            isBusy={() => false}
            onAction={async () => true}
          />
        </PortalContainerContext.Provider>,
      );
    });
    expect(
      container.querySelector('button[aria-label="Modifier les scènes"]'),
    ).toBeNull();
  });

  it("seeds default scenes from empty state in one tap", async () => {
    const hass = makeHass(true);
    const api = makeScenesApi({
      data: { area_id: "living", active_scene_id: null, scenes: [] },
    });
    await mount(
      <RoomScenesEditor
        areaId="living"
        roomName="Salon"
        hass={hass}
        language="fr"
        open={true}
        onOpenChange={() => undefined}
        scenesApi={api}
      />,
    );
    const seedBtn = [...portal.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("Créer les scènes par défaut"),
    );
    expect(seedBtn).toBeDefined();
    await act(async () => {
      seedBtn!.click();
    });
    expect(api.seedDefaults).toHaveBeenCalledWith("fr");
  });

  it("opens a scene, toggles a light off with live preview, and saves", async () => {
    const hass = makeHass(true);
    const api = makeScenesApi();
    await mount(
      <RoomScenesEditor
        areaId="living"
        roomName="Salon"
        hass={hass}
        language="fr"
        open={true}
        onOpenChange={() => undefined}
        scenesApi={api}
      />,
    );
    const editBtn = [...portal.querySelectorAll("button")].find((b) =>
      b.getAttribute("aria-label")?.includes("Modifier"),
    );
    expect(editBtn).toBeDefined();
    await act(async () => {
      editBtn!.click();
    });

    const nameInput = portal.querySelector<HTMLInputElement>(
      'input[aria-label="Nom de la scène"]',
    );
    expect(nameInput?.value).toBe("Ambiance");
    expect(api.previewScene).toHaveBeenCalledTimes(1);

    const lampSwitch = portal.querySelector<HTMLElement>(
      '[role="switch"][aria-label="Plafonnier"]',
    );
    expect(lampSwitch).not.toBeNull();
    await act(async () => {
      lampSwitch!.click();
    });
    expect(api.previewScene).toHaveBeenLastCalledWith({
      "light.salon_ceiling": { on: false },
    });

    const saveBtn = [...portal.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Enregistrer",
    );
    expect(saveBtn).toBeDefined();
    await act(async () => {
      saveBtn!.click();
    });
    expect(api.saveScene).toHaveBeenCalledWith({
      scene_id: "sc1",
      name: "Ambiance",
      in_cycle: true,
      lights: { "light.salon_ceiling": { on: false } },
    });
  });

  it("restores preview snapshot when cancelling scene edits", async () => {
    const hass = makeHass(true);
    const api = makeScenesApi();
    await mount(
      <RoomScenesEditor
        areaId="living"
        roomName="Salon"
        hass={hass}
        language="fr"
        open={true}
        onOpenChange={() => undefined}
        scenesApi={api}
      />,
    );
    const editBtn = [...portal.querySelectorAll("button")].find((b) =>
      b.getAttribute("aria-label")?.includes("Modifier"),
    );
    await act(async () => {
      editBtn!.click();
    });
    const cancelBtn = [...portal.querySelectorAll("button")].find(
      (b) => b.textContent?.trim() === "Annuler",
    );
    await act(async () => {
      cancelBtn!.click();
    });
    expect(api.restorePreview).toHaveBeenCalled();
  });
});
