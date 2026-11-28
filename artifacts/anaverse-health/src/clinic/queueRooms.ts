import { useSyncExternalStore } from 'react';
import { makeKvStore } from '../lib/dbKv';

// Har bir shifokorning qavat + xona raqami — barcha qurilmalarda bitta DB kaliti ('queue-rooms').
// Navbat sahifasida sozlanadi, bemor kartasida va TV ekranida ko'rsatiladi.
export type RoomInfo = { floor: string; room: string };
export type RoomMap = Record<string, RoomInfo>;

const store = makeKvStore<RoomMap>('queue-rooms', {});

export function useQueueRooms(): RoomMap {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}

export function setQueueRoom(doctor: string, info: RoomInfo) {
  store.set((prev) => ({ ...prev, [doctor]: { floor: info.floor.trim(), room: info.room.trim() } }));
}

export function roomLabel(info?: RoomInfo): string {
  if (!info) return '';
  const parts: string[] = [];
  if (info.floor?.trim()) parts.push(`${info.floor.trim()}-qavat`);
  if (info.room?.trim()) parts.push(`${info.room.trim()}-xona`);
  return parts.join(' · ');
}
