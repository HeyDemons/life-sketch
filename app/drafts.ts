import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type SetStateAction,
} from "react";

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export type DraftRecord<T> = {
  format: 1;
  projectId: string;
  stage: string;
  baseVersion: string;
  baseValue: T;
  value: T;
  savedAt: string;
  writeId?: string;
};
export const draftKey = (projectId: string, stage: string) =>
  `life-sketch:draft:v1:${projectId}:${stage}`;
const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);
const local = (): StorageLike => window.localStorage;
const object = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === "object" && !Array.isArray(value));
const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");
const finite = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value);
const assetShape = (value: unknown) =>
  object(value) &&
  typeof value.path === "string" &&
  typeof value.hash === "string" &&
  finite(value.version) &&
  typeof value.createdAt === "string";
const safeShape = (sample: unknown, value: unknown, depth = 0): boolean => {
  if (sample === null || sample === undefined || depth > 6) return true;
  if (Array.isArray(sample))
    return (
      Array.isArray(value) &&
      (!sample.length ||
        value.every((item) => safeShape(sample[0], item, depth + 1)))
    );
  if (typeof sample !== "object") return typeof value === typeof sample;
  return (
    object(value) &&
    Object.keys(sample).every((key) =>
      safeShape(
        (sample as Record<string, unknown>)[key],
        value[key],
        depth + 1,
      ),
    )
  );
};
// Empty arrays provide no sample shape. Validate rows that the production
// editors access directly, while retaining incomplete text/numbers for repair.
const stageShape = (stage: string, value: unknown): boolean => {
  if (stage !== "visual" && stage !== "board") return true;
  if (!object(value)) return false;
  if (stage === "visual")
    return (
      finite(value.version) &&
      Array.isArray(value.characters) &&
      value.characters.every(
        (character) =>
          object(character) &&
          ["id", "name", "appearance", "clothing", "uncertain"].every(
            (key) => typeof character[key] === "string",
          ) &&
          strings(character.photoIds) &&
          (character.reference === undefined ||
            assetShape(character.reference)),
      ) &&
      strings(value.locations) &&
      strings(value.objects) &&
      typeof value.notes === "string"
    );
  if (stage === "board")
    return (
      Array.isArray(value.scenes) &&
      value.scenes.every(
        (scene) =>
          object(scene) &&
          ["id", "text", "visual", "correction"].every(
            (key) => typeof scene[key] === "string",
          ) &&
          strings(scene.photoIds) &&
          strings(scene.characterIds) &&
          strings(scene.dependsOn) &&
          finite(scene.duration) &&
          finite(scene.contentVersion) &&
          ["pending", "generating", "ready", "failed", "uncertain"].includes(
            String(scene.status),
          ),
      ) &&
      Array.isArray(value.unusedPhotos) &&
      value.unusedPhotos.every(
        (photo) =>
          object(photo) &&
          typeof photo.photoId === "string" &&
          typeof photo.reason === "string",
      )
    );
  return true;
};
const parseDraft = <T>(
  raw: string | null,
  projectId: string,
  stage: string,
  initial: T,
): DraftRecord<T> | undefined => {
  if (!raw) return;
  const record: unknown = JSON.parse(raw);
  if (
    !object(record) ||
    record.format !== 1 ||
    record.projectId !== projectId ||
    record.stage !== stage ||
    typeof record.baseVersion !== "string" ||
    typeof record.savedAt !== "string" ||
    (record.writeId !== undefined && typeof record.writeId !== "string") ||
    !safeShape(initial, record.value) ||
    !safeShape(initial, record.baseValue) ||
    !stageShape(stage, record.value) ||
    !stageShape(stage, record.baseValue)
  )
    throw new Error("草稿格式无法读取");
  return record as DraftRecord<T>;
};
export function readDraft<T>(
  storage: StorageLike,
  projectId: string,
  stage: string,
  initial: T,
): DraftRecord<T> | undefined {
  return parseDraft(
    storage.getItem(draftKey(projectId, stage)),
    projectId,
    stage,
    initial,
  );
}
export const writeDraft = <T>(storage: StorageLike, record: DraftRecord<T>) => {
  const raw = JSON.stringify(record);
  storage.setItem(draftKey(record.projectId, record.stage), raw);
  return raw;
};
const removeOwnedDraft = (
  storage: StorageLike,
  key: string,
  ownedRaw: string | undefined,
) => {
  // An async save may finish after a second tab has written this project key.
  // It can retire its own snapshot, never another tab's newer editing record.
  if (ownedRaw !== undefined && storage.getItem(key) === ownedRaw)
    storage.removeItem(key);
};
const unsafeDrafts = new Set<string>();
export function confirmDraftNavigation() {
  return (
    !unsafeDrafts.size ||
    window.confirm("编辑草稿未能保存。离开会丢失未保存的编辑，仍要离开吗？")
  );
}

