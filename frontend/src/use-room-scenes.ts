import { useCallback, useEffect, useRef, useState } from "react";
import {
  parseRoomScenesPayload,
  type LightSceneTarget,
  type RoomScenesPayload,
} from "./room-scenes";
import type { HassLike } from "./types";

export interface RoomScenesApi {
  data: RoomScenesPayload | null;
  loading: boolean;
  refresh: () => Promise<void>;
  seedDefaults: (language: string) => Promise<RoomScenesPayload>;
  saveScene: (params: {
    scene_id?: string | null;
    name: string;
    lights: Record<string, LightSceneTarget>;
    in_cycle: boolean;
  }) => Promise<RoomScenesPayload>;
  deleteScene: (sceneId: string) => Promise<RoomScenesPayload>;
  reorderScenes: (
    order: string[],
    cycle: string[],
  ) => Promise<RoomScenesPayload>;
  previewScene: (lights: Record<string, LightSceneTarget>) => Promise<void>;
  restorePreview: () => Promise<void>;
}

export function useRoomScenes(
  hass: HassLike | null,
  areaId: string | null,
): RoomScenesApi {
  const [data, setData] = useState<RoomScenesPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const callWS = hass?.callWS;
  const callWSRef = useRef(callWS);
  callWSRef.current = callWS;
  const seqRef = useRef(0);

  const refresh = useCallback(async () => {
    const send = callWSRef.current;
    if (!send || !areaId) return;
    const seq = ++seqRef.current;
    setLoading(true);
    try {
      const raw = await send<unknown>({
        type: "clacamieu/scenes/list",
        area_id: areaId,
      });
      if (seq === seqRef.current) {
        setData(parseRoomScenesPayload(raw, areaId));
      }
    } catch {
      // Backend without scene commands falls back cleanly to HA area scenes.
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }, [areaId]);

  useEffect(() => {
    setData(null);
    if (!callWS || !areaId) return;
    void refresh();
  }, [callWS, areaId, refresh]);

  const seedDefaults = useCallback(
    async (language: string) => {
      const send = callWSRef.current;
      if (!send || !areaId) throw new Error("No room selected");
      const raw = await send<unknown>({
        type: "clacamieu/scenes/seed_defaults",
        area_id: areaId,
        language,
      });
      const parsed = parseRoomScenesPayload(raw, areaId);
      setData(parsed);
      return parsed;
    },
    [areaId],
  );

  const saveScene = useCallback(
    async (params: {
      scene_id?: string | null;
      name: string;
      lights: Record<string, LightSceneTarget>;
      in_cycle: boolean;
    }) => {
      const send = callWSRef.current;
      if (!send || !areaId) throw new Error("No room selected");
      const raw = await send<unknown>({
        type: "clacamieu/scenes/save",
        area_id: areaId,
        name: params.name,
        lights: params.lights,
        in_cycle: params.in_cycle,
        ...(params.scene_id ? { scene_id: params.scene_id } : {}),
      });
      const parsed = parseRoomScenesPayload(raw, areaId);
      setData(parsed);
      return parsed;
    },
    [areaId],
  );

  const deleteScene = useCallback(
    async (sceneId: string) => {
      const send = callWSRef.current;
      if (!send || !areaId) throw new Error("No room selected");
      const raw = await send<unknown>({
        type: "clacamieu/scenes/delete",
        area_id: areaId,
        scene_id: sceneId,
      });
      const parsed = parseRoomScenesPayload(raw, areaId);
      setData(parsed);
      return parsed;
    },
    [areaId],
  );

  const reorderScenes = useCallback(
    async (order: string[], cycle: string[]) => {
      const send = callWSRef.current;
      if (!send || !areaId) throw new Error("No room selected");
      const raw = await send<unknown>({
        type: "clacamieu/scenes/reorder",
        area_id: areaId,
        order,
        cycle,
      });
      const parsed = parseRoomScenesPayload(raw, areaId);
      setData(parsed);
      return parsed;
    },
    [areaId],
  );

  const previewScene = useCallback(
    async (lights: Record<string, LightSceneTarget>) => {
      const send = callWSRef.current;
      if (!send || !areaId) return;
      await send<unknown>({
        type: "clacamieu/scenes/preview",
        area_id: areaId,
        lights,
      });
    },
    [areaId],
  );

  const restorePreview = useCallback(async () => {
    const send = callWSRef.current;
    if (!send || !areaId) return;
    await send<unknown>({
      type: "clacamieu/scenes/restore",
      area_id: areaId,
    });
  }, [areaId]);

  return {
    data,
    loading,
    refresh,
    seedDefaults,
    saveScene,
    deleteScene,
    reorderScenes,
    previewScene,
    restorePreview,
  };
}
