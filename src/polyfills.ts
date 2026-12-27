/**
 * Lightweight ES5/ES6 compatibility shims for older Smart TV browsers
 * (Samsung Tizen, LG webOS, Android TV WebView Chrome 55-88, Opera TV, older Safari).
 * Imported BEFORE React or any app module in src/main.tsx.
 */

// 1. globalThis
if (typeof globalThis === 'undefined') {
  try {
    (function (root: Record<string, unknown>) {
      if (root) root.globalThis = root;
    })(
      (typeof window !== 'undefined'
        ? window
        : typeof self !== 'undefined'
          ? self
          : {}) as unknown as Record<string, unknown>
    );
  } catch {
    // ignore
  }
}

// 2. Object.hasOwn (Chrome 93+)
if (typeof (Object as unknown as { hasOwn?: unknown }).hasOwn !== 'function') {
  try {
    Object.defineProperty(Object, 'hasOwn', {
      value: function hasOwn(obj: object, prop: PropertyKey): boolean {
        return Object.prototype.hasOwnProperty.call(obj, prop);
      },
      configurable: true,
      writable: true,
    });
  } catch {
    // ignore
  }
}

// 3. Array.prototype.at (Chrome 92+)
if (typeof Array.prototype.at !== 'function') {
  try {
    Object.defineProperty(Array.prototype, 'at', {
      value: function at<T>(this: T[], index: number): T | undefined {
        const len = this.length;
        const rel = Math.trunc(Number(index) || 0);
        const k = rel >= 0 ? rel : len + rel;
        return k < 0 || k >= len ? undefined : this[k];
      },
      configurable: true,
      writable: true,
    });
  } catch {
    // ignore
  }
}

// 4. String.prototype.replaceAll (Chrome 85+)
if (typeof String.prototype.replaceAll !== 'function') {
  try {
    Object.defineProperty(String.prototype, 'replaceAll', {
      value: function replaceAll(
        this: string,
        search: string | RegExp,
        replacement: string | ((substring: string, ...args: unknown[]) => string)
      ): string {
        if (search instanceof RegExp) {
          return this.replace(search, replacement as string);
        }
        return this.split(String(search)).join(String(replacement));
      },
      configurable: true,
      writable: true,
    });
  } catch {
    // ignore
  }
}

// 5. Promise.allSettled (Chrome 76+)
if (typeof Promise !== 'undefined' && typeof Promise.allSettled !== 'function') {
  (Promise as unknown as {
    allSettled: <T>(promises: Iterable<Promise<T> | T>) => Promise<Array<{ status: 'fulfilled'; value: T } | { status: 'rejected'; reason: unknown }>>;
  }).allSettled = function allSettled(promises) {
    const arr = Array.from(promises);
    return Promise.all(
      arr.map((p) =>
        Promise.resolve(p).then(
          (value) => ({ status: 'fulfilled' as const, value }),
          (reason) => ({ status: 'rejected' as const, reason })
        )
      )
    );
  };
}

// 6. NodeList.prototype.forEach (old WebViews / Opera TV)
if (
  typeof NodeList !== 'undefined' &&
  NodeList.prototype &&
  typeof NodeList.prototype.forEach !== 'function'
) {
  NodeList.prototype.forEach = Array.prototype.forEach as unknown as typeof NodeList.prototype.forEach;
}

// 7. Element.prototype.closest (very old TV browsers)
if (
  typeof Element !== 'undefined' &&
  Element.prototype &&
  typeof Element.prototype.closest !== 'function'
) {
  Element.prototype.closest = function closest(this: Element, selector: string): Element | null {
    let el: Element | null = this;
    const matchesFn =
      el.matches ||
      (el as unknown as { webkitMatchesSelector?: (s: string) => boolean }).webkitMatchesSelector ||
      (el as unknown as { msMatchesSelector?: (s: string) => boolean }).msMatchesSelector;
    if (!matchesFn) return null;
    while (el && el.nodeType === 1) {
      if (matchesFn.call(el, selector)) return el;
      el = el.parentElement || (el.parentNode instanceof Element ? el.parentNode : null);
    }
    return null;
  };
}

// 8. Safe queueMicrotask (Chrome 71+)
if (typeof window !== 'undefined' && typeof window.queueMicrotask !== 'function') {
  window.queueMicrotask = (cb: VoidFunction) => {
    Promise.resolve()
      .then(cb)
      .catch((err) => {
        window.setTimeout(() => {
          throw err;
        }, 0);
      });
  };
}

export {};
