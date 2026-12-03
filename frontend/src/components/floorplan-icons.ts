import {
  Blinds,
  DoorClosed,
  Lightbulb,
  MapPin,
  PersonStanding,
  Power,
  Thermometer,
  type LucideIcon,
} from "lucide-react";
import type { MarkerKind } from "../floorplan-view";

export const markerIcons: Record<MarkerKind, LucideIcon> = {
  light: Lightbulb,
  switch: Power,
  cover: Blinds,
  opening: DoorClosed,
  motion: PersonStanding,
  climate: Thermometer,
  sensor: Thermometer,
  other: MapPin,
};
