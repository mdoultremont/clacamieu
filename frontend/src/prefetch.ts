/** The room page's code, shared by the route and its early download. */
export const loadRoom = () =>
  import("./components/room").then((module) => ({
    default: module.RoomScreen,
  }));

/** Starts the room page's download when a room card is first touched. */
export const prefetchRoom = () => void loadRoom().catch(() => {});
