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
  for (const type of ['mousedown', 'mouseup', 'click'] as const) {
    target.dispatchEvent(
      new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        view: target.ownerDocument.defaultView,
      }),
    );
  }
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
  const visit = (root: Document) => {
    for (const frame of root.querySelectorAll('iframe')) {
      try {
        const childDoc = frame.contentDocument;
        if (childDoc && !docs.includes(childDoc)) {
          docs.push(childDoc);
          visit(childDoc);
        }
      } catch {
        // Cross-origin frame (e.g. hCaptcha) — inaccessible by design
      }
    }
  };
  visit(topDoc);
  return docs;
}
