import { useCallback, useEffect, useRef, useState } from "react";
import {
  parseRoomScenesPayload,
  type RoomScenesPayload,
} from "./room-scenes-core";
import type { HassLike } from "./types";

export interface RoomScenesState {
  data: RoomScenesPayload | null;
  loading: boolean;
  refresh: () => Promise<void>;
  setData: (next: RoomScenesPayload) => void;
}

export function useRoomScenes(
  hass: HassLike | null,
  areaId: string | null,
): RoomScenesState {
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

  return { data, loading, refresh, setData };
}
