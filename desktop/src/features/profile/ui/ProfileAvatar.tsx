import { useState } from "react";
import type { Profile } from "../model/profile";

export function ProfileAvatar({
  profile,
  size,
}: {
  profile: Profile;
  size: number;
}) {
  const [broken, setBroken] = useState(false);
  return (
    <span
      aria-hidden
      data-profile-avatar
      className="profile-avatar relative grid shrink-0 select-none place-items-center overflow-hidden rounded-full font-semibold tracking-tight"
      style={{ width: size, height: size, fontSize: size * 0.38 }}
    >
      {profile.ready ? profile.initials : null}
      {profile.photo && !broken ? (
        <img
          src={profile.photo}
          alt=""
          draggable={false}
          onError={() => setBroken(true)}
          className="absolute inset-0 size-full object-cover"
        />
      ) : null}
    </span>
  );
}