type DraftState<T> = {
  key: string;
  value: T;
  baseValue: T;
  baseVersion: string;
  savedAt?: string;
  restored: boolean;
  storageError?: string;
  persistedRaw?: string;
};
export function usePersistentDraft<T>({
  projectId,
  stage,
  version,
  initial,
}: {
  projectId: string;
  stage: string;
  version: string | number;
  initial: T;
}) {
  const key = draftKey(projectId, stage);
  const latest = useRef({
    initial,
    version: String(version),
    projectId,
    stage,
  });
  latest.current = { initial, version: String(version), projectId, stage };
  const load = (): DraftState<T> => {
    let raw: string | null = null;
    try {
      raw = local().getItem(key);
      const record = parseDraft(raw, projectId, stage, initial);
      if (record && !same(record.value, initial))
        return {
          key,
          ...record,
          restored: true,
          persistedRaw: raw ?? undefined,
        };
      if (record) removeOwnedDraft(local(), key, raw ?? undefined);
      return {
        key,
        value: initial,
        baseValue: initial,
        baseVersion: String(version),
        restored: false,
      };
    } catch {
      return {
        key,
        value: initial,
        baseValue: initial,
        baseVersion: String(version),
        restored: false,
        persistedRaw: raw ?? undefined,
        storageError: "无法读取编辑草稿，请保存到项目后再离开。",
      };
    }
  };
  const [state, updateState] = useState<DraftState<T>>(load);
  const current = useRef(state);
  current.current = state;
  const apply = useCallback((next: DraftState<T>) => {
    current.current = next;
    updateState(next);
  }, []);
  const initialJSON = JSON.stringify(initial);
  useEffect(() => {
    const previous = current.current;
    if (previous.key !== key) {
      apply(load());
      return;
    }
    if (
      same(previous.value, previous.baseValue) ||
      same(previous.value, initial)
    ) {
      if (same(previous.value, initial) && previous.savedAt) {
        try {
          removeOwnedDraft(local(), key, previous.persistedRaw);
        } catch {
          /* The project already contains this draft. */
        }
      }
      if (
        !same(previous.baseValue, initial) ||
        previous.baseVersion !== String(version) ||
        previous.savedAt ||
        previous.restored
      )
        apply({
          ...previous,
          value: initial,
          baseValue: initial,
          baseVersion: String(version),
          restored: false,
          savedAt: undefined,
          persistedRaw: undefined,
        });
    }
  }, [key, String(version), initialJSON, apply]);
  const dirty = !same(state.value, initial);
  const conflict =
    dirty &&
    (state.baseVersion !== String(version) || !same(state.baseValue, initial));
  useEffect(() => {
    if (dirty && state.storageError) unsafeDrafts.add(key);
    else unsafeDrafts.delete(key);
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (dirty && state.storageError) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      unsafeDrafts.delete(key);
      window.removeEventListener("beforeunload", beforeUnload);
    };
  }, [key, dirty, state.storageError]);
  const setValue = useCallback(
    (action: SetStateAction<T>) => {
      const previous = current.current;
      const value =
        typeof action === "function"
          ? (action as (value: T) => T)(previous.value)
          : action;
      const savedAt = new Date().toISOString();
      const next: DraftState<T> = {
        ...previous,
        value,
        savedAt,
        storageError: undefined,
      };
      try {
        if (same(value, latest.current.initial)) {
          removeOwnedDraft(local(), key, previous.persistedRaw);
          next.persistedRaw = undefined;
        } else
          next.persistedRaw = writeDraft(local(), {
            format: 1,
            projectId: latest.current.projectId,
            stage: latest.current.stage,
            baseVersion: previous.baseVersion,
            baseValue: previous.baseValue,
            value,
            savedAt,
            writeId:
              globalThis.crypto?.randomUUID?.() ||
              `${Date.now()}-${Math.random()}`,
          });
      } catch {
        next.storageError =
          "编辑草稿保存失败，请先保存到项目。离开前会再次提醒。";
      }
      if (next.storageError && !same(value, latest.current.initial))
        unsafeDrafts.add(key);
      else unsafeDrafts.delete(key);
      apply(next);
    },
    [key, apply],
  );
  const commit = useCallback(
    (value: T, nextVersion: string | number) => {
      let storageError: string | undefined;
      try {
        removeOwnedDraft(local(), key, current.current.persistedRaw);
      } catch {
        storageError = "项目已保存，但编辑草稿未能清理。";
      }
      unsafeDrafts.delete(key);
      apply({
        key,
        value,
        baseValue: value,
        baseVersion: String(nextVersion),
        restored: false,
        storageError,
      });
    },
    [key, apply],
  );
  const clear = useCallback(
    () => commit(latest.current.initial, latest.current.version),
    [commit],
  );
  return {
    value: state.value,
    setValue,
    dirty,
    savedAt: state.savedAt,
    restored: state.restored,
    conflict,
    storageError: state.storageError,
    commit,
    clear,
  };
}

export type WorkspaceSession = {
  projectId?: string;
  phase: "photos" | "story" | "board" | "images" | "screen";
  view?: "home" | "showcase";
};
export function readWorkspaceSession(
  storage: StorageLike,
): WorkspaceSession | undefined {
  try {
    const session = JSON.parse(
      storage.getItem("life-sketch:workspace:v1") || "null",
    );
    if (
      !session ||
      !["photos", "story", "board", "images", "screen"].includes(
        session.phase,
      ) ||
      (session.projectId !== undefined &&
        typeof session.projectId !== "string") ||
      (session.view !== undefined &&
        !["home", "showcase"].includes(session.view))
    )
      return;
    return session;
  } catch {
    return;
  }
}
export const saveWorkspaceSession = (
  storage: StorageLike,
  session: WorkspaceSession,
) => storage.setItem("life-sketch:workspace:v1", JSON.stringify(session));
