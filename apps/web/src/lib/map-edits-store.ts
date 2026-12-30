import { addPending, editLayerSchema, emptyEdits, parseEdits, parseShared, recordEdit, sharedLayer, type Edit, type EditLayer } from "@mossline/graph-core";
import type { SharedLink } from "./map-library";

/** Where a map's changes are kept in this browser. A shared map also keeps the ones still to be sent. */
export const EDITS_KEY = "mossline:edits:v1:";
export const SHARED_EDITS_KEY = "mossline:shared-edits:v1:";
export const EDITOR_KEY = "mossline:editor-name";
type EditStorage = Pick<Storage, "getItem" | "setItem">;

const stored = (storage: EditStorage, key: string): unknown => { try { return JSON.parse(storage.getItem(key) ?? "null"); } catch { return null; } };

/** A map's changes, read while the map itself is closed. */
export function readMapEdits(storage: EditStorage, mapId: string | null | undefined, shared?: SharedLink): EditLayer {
  if (!mapId) return emptyEdits();
  return shared ? sharedLayer(parseShared(stored(storage, SHARED_EDITS_KEY + shared.id))) : parseEdits(stored(storage, EDITS_KEY + mapId));
}

/**
 * Adds changes to a map that isn't open, such as records combined while adding
 * data. A shared map sends them when it next opens. False if they weren't kept.
 */
export function appendMapEdits(storage: EditStorage, mapId: string, edits: Edit[], shared?: SharedLink): boolean {
  if (!edits.length) return true;
  if (shared?.role === "viewer") return false;
  try {
    if (shared) {
      const key = SHARED_EDITS_KEY + shared.id;
      storage.setItem(key, JSON.stringify(addPending(parseShared(stored(storage, key)), edits)));
      return true;
    }
    const key = EDITS_KEY + mapId, raw = stored(storage, key);
    // Never write over a change list this version can't read.
    if (raw !== null && !editLayerSchema.safeParse(raw).success) return false;
    const next = edits.reduce(recordEdit, parseEdits(raw));
    if (!editLayerSchema.safeParse(next).success) return false;
    storage.setItem(key, JSON.stringify(next));
    return true;
  } catch { return false; }
}
