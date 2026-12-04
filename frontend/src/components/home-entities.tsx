import { Fragment, useId } from "react";
import type { HomeCardView, ServiceAction } from "../types";
import { ItemSection } from "./item-section";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemSeparator,
  ItemTitle,
} from "./ui/item";
import { Switch } from "./ui/switch";

export default function EntitiesCard({
  view,
  isBusy,
  onAction,
}: {
  view: Extract<HomeCardView, { type: "entities" }>;
  isBusy: (entityId: string) => boolean;
  onAction: (action: ServiceAction) => void;
}) {
  const id = useId();
  return (
    <ItemSection title={view.title}>
      {view.entities.map((entity, index) => (
        <Fragment key={`${entity.id}-${index}`}>
          {index > 0 && <ItemSeparator />}
          <Item role="listitem" size="sm" asChild={!!entity.action}>
            {entity.action ? (
              <label htmlFor={`${id}-${index}`} className="cursor-pointer">
                <ItemContent>
                  <ItemTitle>{entity.name}</ItemTitle>
                  <ItemDescription className="tabular-nums">
                    {entity.state}
                  </ItemDescription>
                </ItemContent>
                <ItemActions className="switch-target">
                  <Switch
                    id={`${id}-${index}`}
                    aria-label={entity.name}
                    checked={entity.on}
                    disabled={
                      isBusy(entity.action.entityId) || !entity.available
                    }
                    onCheckedChange={() =>
                      entity.action && onAction(entity.action)
                    }
                  />
                </ItemActions>
              </label>
            ) : (
              <>
                <ItemContent>
                  <ItemTitle>{entity.name}</ItemTitle>
                  <ItemDescription className="tabular-nums">
                    {entity.state}
                  </ItemDescription>
                </ItemContent>
              </>
            )}
          </Item>
        </Fragment>
      ))}
    </ItemSection>
  );
}
