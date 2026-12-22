export function runOncePerPage(flagKey: string, win: Window = window): boolean {
  const holder = win as unknown as Record<string, unknown>;
  if (holder[flagKey] === true) return false;
  holder[flagKey] = true;
  return true;
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function randomBetween(minMs: number, maxMs: number): number {
  return Math.floor(minMs + Math.random() * (maxMs - minMs + 1));
}

export function dispatchUserClick(target: HTMLElement): void {
  const view = target.ownerDocument.defaultView;
  const PointerCtor = (view as (Window & { PointerEvent?: typeof PointerEvent }) | null)?.PointerEvent;
  if (typeof PointerCtor === 'function') {
    target.dispatchEvent(
      new PointerCtor('pointerdown', {
        bubbles: true,
        cancelable: true,
        view,
        pointerType: 'mouse',
      }),
    );
  }
  target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view }));
  if (typeof PointerCtor === 'function') {
    target.dispatchEvent(
      new PointerCtor('pointerup', {
        bubbles: true,
        cancelable: true,
        view,
        pointerType: 'mouse',
      }),
    );
  }
  target.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view }));
  target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view }));
}

export function setNativeInputValue(input: HTMLInputElement, value: string): void {
  const proto = input.ownerDocument.defaultView?.HTMLInputElement.prototype ?? HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) {
    setter.call(input, value);
  } else {
    input.value = value;
  }
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

export function isElementVisible(el: Element | null): el is HTMLElement {
  if (!el || !(el instanceof HTMLElement)) return false;
  const view = el.ownerDocument.defaultView;
  if (view) {
    const style = view.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
  }
  return !el.hasAttribute('hidden');
}

export async function pollFor<T>(
  probe: () => T | null | undefined | false,
  timeoutMs: number,
  intervalMs: number = 250,
): Promise<T | null> {
  const initial = probe();
  if (initial) return initial;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await sleep(intervalMs);
    const value = probe();
    if (value) return value;
  }
  return null;
}

export function collectSameOriginFrames(topDoc: Document = document): Document[] {
  const docs: Document[] = [];
  const visitedRoots = new Set<Document | ShadowRoot>();
  const visitRoot = (root: Document | ShadowRoot) => {
    if (visitedRoots.has(root)) return;
    visitedRoots.add(root);
    for (const frame of root.querySelectorAll('iframe')) {
      try {
        const childDoc = frame.contentDocument;
        if (childDoc && !docs.includes(childDoc)) {
          docs.push(childDoc);
          visitRoot(childDoc);
        }
      } catch {
        // Cross-origin frame (e.g. hCaptcha or payment host) — inaccessible by design
      }
    }
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) {
        visitRoot(el.shadowRoot);
      }
    }
  };
  visitRoot(topDoc);
  return docs;
}
