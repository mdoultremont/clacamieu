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
