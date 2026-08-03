export class Disposables {
  private items: { dispose(): unknown }[] = [];

  push(...items: { dispose(): unknown }[]): void {
    this.items.push(...items);
  }

  dispose(): void {
    for (const item of this.items) {
      try { item.dispose(); } catch {}
    }
    this.items = [];
  }
}
