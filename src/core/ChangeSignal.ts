/** Tells listeners when a yes/no state changes; repeated equal values tell nobody. */
export class ChangeSignal {
  private last: boolean | null = null;
  private readonly listeners = new Set<() => void>();

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** The current value; listeners hear of it only when it differs from the last one. */
  update(value: boolean) {
    if (value === this.last) return;
    this.last = value;
    for (const listener of [...this.listeners]) listener();
  }
}
