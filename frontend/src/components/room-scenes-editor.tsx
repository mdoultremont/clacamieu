import {
  Camera,
  ChevronLeft,
  Lightbulb,
  Plus,
  Sparkles,
  Sun,
  Trash2,
} from "lucide-react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "cn";
import { moveItem } from "../config-editor";
import { messages } from "../i18n";
import {
  areaLeafLights,
  buildPresetLights,
  captureCurrentLights,
  curatedSwatches,
  sceneDotColor,
  sceneQuickSummary,
  wsDeleteScene,
  wsPreviewScene,
  wsReorderScenes,
  wsRestorePreview,
  wsSaveScene,
  wsSeedDefaults,
  type LeafLightInfo,
  type LightSceneTarget,
  type RoomSceneItem,
} from "../room-scenes";
import type { RoomScenesState } from "../use-room-scenes";
import type { HassLike } from "../types";
import { ConfigSortableList } from "./config-sortable-list";
import { CustomizationDrawer } from "./customization-drawer";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./ui/alert-dialog";
import { Button } from "./ui/button";
import {
  DrawerBody,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from "./ui/drawer";
import { Input } from "./ui/input";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemSeparator,
  ItemTitle,
} from "./ui/item";
import { Segmented, SegmentedItem } from "./ui/segmented";
import { Slider } from "./ui/slider";
import { Switch } from "./ui/switch";

interface SceneDraft {
  scene_id: string | null;
  name: string;
  in_cycle: boolean;
  lights: Record<string, LightSceneTarget>;
}

/**
 * A two-level bottom sheet where an admin orders a room's native scenes,
 * seeds tasteful defaults, and edits per-light brightness, Kelvin, or color.
 */
export function RoomScenesEditor({
  areaId,
  roomName,
  hass,
  language,
  open,
  onOpenChange,
  scenesApi,
}: {
  areaId: string;
  roomName: string;
  hass: HassLike;
  language: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  scenesApi: RoomScenesState;
}) {
  const handleOpenChange = (next: boolean) => {
    if (!next) void wsRestorePreview(hass, areaId).catch(() => {});
    onOpenChange(next);
  };
  return (
    <CustomizationDrawer open={open} onOpenChange={handleOpenChange}>
      <Sheet
        areaId={areaId}
        roomName={roomName}
        hass={hass}
        language={language}
        scenesApi={scenesApi}
        onClose={() => handleOpenChange(false)}
      />
    </CustomizationDrawer>
  );
}

