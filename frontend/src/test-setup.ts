import { loadLocale } from "./i18n";

// jsdom has no layout, so observers never fire.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

// Rendered elements are visible unless a test supplies its own observer.
globalThis.IntersectionObserver ??= class {
  constructor(private callback: IntersectionObserverCallback) {}
  observe(target: Element) {
    this.callback(
      [{ target, isIntersecting: true } as IntersectionObserverEntry],
      this as unknown as IntersectionObserver,
    );
  }
  disconnect() {}
} as unknown as typeof IntersectionObserver;

// The panel downloads its language before it renders; tests have both.
await Promise.all([loadLocale("en"), loadLocale("fr")]);
