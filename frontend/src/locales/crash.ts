/**
 * What the error screen says. It ships with the panel, as it must render when
 * a language file fails to download.
 */
export const crashEn = {
  retry: "Try again",
  crashTitle: "Maison ran into a problem",
  crashDescription:
    "This screen could not be displayed. Try again, or reload the page if it keeps happening.",
  crashOutdated:
    "This screen could not be loaded. Maison may have been updated. Reload the page to continue.",
  crashReload: "Reload the page",
};

export const crashFr: typeof crashEn = {
  retry: "Réessayer",
  crashTitle: "Maison a rencontré un problème",
  crashDescription:
    "Cet écran n'a pas pu s'afficher. Réessayez, ou rechargez la page si le problème persiste.",
  crashOutdated:
    "Cet écran n’a pas pu être chargé. Maison a peut-être été mis à jour. Rechargez la page pour continuer.",
  crashReload: "Recharger la page",
};
