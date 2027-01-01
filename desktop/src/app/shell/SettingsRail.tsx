import {
  AppWindow,
  Archive,
  ArrowLeft,
  Bot,
  Code,
  Inbox,
  FolderTree,
  Gauge,
  Globe,
  Internet,
  Keyboard,
  MessageSquare,
  Palette,
  SlidersHorizontal,
  SmartPhone,
  Sparkles,
  Terminal,
  type IconComponent,
} from "../../shared/ui/icons";
import { useProfile } from "../../features/profile/model/profile";
import { ProfileAvatar } from "../../features/profile/ui/ProfileAvatar";
import { useLockOverscroll } from "../../shared/hooks/useLockOverscroll";
import {
  settingsSectionsByGroup,
  type SettingsSectionId,
} from "../../features/settings/model/settings";

const SECTION_ICONS: Record<Exclude<SettingsSectionId, "profile">, IconComponent> = {
  general: SlidersHorizontal,
  connections: Internet,
  mobile: SmartPhone,
  appearance: Palette,
  keybindings: Keyboard,
  chat: MessageSquare,
  providers: Bot,
  accounts: Sparkles,
  usage: Gauge,
  mcp: Globe,
  skills: Sparkles,
  crew: Bot,
  inbox: Inbox,
  worktrees: FolderTree,
  hooks: Code,
  headless: Terminal,
  archive: Archive,
  browser: AppWindow,
};

type Props = {
  section: SettingsSectionId;
  onSelect: (section: SettingsSectionId) => void;
  onClose: () => void;
};

export function SettingsNav({ section, onSelect, onClose }: Props) {
  const lockOverscroll = useLockOverscroll<HTMLDivElement>();

  return (
    <>
      <div
        ref={lockOverscroll}
        aria-label="Settings"
        className="settings-nav rail-view flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-none px-2 py-4"
      >
        <ProfileRow
          active={section === "profile"}
          onClick={() => onSelect("profile")}
        />
        {settingsSectionsByGroup().map((group) => (
          <div key={group.id} className="flex flex-col gap-px">
            <div className="px-2 pb-2 text-ui-xs font-semibold uppercase tracking-wide text-content-muted">
              {group.label}
            </div>
            {group.sections.map(({ id, label }) =>
              id === "profile" ? null : (
                <NavRow
                  key={id}
                  label={label}
                  icon={SECTION_ICONS[id]}
                  active={id === section}
                  onClick={() => onSelect(id)}
                />
              ),
            )}
          </div>
        ))}
      </div>
      <div className="flex shrink-0 flex-col gap-px p-2">
        <NavRow label="Back" icon={ArrowLeft} onClick={onClose} />
      </div>
    </>
  );
}

function ProfileRow({
  active,
  onClick,
}: {
  active: boolean;
  onClick: () => void;
}) {
  const profile = useProfile();
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Profile, ${profile.name}`}
      aria-current={active ? "true" : undefined}
      className={`flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
        active ? "bg-content/10" : "hover:bg-content/5"
      }`}
    >
      <ProfileAvatar profile={profile} size={36} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-ui font-semibold leading-tight text-content">
          {profile.ready ? profile.name : "\u00a0"}
        </span>
        <span className="mt-0.5 block truncate text-ui-xs text-content-muted">
          Profile
        </span>
      </span>
    </button>
  );
}

function NavRow({
  label,
  icon: Icon,
  active = false,
  onClick,
}: {
  label: string;
  icon: IconComponent;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "true" : undefined}
      className={`flex min-h-9 w-full items-center gap-2 rounded-md px-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
        active
          ? "bg-content/10 text-content"
          : "text-content-muted hover:bg-content/5 hover:text-content"
      }`}
    >
      <Icon
        className={`size-4 shrink-0 transition-opacity ${active ? "opacity-90" : "opacity-70"}`}
        strokeWidth={1.75}
      />
      <span className="min-w-0 flex-1 truncate text-ui font-medium leading-tight">
        {label}
      </span>
    </button>
  );
}
