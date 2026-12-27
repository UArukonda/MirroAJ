import * as Y from "yjs";

// A draft keeps the IDs of characters that existed when editing started.
// Applying its delta on blur preserves insertions made by peers meanwhile.
export function draft(doc: Y.Doc, id: string) {
  const fork = new Y.Doc();
  Y.applyUpdate(fork, Y.encodeStateAsUpdate(doc));
  const vector = Y.encodeStateVector(fork);
  const map = fork.getMap<Y.Map<unknown>>("objects").get(id);
  const current = map?.get("text");
  return (value: string) => {
    if (!map) return;
    if (current instanceof Y.Text) {
      const before = Array.from(current.toString()),
        after = Array.from(value);
      let left = 0,
        right = 0;
      while (
        left < Math.min(before.length, after.length) &&
        before[left] === after[left]
      )
        left++;
      while (
        right < Math.min(before.length, after.length) - left &&
        before[before.length - right - 1] === after[after.length - right - 1]
      )
        right++;
      const offset = before.slice(0, left).join("").length;
      current.delete(
        offset,
        before.slice(left, before.length - right).join("").length,
      );
      current.insert(offset, after.slice(left, after.length - right).join(""));
    } else map.set("text", new Y.Text(value));
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(fork, vector), null);
    fork.destroy();
  };
}
