/** One announcement sheet at a time; the next one takes over only after the
 * current sheet is dismissed. */
export type AnnouncementSlot = {
  current: string | null;
  pending: string[];
};

export function openAnnouncement(
  slot: AnnouncementSlot,
  id: string,
): AnnouncementSlot {
  if (slot.current === id || slot.pending.includes(id)) return slot;
  if (slot.current === null) return { current: id, pending: slot.pending };
  return { current: slot.current, pending: [...slot.pending, id] };
}

export function dismissAnnouncement(slot: AnnouncementSlot): AnnouncementSlot {
  const [next, ...pending] = slot.pending;
  return { current: next ?? null, pending };
}
