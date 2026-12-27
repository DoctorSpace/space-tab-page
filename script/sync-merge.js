const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const keyOf = (item) => (isObject(item) ? item.id ?? item.date : item);

function canonical(value) {
  return JSON.stringify(value, (_, item) =>
    isObject(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1))) : item
  );
}

export function isSame(a, b) {
  return canonical(a) === canonical(b);
}

function mergeOrder(primary, secondary, kept) {
  const order = primary.filter((key) => kept.has(key));
  const placed = new Set(order);
  let previous;
  secondary.forEach((key) => {
    if (!kept.has(key)) return;
    if (!placed.has(key)) {
      order.splice(previous === undefined ? 0 : order.indexOf(previous) + 1, 0, key);
      placed.add(key);
    }
    previous = key;
  });
  return order;
}

function mergeList(base, local, remote, options) {
  const maps = [base, local, remote].map((list) => new Map((list || []).map((item) => [keyOf(item), item])));
  const [baseMap, localMap, remoteMap] = maps;
  const merged = new Map();
  new Set([...localMap.keys(), ...remoteMap.keys()]).forEach((key) => {
    const item = merge3(baseMap.get(key), localMap.get(key), remoteMap.get(key), options);
    if (item !== undefined) merged.set(key, item);
  });

  const common = (map, other) => [...map.keys()].filter((key) => other.has(key));
  const localMoved = !isSame(common(localMap, baseMap), common(baseMap, localMap));
  const localFirst = base ? localMoved : options.prefer === "local";
  const keys = [[...localMap.keys()], [...remoteMap.keys()]];
  const [primary, secondary] = localFirst ? keys : keys.reverse();
  return mergeOrder(primary, secondary, merged).map((key) => merged.get(key));
}

const changedAt = (item) => Number(item.updatedAt || item.createdAt) || 0;

function preferNewer(local, remote, options) {
  if (!local.updatedAt && !remote.updatedAt) return options;
  const difference = changedAt(local) - changedAt(remote);
  return difference ? { ...options, prefer: difference > 0 ? "local" : "remote" } : options;
}

/**
 * base — общее состояние, от которого разошлись local и remote; undefined означает, что записи нет.
 * keep: base не предок remote, поэтому пропажа записи в remote не считается удалением.
 */
export function merge3(base, local, remote, options) {
  if (isSame(local, remote)) return local;
  if (base !== undefined) {
    if (isSame(local, base)) {
      if (!options.keep) return remote;
      if (remote === undefined) return local;
      // Внутри списка или объекта тоже могли пропасть записи: сравниваем их по одной
      if (!isObject(remote) && !Array.isArray(remote)) return remote;
    }
    if (isSame(remote, base)) return local;
  }
  // Правка важнее удаления, значение важнее пустоты
  if (local == null) return remote;
  if (remote == null) return local;

  if (isObject(local) && isObject(remote)) {
    const baseObject = isObject(base) ? base : {};
    const inner = preferNewer(local, remote, options);
    const merged = {};
    new Set([...Object.keys(remote), ...Object.keys(local)]).forEach((key) => {
      const value = merge3(baseObject[key], local[key], remote[key], inner);
      if (value !== undefined) merged[key] = value;
    });
    return merged;
  }

  if (Array.isArray(local) && Array.isArray(remote) && [...local, ...remote].every((item) => keyOf(item) != null)) {
    return mergeList(Array.isArray(base) ? base : undefined, local, remote, options);
  }

  return options.prefer === "local" ? local : remote;
}

/** Заметку, которую изменили в двух местах, сохраняем в обоих вариантах */
function addNoteCopies(base, local, remote, merged, options) {
  const byId = (notes) => new Map((notes || []).map((note) => [note.id, note]));
  const [baseNotes, localNotes, remoteNotes, mergedNotes] = [base, local, remote, merged].map(byId);

  return merged.flatMap((note) => {
    const [before, own, other] = [baseNotes, localNotes, remoteNotes].map((notes) => notes.get(note.id));
    if (!own || !other) return [note];
    const conflict = ["title", "text"].some((field) =>
      !isSame(own[field], other[field])
      && !isSame(own[field], before?.[field])
      && !isSame(other[field], before?.[field])
    );
    if (!conflict) return [note];

    const lost = preferNewer(own, other, options).prefer === "local" ? other : own;
    const id = `${note.id}-${changedAt(lost)}`;
    if (mergedNotes.has(id) || !`${lost.title || ""}${lost.text || ""}`.trim()) return [note];
    return [note, { ...lost, id, title: `${lost.title || ""} (копия)`.trim() }];
  });
}

export function mergeState(base, local, remote, options) {
  const merged = {};
  new Set([...Object.keys(remote), ...Object.keys(local)]).forEach((section) => {
    const [before, own, other] = [base?.[section] ?? undefined, local[section], remote[section]];
    // Раздел, которого нет целиком, ещё не заведён, а не удалён
    if (own == null || other == null) {
      const value = own ?? other;
      if (value != null) merged[section] = value;
      return;
    }
    const value = merge3(before, own, other, options);
    merged[section] = section === "notes" ? addNoteCopies(before, own, other, value, options) : value;
  });
  return merged;
}

/**
 * Drive не умеет «записать, только если файл не менялся», поэтому запись могла затереть чужую.
 * По истории версий видно, от какого состояния на самом деле разошлись данные.
 */
export function findBase(meta, remote) {
  if (!meta?.rev) return {};
  const isAncestor = (rev) => Boolean(rev) && (remote.rev === rev || remote.history.includes(rev));
  if (isAncestor(meta.rev)) return { base: meta.data };
  if (isAncestor(meta.parent?.rev)) return { base: meta.parent.data };
  return { base: meta.data, keep: true };
}
