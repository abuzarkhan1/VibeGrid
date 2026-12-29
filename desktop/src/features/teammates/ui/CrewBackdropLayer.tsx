import { isSafeBackdropImageUrl, type CrewBackdropKind } from "../model/crewAppearance";

export function CrewBackdropLayer({
  backdrop,
  backdropImageUrl,
}: {
  readonly backdrop: CrewBackdropKind;
  readonly backdropImageUrl?: string | null | undefined;
}) {
  const safeImageUrl = isSafeBackdropImageUrl(backdropImageUrl) ? backdropImageUrl!.trim() : null;
  if (!safeImageUrl && backdrop === "none") {
    return null;
  }

  return (
    <>
      {backdrop !== "none" ? (
        <div
          aria-hidden="true"
          data-crew-backdrop-texture={backdrop}
          className="tm-backdrop-texture pointer-events-none absolute inset-0"
        />
      ) : null}
      {safeImageUrl ? (
        <div
          aria-hidden="true"
          data-crew-custom-backdrop="true"
          className="tm-backdrop-image pointer-events-none absolute inset-0 bg-cover bg-center opacity-15"
          style={{
            backgroundImage: `url("${safeImageUrl.replace(/"/g, "%22")}")`,
          }}
        />
      ) : null}
    </>
  );
}
