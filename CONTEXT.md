# Clacamieu

Clacamieu collects optional improvements to existing Home Assistant features in one custom integration.

## Product language

**Clacamieu**
The umbrella integration installed by the user.
Avoid: HA Toolkit, MattsAssistant, assistant

**Energy**
Features that calculate civil, rolling, and lifetime consumption or cost from Home Assistant history.
Avoid: Energy Enhancer

**Lights**
Features that extend native Home Assistant lights, groups, and scenes.
Avoid: Lights Enhancer

**Device Management**
User-maintained metadata for physical devices, including inventory codes and notes.
Avoid: Device Enhancer

**Maison**
The household dashboard that Clacamieu adds to the Home Assistant sidebar as a custom panel. Its name stays Maison in every language.
Its Home screen, named Home in every language, contains ordered cards and room cards. A room card turns the room's lights on or off from its icon and opens the room page from the rest of the card. Home favorites are the rooms an admin picks and orders for Home in Configure Maison; the Pièces tab still shows every room. Each room represents a Home Assistant area and can override its climate sensors.
Avoid: Home (for Maison itself), Lovelace dashboard

**Room customization**
An admin's choice, per room, of the order of the room page's lights, devices, and openings and sensors, and of each element's display. An element shows as a Control (Commande), a Power reading (Conso) or a Cycle (Cycle) for smart plugs that measure power, or Hidden (Masqué). Hidden elements fold into one collapsed line at the bottom of the room page. Admins open it with Customize room (Personnaliser la pièce) from the room page header.
Avoid: room layout, room edit mode

**Room scenes**
Native Home Assistant scenes (`scenes.yaml`) created, ordered, and edited per room from Maison's lighting section by an admin, with live preview on the room's lights and room-level toggle and cycle services (`clacamieu.room_toggle`, `clacamieu.room_cycle`, `clacamieu.room_set_scene`). The first scene in a room's order is its default scene.
Its French name is Scènes de la pièce.

**Room card size**
An admin's choice, per room in Configure Maison, of Large (Grande) or Small (Petite). On Pièces, without a choice, an indoor room with a temperature reading is Large and any other room is Small. On Pièces, a Large room shows as a full-width card with its temperature beside its name and, when the room measures CO₂, a CO₂ line with a meter, and a Small room as a tile under Other rooms (Autres pièces). Humidity and the other readings sit in the tray line of both. Home uses small tiles unless the admin explicitly chose Large. It preserves the order of favorites. Room cards of both sizes mark offline devices and a battery below 20 % at the end of their tray line.
Avoid: main room, featured room

**Cycle appliance**
A smart-plugged appliance that runs in cycles, such as a washing machine, dryer, or dishwasher, which an admin set to the Cycle display in its room. Maison shows whether it is running (En marche) or finished (Terminé) on its room page and as a chip under Home's date. Dismissing a finished cycle (Masquer) hides it on every device until the next cycle.
Avoid: program, wash, job

**Comfort**
The Maison page that compares climate and air quality across its visible rooms.
Its French name is Confort.

**Garden**
The Maison page for weather forecasts, outdoor climate sensors, and watering valves.
Its French name is Jardin.

**Floor plan**
The Maison page that shows an interactive multi-layer plan of the home's floors, rooms, lights, climate readings, and security openings. Admins draw and edit floors, room dimensions in meters, and entity markers directly inside Maison. An opening on the plan is a door or a window an admin places on a wall, apart from the security sensors that report one as open.
Its French name is Plan.