function Sheet({
  areaId,
  roomName,
  hass,
  language,
  scenesApi,
  onClose,
}: {
  areaId: string;
  roomName: string;
  hass: HassLike;
  language: string;
  scenesApi: RoomScenesState;
  onClose: () => void;
}) {
  const t = messages(language);
  const leafLights = useMemo(
    () => areaLeafLights(hass, areaId),
    [hass, areaId],
  );
  const allScenes = scenesApi.data?.scenes ?? [];
  const editableScenes = useMemo(
    () => allScenes.filter((s) => s.editable),
    [allScenes],
  );
  const externalScenes = useMemo(
    () => allScenes.filter((s) => !s.editable),
    [allScenes],
  );

  const [orderOverride, setOrderOverride] = useState<string[] | null>(null);
  const [editing, setEditing] = useState<SceneDraft | null>(null);
  const [livePreview, setLivePreview] = useState(true);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const previewActiveRef = useRef(false);
  const hassRef = useRef(hass);
  hassRef.current = hass;
  useEffect(() => {
    return () => {
      if (previewActiveRef.current) {
        previewActiveRef.current = false;
        void wsRestorePreview(hassRef.current, areaId).catch(() => {});
      }
    };
  }, [areaId]);

  const orderedEditable = useMemo(() => {
    if (!orderOverride) return editableScenes;
    const byId = new Map(editableScenes.map((s) => [s.entity_id, s]));
    const ordered = orderOverride
      .map((id) => byId.get(id))
      .filter((s): s is RoomSceneItem => s !== undefined);
    for (const s of editableScenes) {
      if (!orderOverride.includes(s.entity_id)) ordered.push(s);
    }
    return ordered;
  }, [editableScenes, orderOverride]);

  const sendPreview = (
    lights: Record<string, LightSceneTarget>,
    enabled = livePreview,
  ) => {
    if (!enabled) return;
    previewActiveRef.current = true;
    void wsPreviewScene(hass, areaId, lights).catch(() => {});
  };

  function openSceneForEdit(scene: RoomSceneItem) {
    const lights: Record<string, LightSceneTarget> = {};
    for (const light of leafLights) {
      lights[light.id] = scene.lights[light.id]
        ? { ...scene.lights[light.id] }
        : { on: false };
    }
    const draft: SceneDraft = {
      scene_id: scene.scene_id,
      name: scene.name,
      in_cycle: scene.in_cycle,
      lights,
    };
    setFailed(false);
    setEditing(draft);
    sendPreview(lights);
  }

  function startNewScene(
    name: string,
    lights: Record<string, LightSceneTarget>,
    inCycle: boolean,
  ) {
    setAddMenuOpen(false);
    setFailed(false);
    const draft: SceneDraft = {
      scene_id: null,
      name,
      in_cycle: inCycle,
      lights,
    };
    setEditing(draft);
    sendPreview(lights);
  }

  async function handleSeedDefaults() {
    setBusy(true);
    setFailed(false);
    try {
      const next = await wsSeedDefaults(hass, areaId, language);
      scenesApi.setData(next);
      setOrderOverride(null);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  async function handleReorder(from: number, to: number) {
    const ids = orderedEditable.map((s) => s.entity_id);
    const nextOrder = moveItem(ids, from, to);
    setOrderOverride(nextOrder);
    const byId = new Map(orderedEditable.map((s) => [s.entity_id, s]));
    const nextCycle = nextOrder.filter((id) => byId.get(id)?.in_cycle);
    setFailed(false);
    try {
      const next = await wsReorderScenes(hass, areaId, nextOrder, nextCycle);
      scenesApi.setData(next);
      setOrderOverride(null);
    } catch {
      setOrderOverride(null);
      setFailed(true);
    }
  }

  async function handleSaveDraft() {
    if (!editing || !editing.name.trim()) return;
    setBusy(true);
    setFailed(false);
    try {
      const next = await wsSaveScene(hass, areaId, {
        scene_id: editing.scene_id,
        name: editing.name.trim(),
        lights: editing.lights,
        in_cycle: editing.in_cycle,
      });
      scenesApi.setData(next);
      previewActiveRef.current = false;
      setEditing(null);
      setOrderOverride(null);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  async function handleCancelDraft() {
    previewActiveRef.current = false;
    setEditing(null);
    setFailed(false);
    void wsRestorePreview(hass, areaId).catch(() => {});
  }

  async function handleDeleteDraft() {
    if (!editing?.scene_id) return;
    setBusy(true);
    setFailed(false);
    try {
      const next = await wsDeleteScene(hass, areaId, editing.scene_id);
      scenesApi.setData(next);
      previewActiveRef.current = false;
      setConfirmDelete(false);
      setEditing(null);
      setOrderOverride(null);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  if (editing) {
    return (
      <SceneDraftView
        roomName={roomName}
        draft={editing}
        leafLights={leafLights}
        language={language}
        livePreview={livePreview}
        busy={busy}
        failed={failed}
        confirmDelete={confirmDelete}
        onConfirmDeleteChange={setConfirmDelete}
        onToggleLivePreview={(next) => {
          setLivePreview(next);
          if (next) sendPreview(editing.lights, true);
          else {
            previewActiveRef.current = false;
            void wsRestorePreview(hass, areaId).catch(() => {});
          }
        }}
        onChange={(next, shouldPreview) => {
          setEditing(next);
          if (shouldPreview) sendPreview(next.lights);
        }}
        onBack={() => void handleCancelDraft()}
        onSave={() => void handleSaveDraft()}
        onDelete={() => void handleDeleteDraft()}
      />
    );
  }

  return (
    <>
      <DrawerHeader>
        <DrawerTitle>{t.roomScenesTitle(roomName)}</DrawerTitle>
        <DrawerDescription>{t.roomScenesDescription}</DrawerDescription>
      </DrawerHeader>
      <DrawerBody className="space-y-4" data-base-ui-swipe-ignore>
        {orderedEditable.length === 0 ? (
          <div className="space-y-3 rounded-xl border p-4 text-center">
            <p className="text-sm text-muted-foreground">{t.roomScenesEmpty}</p>
            <Button
              className="w-full"
              disabled={busy}
              onClick={() => void handleSeedDefaults()}
            >
              <Sparkles className="size-4" />
              {t.createDefaultScenes}
            </Button>
            <p className="text-xs text-muted-foreground">
              {t.createDefaultScenesHint}
            </p>
            <Button
              variant="outline"
              className="w-full"
              disabled={busy}
              onClick={() =>
                startNewScene(
                  `${roomName} · ${t.newScene}`,
                  captureCurrentLights(leafLights),
                  true,
                )
              }
            >
              <Plus className="size-4" />
              {t.newScene}
            </Button>
          </div>
        ) : (
          <section className="space-y-2" aria-label={t.scenes}>
            <div role="list" className="overflow-hidden rounded-xl border">
              <ConfigSortableList
                language={language}
                onMove={(from, to) => void handleReorder(from, to)}
                onEdit={(entityId) => {
                  const found = orderedEditable.find(
                    (s) => s.entity_id === entityId,
                  );
                  if (found) openSceneForEdit(found);
                }}
                rows={orderedEditable.map((scene, index) => ({
                  id: scene.entity_id,
                  title: scene.name,
                  description: sceneQuickSummary(scene, {
                    onCount: t.sceneLightsOnCount,
                    offCount: t.sceneLightsOffCount,
                    cycle: t.sceneCycleLabel,
                  }),
                  trailing: (
                    <div className="ml-auto mr-1 flex items-center gap-2">
                      <span
                        aria-hidden
                        className="size-3 shrink-0 rounded-full border border-foreground/15"
                        style={{ backgroundColor: sceneDotColor(scene) }}
                      />
                      {index === 0 && (
                        <span className="rounded-full bg-glow px-2 py-0.5 text-xs font-medium text-glow-foreground">
                          {t.sceneDefaultBadge}
                        </span>
                      )}
                    </div>
                  ),
                }))}
              />
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <Button
                variant="outline"
                className="min-h-11 flex-1"
                aria-expanded={addMenuOpen}
                disabled={busy}
                onClick={() => setAddMenuOpen((v) => !v)}
              >
                <Plus className="size-4" />
                {t.addScene}
              </Button>
              <Button
                variant="outline"
                className="min-h-11"
                disabled={busy}
                onClick={() =>
                  startNewScene(
                    `${roomName} · ${t.newScene}`,
                    captureCurrentLights(leafLights),
                    false,
                  )
                }
              >
                <Camera className="size-4" />
                {t.sceneFromCurrent}
              </Button>
            </div>

            {addMenuOpen && (
              <div className="grid grid-cols-2 gap-2 rounded-xl border bg-muted/40 p-2">
                <Button
                  variant="secondary"
                  size="sm"
                  className="min-h-11"
                  onClick={() =>
                    startNewScene(
                      `${roomName} · ${t.scenePresetNames.bright}`,
                      buildPresetLights(leafLights, "bright"),
                      false,
                    )
                  }
                >
                  {t.sceneFromBright}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  className="min-h-11"
                  onClick={() =>
                    startNewScene(
                      `${roomName} · ${t.newScene}`,
                      Object.fromEntries(
                        leafLights.map((light) => [light.id, { on: false }]),
                      ),
                      false,
                    )
                  }
                >
                  {t.sceneBlank}
                </Button>
              </div>
            )}
          </section>
        )}

        {externalScenes.length > 0 && (
          <section className="space-y-2" aria-label={t.sceneOtherExternal}>
            <h3 className="px-1 text-xs font-medium text-muted-foreground">
              {t.sceneOtherExternal}
            </h3>
            <div className="overflow-hidden rounded-xl border">
              {externalScenes.map((scene, index) => (
                <Fragment key={scene.entity_id}>
                  {index > 0 && <ItemSeparator />}
                  <Item size="sm">
                    <ItemContent>
                      <ItemTitle className="text-muted-foreground">
                        {scene.name}
                      </ItemTitle>
                      <ItemDescription>
                        {t.sceneExternalReadOnly}
                      </ItemDescription>
                    </ItemContent>
                  </Item>
                </Fragment>
              ))}
            </div>
          </section>
        )}

        {failed && (
          <p className="text-sm text-destructive" role="alert">
            {t.saveError}
          </p>
        )}
      </DrawerBody>
      <DrawerFooter>
        <Button variant="outline" className="w-full" disabled={busy} onClick={onClose}>
          {t.close}
        </Button>
      </DrawerFooter>
    </>
  );
}

function SceneDraftView({
  roomName,
  draft,
  leafLights,
  language,
  livePreview,
  busy,
  failed,
  confirmDelete,
  onConfirmDeleteChange,
  onToggleLivePreview,
  onChange,
  onBack,
  onSave,
  onDelete,
}: {
  roomName: string;
  draft: SceneDraft;
  leafLights: readonly LeafLightInfo[];
  language: string;
  livePreview: boolean;
  busy: boolean;
  failed: boolean;
  confirmDelete: boolean;
  onConfirmDeleteChange: (open: boolean) => void;
  onToggleLivePreview: (enabled: boolean) => void;
  onChange: (next: SceneDraft, preview: boolean) => void;
  onBack: () => void;
  onSave: () => void;
  onDelete: () => void;
}) {
  const t = messages(language);

  const onLights = leafLights.filter((l) => draft.lights[l.id]?.on);
  const anyDimmableOn = onLights.some((l) => l.dimmable);
  const whiteColorTempLights = onLights.filter(
    (l) => l.colorTemp && !draft.lights[l.id]?.hs_color,
  );
  const anyColorTempOn = whiteColorTempLights.length > 0;
  const roomMinK = whiteColorTempLights.reduce(
    (acc, l) => Math.max(acc, l.minKelvin),
    -Infinity,
  );
  const roomMaxK = whiteColorTempLights.reduce(
    (acc, l) => Math.min(acc, l.maxKelvin),
    Infinity,
  );
  const safeMinK =
    Number.isFinite(roomMinK) && Number.isFinite(roomMaxK) && roomMinK < roomMaxK
      ? roomMinK
      : 2000;
  const safeMaxK =
    Number.isFinite(roomMinK) && Number.isFinite(roomMaxK) && roomMinK < roomMaxK
      ? roomMaxK
      : 6500;

  const avgBrightness = useMemo(() => {
    const vals = onLights
      .map((l) => draft.lights[l.id]?.brightness_pct)
      .filter((v): v is number => v != null);
    if (vals.length === 0) return 75;
    return Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
  }, [onLights, draft.lights]);

  const avgKelvin = useMemo(() => {
    const vals = onLights
      .map((l) => draft.lights[l.id]?.color_temp_kelvin)
      .filter((v): v is number => v != null);
    if (vals.length === 0) return Math.max(safeMinK, Math.min(safeMaxK, 2700));
    const avg = Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
    return Math.max(safeMinK, Math.min(safeMaxK, avg));
  }, [onLights, draft.lights, safeMinK, safeMaxK]);

  function applyToAllOn(
    updater: (light: LeafLightInfo, current: LightSceneTarget) => LightSceneTarget,
    preview: boolean,
  ) {
    const nextLights: Record<string, LightSceneTarget> = { ...draft.lights };
    for (const light of leafLights) {
      const cur = nextLights[light.id] ?? { on: false };
      if (!cur.on) continue;
      nextLights[light.id] = updater(light, cur);
    }
    onChange({ ...draft, lights: nextLights }, preview);
  }

  function updateOneLight(
    lightId: string,
    target: LightSceneTarget,
    preview: boolean,
  ) {
    onChange(
      { ...draft, lights: { ...draft.lights, [lightId]: target } },
      preview,
    );
  }

  return (
    <>
      <DrawerHeader className="space-y-3">
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="icon"
            className="size-11 shrink-0"
            aria-label={t.back}
            disabled={busy}
            onClick={onBack}
          >
            <ChevronLeft className="size-5" />
          </Button>
          <Input
            aria-label={t.sceneNamePlaceholder}
            placeholder={t.sceneNamePlaceholder}
            maxLength={100}
            className="min-h-11 flex-1 text-base font-medium"
            value={draft.name}
            onChange={(e) =>
              onChange({ ...draft, name: e.target.value }, false)
            }
          />
          <label className="flex shrink-0 cursor-pointer items-center gap-2 text-xs text-muted-foreground">
            <span>{t.sceneLivePreview}</span>
            <span className="switch-target flex items-center">
              <Switch
                aria-label={t.sceneLivePreview}
                checked={livePreview}
                onCheckedChange={onToggleLivePreview}
              />
            </span>
          </label>
        </div>
        <DrawerTitle className="sr-only">{draft.name || t.newScene}</DrawerTitle>
        <DrawerDescription className="sr-only">
          {t.roomScenesDescription}
        </DrawerDescription>
      </DrawerHeader>

      <DrawerBody className="space-y-4" data-base-ui-swipe-ignore>
        <div className="flex items-center justify-between gap-2">
          <Button
            variant="outline"
            size="sm"
            className="min-h-11"
            disabled={busy || livePreview || leafLights.length === 0}
            onClick={() =>
              onChange(
                { ...draft, lights: captureCurrentLights(leafLights) },
                false,
              )
            }
          >
            <Camera className="size-4" />
            {t.sceneCaptureCurrent}
          </Button>
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <span className="text-muted-foreground">{t.sceneInCycle}</span>
            <span className="switch-target flex items-center">
              <Switch
                aria-label={t.sceneInCycle}
                checked={draft.in_cycle}
                onCheckedChange={(checked) =>
                  onChange({ ...draft, in_cycle: checked }, false)
                }
              />
            </span>
          </label>
        </div>

        {(anyDimmableOn || anyColorTempOn) && (
          <section className="space-y-2" aria-label={t.sceneRoomBase}>
            <h3 className="px-1 text-xs font-medium text-muted-foreground">
              {t.sceneRoomBase}
            </h3>
            <div className="space-y-3 rounded-xl border p-3">
              {anyDimmableOn && (
                <div className="flex items-center gap-3">
                  <Sun className="size-4 shrink-0 text-muted-foreground" />
                  <Slider
                    aria-label={t.brightness(roomName)}
                    className="min-h-11 flex-1"
                    value={[avgBrightness]}
                    min={1}
                    max={100}
                    step={1}
                    onValueChange={([pct]) =>
                      applyToAllOn(
                        (l, cur) =>
                          l.dimmable ? { ...cur, brightness_pct: pct } : cur,
                        false,
                      )
                    }
                    onValueCommit={([pct]) =>
                      applyToAllOn(
                        (l, cur) =>
                          l.dimmable ? { ...cur, brightness_pct: pct } : cur,
                        true,
                      )
                    }
                  />
                  <span className="w-12 text-right text-sm tabular-nums">
                    {avgBrightness} %
                  </span>
                </div>
              )}
              {anyColorTempOn && (
                <div className="flex items-center gap-3">
                  <span className="size-4 shrink-0 text-center text-xs font-medium text-muted-foreground">
                    K
                  </span>
                  <Slider
                    aria-label={t.sceneWarmth}
                    className="kelvin-slider min-h-11 flex-1"
                    value={[avgKelvin]}
                    min={safeMinK}
                    max={safeMaxK}
                    step={50}
                    onValueChange={([k]) =>
                      applyToAllOn(
                        (l, cur) =>
                          l.colorTemp && !cur.hs_color
                            ? {
                                on: true,
                                brightness_pct: cur.brightness_pct,
                                color_temp_kelvin: Math.max(
                                  l.minKelvin,
                                  Math.min(l.maxKelvin, k),
                                ),
                              }
                            : cur,
                        false,
                      )
                    }
                    onValueCommit={([k]) =>
                      applyToAllOn(
                        (l, cur) =>
                          l.colorTemp && !cur.hs_color
                            ? {
                                on: true,
                                brightness_pct: cur.brightness_pct,
                                color_temp_kelvin: Math.max(
                                  l.minKelvin,
                                  Math.min(l.maxKelvin, k),
                                ),
                              }
                            : cur,
                        true,
                      )
                    }
                  />
                  <span className="w-14 text-right text-sm tabular-nums">
                    {avgKelvin} K
                  </span>
                </div>
              )}
            </div>
          </section>
        )}

        <section className="space-y-2" aria-label={t.sceneLightsList}>
          <h3 className="px-1 text-xs font-medium text-muted-foreground">
            {t.sceneLightsList}
          </h3>
          {leafLights.length === 0 ? (
            <p className="rounded-xl border p-4 text-sm text-muted-foreground">
              {t.sceneNoLights}
            </p>
          ) : (
            <div className="overflow-hidden rounded-xl border">
              {leafLights.map((light, index) => {
                const target = draft.lights[light.id] ?? { on: false };
                const mode = target.hs_color ? "color" : "white";
                return (
                  <Fragment key={light.id}>
                    {index > 0 && <ItemSeparator />}
                    <LightEditorRow
                      light={light}
                      target={target}
                      mode={mode}
                      language={language}
                      onUpdate={(next, preview) =>
                        updateOneLight(light.id, next, preview)
                      }
                    />
                  </Fragment>
                );
              })}
            </div>
          )}
        </section>

        {failed && (
          <p className="text-sm text-destructive" role="alert">
            {t.saveError}
          </p>
        )}
      </DrawerBody>

      <DrawerFooter className="flex items-center justify-between gap-2">
        {draft.scene_id ? (
          <Button
            variant="ghost"
            className="text-destructive hover:text-destructive"
            disabled={busy}
            onClick={() => onConfirmDeleteChange(true)}
          >
            <Trash2 className="size-4" />
            {t.sceneDelete}
          </Button>
        ) : (
          <span />
        )}
        <div className="flex gap-2">
          <Button variant="outline" disabled={busy} onClick={onBack}>
            {t.cancel}
          </Button>
          <Button
            disabled={busy || !draft.name.trim()}
            onClick={onSave}
          >
            {busy ? t.saving : t.sceneSave}
          </Button>
        </div>
      </DrawerFooter>

      <AlertDialog open={confirmDelete} onOpenChange={onConfirmDeleteChange}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t.sceneDeleteTitle}</AlertDialogTitle>
            <AlertDialogDescription>
              {t.sceneDeleteDescription}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t.cancel}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={onDelete}>
              {t.sceneDeleteConfirm}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function LightEditorRow({
  light,
  target,
  mode,
  language,
  onUpdate,
}: {
  light: LeafLightInfo;
  target: LightSceneTarget;
  mode: "white" | "color";
  language: string;
  onUpdate: (next: LightSceneTarget, preview: boolean) => void;
}) {
  const t = messages(language);
  const brightness = target.brightness_pct ?? 75;
  const kelvin =
    target.color_temp_kelvin ??
    Math.max(light.minKelvin, Math.min(light.maxKelvin, 2700));

  const detail = !target.on
    ? t.lightOff
    : [
        light.dimmable ? `${brightness} %` : t.deviceOn,
        mode === "color"
          ? t.sceneModeColor
          : light.colorTemp
            ? `${kelvin} K`
            : null,
      ]
        .filter(Boolean)
        .join(" · ");

  return (
    <div>
      <Item size="sm" asChild>
        <label className="cursor-pointer">
          <ItemMedia className="text-muted-foreground">
            <Lightbulb className="size-4" />
          </ItemMedia>
          <ItemContent>
            <ItemTitle>{light.name}</ItemTitle>
            <ItemDescription className="tabular-nums">{detail}</ItemDescription>
          </ItemContent>
          <ItemActions className="switch-target">
            <Switch
              aria-label={light.name}
              checked={target.on}
              onCheckedChange={(checked) => {
                if (!checked) {
                  onUpdate({ on: false }, true);
                  return;
                }
                const next: LightSceneTarget = { on: true };
                if (light.dimmable)
                  next.brightness_pct = target.brightness_pct ?? 75;
                if (light.colorTemp)
                  next.color_temp_kelvin =
                    target.color_temp_kelvin ??
                    Math.max(light.minKelvin, Math.min(light.maxKelvin, 2700));
                onUpdate(next, true);
              }}
            />
          </ItemActions>
        </label>
      </Item>

      {target.on && (light.dimmable || light.colorTemp || light.color) && (
        <div className="space-y-2 border-t bg-muted/20 px-4 py-3">
          {light.dimmable && (
            <div className="flex items-center gap-3">
              <Sun className="size-4 shrink-0 text-muted-foreground" />
              <Slider
                aria-label={t.brightness(light.name)}
                className="min-h-11 flex-1"
                value={[brightness]}
                min={1}
                max={100}
                step={1}
                onValueChange={([pct]) =>
                  onUpdate({ ...target, on: true, brightness_pct: pct }, false)
                }
                onValueCommit={([pct]) =>
                  onUpdate({ ...target, on: true, brightness_pct: pct }, true)
                }
              />
              <span className="w-12 text-right text-sm tabular-nums">
                {brightness} %
              </span>
            </div>
          )}

          {light.color && light.colorTemp && (
            <div className="flex justify-end">
              <Segmented
                value={mode}
                aria-label={light.name}
                onValueChange={(nextMode) => {
                  if (nextMode === "color") {
                    onUpdate(
                      {
                        on: true,
                        brightness_pct: brightness,
                        hs_color: target.hs_color ?? curatedSwatches[0].hs,
                      },
                      true,
                    );
                  } else {
                    onUpdate(
                      {
                        on: true,
                        brightness_pct: brightness,
                        color_temp_kelvin: kelvin,
                      },
                      true,
                    );
                  }
                }}
              >
                <SegmentedItem value="white" className="min-h-11 px-3 text-xs">
                  {t.sceneModeWhite}
                </SegmentedItem>
                <SegmentedItem value="color" className="min-h-11 px-3 text-xs">
                  {t.sceneModeColor}
                </SegmentedItem>
              </Segmented>
            </div>
          )}

          {light.colorTemp && mode === "white" && (
            <div className="flex items-center gap-3">
              <span className="size-4 shrink-0 text-center text-xs font-medium text-muted-foreground">
                K
              </span>
              <Slider
                aria-label={`${t.sceneWarmth} · ${light.name}`}
                className="kelvin-slider min-h-11 flex-1"
                value={[kelvin]}
                min={light.minKelvin}
                max={light.maxKelvin}
                step={50}
                onValueChange={([k]) =>
                  onUpdate(
                    {
                      on: true,
                      brightness_pct: brightness,
                      color_temp_kelvin: k,
                    },
                    false,
                  )
                }
                onValueCommit={([k]) =>
                  onUpdate(
                    {
                      on: true,
                      brightness_pct: brightness,
                      color_temp_kelvin: k,
                    },
                    true,
                  )
                }
              />
              <span className="w-14 text-right text-sm tabular-nums">
                {kelvin} K
              </span>
            </div>
          )}

          {light.color && (mode === "color" || !light.colorTemp) && (
            <div className="flex flex-wrap gap-2 pt-1">
              {curatedSwatches.map((swatch) => {
                const selected =
                  target.hs_color &&
                  Math.abs(target.hs_color[0] - swatch.hs[0]) < 8 &&
                  Math.abs(target.hs_color[1] - swatch.hs[1]) < 15;
                return (
                  <button
                    key={swatch.id}
                    type="button"
                    aria-label={
                      t.sceneSwatchNames[
                        swatch.id as keyof typeof t.sceneSwatchNames
                      ] ?? swatch.id
                    }
                    aria-pressed={Boolean(selected)}
                    onClick={() =>
                      onUpdate(
                        {
                          on: true,
                          brightness_pct: brightness,
                          hs_color: swatch.hs,
                        },
                        true,
                      )
                    }
                    className={cn(
                      "grid size-11 place-items-center rounded-full transition-transform active:scale-95",
                      selected && "ring-2 ring-foreground ring-offset-2 ring-offset-card",
                    )}
                  >
                    <span
                      className="size-7 rounded-full border border-foreground/15"
                      style={{ backgroundColor: swatch.preview }}
                    />
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
