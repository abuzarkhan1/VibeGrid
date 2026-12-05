import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  AppWindow,
  Archive,
  BellOff,
  CircleDot,
  FolderOpen,
  FolderPlus,
  FolderTree,
  ImagePlus,
  Pin,
  PinOff,
  Settings,
  Trash2,
} from "../../shared/ui/icons";
import {
  basename,
  openInExternalEditor,
  resolveProjectLocation,
  revealPath,
  type ExternalEditor,
} from "../../platform/tauri/fs";
import { useExternalEditors } from "../../platform/tauri/externalEditors";
import { IS_MAC, IS_WIN } from "../../platform/tauri/platform";
import { projectKey, projectName } from "../../shared/lib/paths";
import {
  isRemoteProjectPath,
  loadPinnedProjects,
  sameProjectPath,
  subscribeProjectPathsChanged,
  toggleProjectPin,
} from "../../features/projects/model/recents";
import { relocateProject } from "../../features/projects/model/relocateProject";
import { RelocateProjectDialog } from "../../features/projects/ui/RelocateProjectDialog";
import { ProjectFoldersDialog } from "../../features/projects/ui/ProjectFoldersDialog";
import {
  loadTabGroupColors,
  loadTabGroupCustomColors,
  loadTabGroupLabels,
  resolveTabGroupColor,
  resolveTabGroupColorIndex,
  resolveTabGroupCustomColor,
  resolveTabGroupLabel,
  resolveTabGroupLogo,
  saveTabGroupColor,
  saveTabGroupCustomColor,
  saveTabGroupLabel,
} from "../../features/workspace/model/tabGroups";
import {
  createProjectGroup,
  deleteProjectGroup,
  loadProjectGroupAssignments,
  loadProjectGroups,
  projectGroupColor,
  projectGroupIdForPath,
  saveProjectGroups,
  setProjectGroupAssignment,
  updateProjectGroup,
  type ProjectGroup,
} from "../../features/projects/model/projectGroups";
import { useTabGroupLogos } from "../../features/projects/hooks/useTabGroupLogos";
import { ProjectBackgroundDialog } from "../../features/projects/ui/ProjectBackgroundDialog";
import { RemoveProjectDialog } from "../../features/projects/ui/RemoveProjectDialog";
import { RemoveRemoteProjectDialog } from "../../features/projects/ui/RemoveRemoteProjectDialog";
import {
  canRemoveRemoteProject,
  forgetRemovedRemoteProject,
  removeRemoteProject,
} from "../../features/projects/model/remoteProjectRemoval";
import { remoteProjectFor } from "../../features/connections/model/remoteProjects";
import {
  TabGroupMenu,
  type TabGroupMenuExtraItem,
} from "../../features/workspace/ui/TabGroupMenu";
import {
  knownNotificationProject,
  type NotificationProject,
} from "../../features/notifications/model/notificationProjects";
import { NotificationMuteDatePicker } from "../../features/notifications/ui/NotificationMuteDatePicker";
import { Popover } from "../../shared/ui/Popover";
import {
  notificationMuteActions,
  notificationMuteDeadline,
  notificationMuteStatus,
} from "../../features/notifications/ui/notificationMuteActions";
import { useProjectNotificationPreferences } from "../../features/notifications/hooks/useProjectNotificationPreferences";
import { useNotificationProjects } from "../../features/notifications/hooks/useNotificationProjects";
import { updateNotificationPreferences } from "../../features/notifications/model/notificationPreferences";
import type { ExplorerMenuItem } from "../../features/files/ui/ExplorerMenu";

const REVEAL_LABEL = IS_MAC
  ? "Reveal in Finder"
  : IS_WIN
    ? "Reveal in File Explorer"
    : "Open Containing Folder";

function projectMenuExtraItems(
  pinned: boolean,
  canRemove: boolean,
  /** A project on another computer that holds no conversations, so it can
   * leave this desktop without losing anything. */
  canRemoveRemote: boolean,
  canConfigureNotifications: boolean,
  notificationReady: boolean,
  externalEditors: ExternalEditor[] | null,
  projectGroups: ProjectGroup[],
  currentProjectGroupId: string | undefined,
  railOptions: boolean,
  canRelocate: boolean,
  folderMissing: boolean,
  canManageFolders: boolean,
): TabGroupMenuExtraItem[] {
  const groupSubmenu: ExplorerMenuItem[] = [
    { kind: "item", id: "project-group:new", label: "New group…" },
    ...(projectGroups.length > 0 ? [{ kind: "sep" } as const] : []),
    ...projectGroups.map((group) => ({
      kind: "item" as const,
      id: `project-group:${group.id}`,
      label: group.name,
      checked: group.id === currentProjectGroupId,
    })),
    ...(projectGroups.length > 0 ? [{ kind: "sep" } as const] : []),
    {
      kind: "item",
      id: "project-group:none",
      label: "Ungrouped",
      checked: currentProjectGroupId == null,
    },
  ];
  const items: TabGroupMenuExtraItem[] = [
    {
      id: "background",
      label: "Background image",
      icon: ImagePlus,
    },
    ...(railOptions
      ? [
          {
            id: "project-group",
            label: "Move to group",
            icon: FolderTree,
            submenu: groupSubmenu,
          },
          pinned
            ? { id: "unpin", label: "Unpin project", icon: PinOff }
            : { id: "pin", label: "Pin project", icon: Pin },
        ]
      : []),
    { id: "reveal", label: REVEAL_LABEL, icon: FolderOpen },
    ...(canRelocate
      ? [
          {
            id: "relocate",
            label: folderMissing ? "Locate folder…" : "Move project folder…",
            icon: FolderOpen,
          },
        ]
      : []),
    ...(canManageFolders
      ? [
          {
            id: "manage-folders",
            label: "Manage folders…",
            icon: FolderPlus,
          },
        ]
      : []),
    {
      id: "external-editor",
      label: "Open in editor",
      icon: AppWindow,
      disabled: externalEditors === null,
      submenu:
        externalEditors === null
          ? [
              {
                kind: "item",
                id: "external-editor:loading",
                label: "Looking for editors…",
                disabled: true,
              },
            ]
          : externalEditors.length > 0
            ? externalEditors.map((editor) => ({
                kind: "item" as const,
                id: `external-editor:${editor.id}`,
                label: editor.name,
              }))
            : [
                {
                  kind: "item",
                  id: "external-editor:none",
                  label: "No supported editors found",
                  disabled: true,
                },
              ],
    },
    {
      id: "notifications-mute",
      label: "Mute notifications",
      icon: BellOff,
      sepBefore: true,
      disabled: !notificationReady,
      submenu: notificationMuteActions(),
    },
  ];
  if (canConfigureNotifications) {
    items.push({
      id: "notifications-settings",
      label: "Notification settings…",
      icon: Settings,
    });
  }
  if (canRemove) {
    items.push(
      { id: "archive", label: "Archive", icon: Archive, sepBefore: true },
      { id: "delete", label: "Delete", icon: Trash2, danger: true },
    );
  }
  if (canRemoveRemote) {
    items.push({
      id: "remove-remote",
      label: "Remove from this desktop",
      icon: Trash2,
      sepBefore: !canRemove,
    });
  }
  return items;
}

type Point = { x: number; y: number };

type Options = {
  onRemoveProject?: (
    path: string,
    options: { purgeData: boolean; hostAlreadyRemoved?: boolean },
  ) => void;
  onOpenNotificationSettings?: (projectPath?: string) => void;
  /** Called after a project's folder was relocated; stored paths and the
   * host session store are already rewritten when this runs. */
  onProjectRelocated?: (from: string, to: string) => void;
  /** Called when a project or group menu opens, so hosts can close sibling menus. */
  onOpen?: () => void;
  /** Groups and pins only arrange the project rail; layouts without one
   * leave them out. */
  railOptions?: boolean;
  /** How many conversations a project holds, or undefined when this surface
   * cannot count them. Undefined is not zero: a project with conversations must
   * never be offered a removal, and the host's list is invisible until read. */
  projectThreadCount?: (path: string) => number | undefined;
  /** The space currently marked active in the rail, if any. */
  activeSpaceId?: string | null;
  /** Marks a space active (or clears it with null) and restores its context. */
  onActivateSpace?: (spaceId: string | null) => void;
};

/**
 * Right-click menu for a project: appearance, groups, pinning, editors,
 * notifications, and removal. Shared by the project rail and the project
 * pickers shown while the rail is hidden. Every change lands in storage,
 * which announces it through `subscribeProjectPathsChanged`.
 */
export function useProjectMenu({
  onRemoveProject,
  onOpenNotificationSettings,
  onProjectRelocated,
  onOpen,
  railOptions = true,
  activeSpaceId = null,
  onActivateSpace,
  projectThreadCount,
}: Options) {
  const [projectMenu, setProjectMenu] = useState<
    (Point & { path: string; projectKey: string }) | null
  >(null);
  const [groupMenu, setGroupMenu] = useState<(Point & { id: string }) | null>(
    null,
  );
  const [notificationMenu, setNotificationMenu] = useState<
    (Point & { path: string; project: NotificationProject }) | null
  >(null);
  const [removing, setRemoving] = useState<{
    path: string;
    name: string;
  } | null>(null);
  const [removingRemote, setRemovingRemote] = useState<{
    path: string;
    name: string;
  } | null>(null);
  const [backgroundProject, setBackgroundProject] = useState<{
    project: string;
    name: string;
  } | null>(null);
  const [relocating, setRelocating] = useState<{
    path: string;
    name: string;
    missing: boolean;
  } | null>(null);
  const [managingFolders, setManagingFolders] = useState<{
    path: string;
    name: string;
  } | null>(null);
  const [menuFolderMissing, setMenuFolderMissing] = useState(false);
  const [menuError, setMenuError] = useState<string | null>(null);
  const externalEditors = useExternalEditors();
  const trigger = useRef<HTMLElement | null>(null);
  // The menus render straight from storage; re-render when it changes.
  const [, setStorageRevision] = useState(0);
  useEffect(
    () =>
      subscribeProjectPathsChanged(() =>
        setStorageRevision((revision) => revision + 1),
      ),
    [],
  );
  const groupLogos = useTabGroupLogos();
  const notificationPreferences = useProjectNotificationPreferences();
  const menuPath = projectMenu?.path;
  useNotificationProjects(menuPath ? [menuPath] : []);
  const readyNotificationProject = menuPath
    ? knownNotificationProject(menuPath)
    : undefined;
  const menuMuteStatus = readyNotificationProject
    ? notificationMuteStatus(
        notificationPreferences[readyNotificationProject.id],
      )
    : null;

  useEffect(() => {
    setMenuError(null);
  }, [menuPath]);

  // One lookup per menu open, so a missing folder is offered as "Locate
  // folder" rather than a move that cannot find its source.
  useEffect(() => {
    setMenuFolderMissing(false);
    if (!menuPath || isRemoteProjectPath(menuPath)) return;
    let cancelled = false;
    void resolveProjectLocation(menuPath)
      .then((location) => {
        if (!cancelled) setMenuFolderMissing(!location);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [menuPath]);

  const captureTrigger = (element?: HTMLElement | null) => {
    trigger.current =
      element ??
      (document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null);
  };

  const restoreFocus = () => trigger.current?.focus();

  const closeNotificationMenu = () => {
    setNotificationMenu(null);
    restoreFocus();
  };

  const open = (
    path: string,
    x: number,
    y: number,
    triggerElement?: HTMLElement | null,
  ) => {
    captureTrigger(triggerElement);
    onOpen?.();
    setGroupMenu(null);
    setNotificationMenu(null);
    setProjectMenu({ x, y, path, projectKey: projectKey(path) });
  };

  const openGroupMenu = (id: string, x: number, y: number) => {
    captureTrigger();
    onOpen?.();
    setProjectMenu(null);
    setNotificationMenu(null);
    setGroupMenu({ x, y, id });
  };

  const createGroup = (x: number, y: number, projectPath?: string) => {
    const current = loadProjectGroups();
    const group = createProjectGroup(current);
    if (!saveProjectGroups([...current, group])) return;
    if (projectPath) setProjectGroupAssignment(projectPath, group.id);
    else captureTrigger();
    setGroupMenu({ x, y, id: group.id });
  };

  const close = () => {
    setProjectMenu(null);
    setGroupMenu(null);
    setNotificationMenu(null);
  };

  const dismiss = () => {
    close();
    setRemoving(null);
    setBackgroundProject(null);
    setRelocating(null);
    setManagingFolders(null);
  };

  const groupLabels = projectMenu ? loadTabGroupLabels() : {};

  const onPick = (action: string) => {
    if (!projectMenu) return;
    const { path, projectKey: key } = projectMenu;
    if (action === "project-group:new") {
      createGroup(projectMenu.x, projectMenu.y, path);
    } else if (action === "project-group:none") {
      setProjectGroupAssignment(path, null);
    } else if (action.startsWith("project-group:")) {
      setProjectGroupAssignment(path, action.slice("project-group:".length));
    } else if (action === "mute:custom") {
      if (!readyNotificationProject) return false;
      setNotificationMenu({
        ...projectMenu,
        project: readyNotificationProject,
      });
    } else if (
      action.startsWith("mute:") ||
      action === "notifications-resume"
    ) {
      if (!readyNotificationProject) return false;
      const mutedUntil = notificationMuteDeadline(action);
      if (action !== "notifications-resume" && mutedUntil === undefined)
        return false;
      try {
        updateNotificationPreferences([readyNotificationProject.id], {
          mutedUntil,
        });
      } catch {
        setMenuError(
          "Could not save notification preferences. Please try again.",
        );
        return false;
      }
    } else if (action.startsWith("external-editor:")) {
      const editorId = action.slice("external-editor:".length);
      if (!externalEditors?.some((editor) => editor.id === editorId))
        return false;
      void openInExternalEditor(editorId, path)
        .then(() => {
          setProjectMenu(null);
          restoreFocus();
        })
        .catch((error: unknown) => {
          setMenuError(error instanceof Error ? error.message : String(error));
        });
      return false;
    } else if (action === "notifications-settings") {
      onOpenNotificationSettings?.(path);
    } else if (action === "pin" || action === "unpin") {
      toggleProjectPin(path);
    } else if (action === "background") {
      setBackgroundProject({
        project: key,
        name: resolveTabGroupLabel(key, groupLabels, basename(path)),
      });
    } else if (action === "reveal") void revealPath(path);
    else if (action === "relocate") {
      setRelocating({
        path,
        name: resolveTabGroupLabel(key, groupLabels, basename(path)),
        missing: menuFolderMissing,
      });
    } else if (action === "manage-folders") {
      setManagingFolders({
        path,
        name: resolveTabGroupLabel(key, groupLabels, basename(path)),
      });
    } else if (action === "archive") {
      onRemoveProject?.(path, { purgeData: false });
    } else if (action === "remove-remote") {
      setRemovingRemote({
        path,
        name: resolveTabGroupLabel(key, groupLabels, basename(path)),
      });
    } else if (action === "delete") {
      setRemoving({
        path,
        name: resolveTabGroupLabel(key, groupLabels, basename(path)),
      });
    }
  };

  const renderProjectMenu = () => {
    if (!projectMenu) return null;
    const key = projectMenu.projectKey;
    const colors = loadTabGroupColors();
    const customColors = loadTabGroupCustomColors();
    return (
      <TabGroupMenu
        x={projectMenu.x}
        y={projectMenu.y}
        groupId={key}
        label={resolveTabGroupLabel(
          key,
          groupLabels,
          basename(projectMenu.path),
        )}
        colorIndex={resolveTabGroupColorIndex(key, colors, customColors)}
        customColor={resolveTabGroupCustomColor(key, customColors)}
        currentColor={resolveTabGroupColor(
          key,
          colors,
          customColors,
          projectName(projectMenu.path),
        )}
        logoPath={resolveTabGroupLogo(key, groupLogos)}
        logoProject={projectMenu.path}
        onRename={saveTabGroupLabel}
        onColorChange={saveTabGroupColor}
        onCustomColorChange={saveTabGroupCustomColor}
        onLogoChange={() => {}}
        onPick={() => {}}
        onClose={() => {
          setProjectMenu(null);
          restoreFocus();
        }}
        showActions={false}
        leadingAction={
          menuMuteStatus
            ? {
                id: "notifications-resume",
                label: "Resume notifications",
                description: menuMuteStatus,
                icon: BellOff,
              }
            : undefined
        }
        extraItems={projectMenuExtraItems(
          loadPinnedProjects().some((pinned) =>
            sameProjectPath(pinned, projectMenu.path),
          ),
          Boolean(onRemoveProject),
          Boolean(onRemoveProject) &&
            canRemoveRemoteProject(
              projectMenu.path,
              projectThreadCount?.(projectMenu.path),
            ),
          Boolean(onOpenNotificationSettings),
          Boolean(readyNotificationProject),
          externalEditors,
          loadProjectGroups(),
          projectGroupIdForPath(
            projectMenu.path,
            loadProjectGroupAssignments(),
          ),
          railOptions,
          onProjectRelocated != null &&
            !isRemoteProjectPath(projectMenu.path),
          menuFolderMissing,
          // A project on another computer can manage its folders too: the
          // dialog browses that machine instead of this one.
          true,
        )}
        footer={
          menuError ? (
            <p role="alert" className="px-2 py-1 text-xs text-state-danger">
              {menuError}
            </p>
          ) : null
        }
        onExtraPick={onPick}
      />
    );
  };

  const renderGroupMenu = () => {
    if (!groupMenu) return null;
    const group = loadProjectGroups().find((item) => item.id === groupMenu.id);
    if (!group) return null;
    return (
      <TabGroupMenu
        x={groupMenu.x}
        y={groupMenu.y}
        groupId={group.id}
        label={group.name}
        colorIndex={group.colorIndex ?? null}
        customColor={group.customColor ?? null}
        currentColor={projectGroupColor(group)}
        logoPath={null}
        onRename={(_, name) =>
          updateProjectGroup(group.id, (current) => ({
            ...current,
            name: name.trim() || current.name,
          }))
        }
        onColorChange={(_, colorIndex) =>
          updateProjectGroup(group.id, (current) => ({
            ...current,
            colorIndex: colorIndex ?? undefined,
            customColor: undefined,
          }))
        }
        onCustomColorChange={(_, customColor) =>
          updateProjectGroup(group.id, (current) => ({
            ...current,
            colorIndex: undefined,
            customColor,
          }))
        }
        onLogoChange={() => {}}
        onPick={() => {}}
        onClose={() => {
          setGroupMenu(null);
          restoreFocus();
        }}
        showActions={false}
        ariaLabel="Project group actions"
        extraItems={[
          ...(onActivateSpace
            ? [
                {
                  id: "activate-space",
                  label:
                    group.id === activeSpaceId
                      ? "Clear active space"
                      : "Set as active space",
                  icon: CircleDot,
                },
              ]
            : []),
          {
            id: "delete-project-group",
            label: "Delete group",
            description: "Projects will become ungrouped",
            icon: Trash2,
            danger: true,
          },
        ]}
        onExtraPick={(action) => {
          if (action === "activate-space") {
            onActivateSpace?.(group.id === activeSpaceId ? null : group.id);
          } else if (action === "delete-project-group") {
            deleteProjectGroup(group.id);
          }
        }}
      />
    );
  };

  const element: ReactNode = (
    <>
      {renderProjectMenu()}
      {renderGroupMenu()}
      {notificationMenu ? (
        <Popover
          key={notificationMenu.path}
          anchor={{ x: notificationMenu.x, y: notificationMenu.y }}
          gap={0}
          width={280}
          role="dialog"
          aria-label="Mute project notifications"
          onDismiss={closeNotificationMenu}
          className="space-y-1 overflow-y-auto p-3"
        >
          <p
            className="truncate px-1 text-xs font-medium text-content/85"
            title={notificationMenu.project.name}
          >
            {notificationMenu.project.name}
          </p>
          <NotificationMuteDatePicker
            projectIds={[notificationMenu.project.id]}
            onCancel={closeNotificationMenu}
            onChanged={closeNotificationMenu}
          />
        </Popover>
      ) : null}
      {removing ? (
        <RemoveProjectDialog
          name={removing.name}
          path={removing.path}
          onConfirm={() => {
            setProjectGroupAssignment(removing.path, null);
            onRemoveProject?.(removing.path, { purgeData: true });
            setRemoving(null);
            restoreFocus();
          }}
          onCancel={() => {
            setRemoving(null);
            restoreFocus();
          }}
        />
      ) : null}
      {removingRemote ? (
        <RemoveRemoteProjectDialog
          name={removingRemote.name}
          machine={remoteProjectFor(removingRemote.path)?.environmentId}
          onConfirm={async () => {
            const outcome = await removeRemoteProject(removingRemote.path);
            if (outcome.removed) {
              setProjectGroupAssignment(removingRemote.path, null);
              forgetRemovedRemoteProject(removingRemote.path);
              onRemoveProject?.(removingRemote.path, {
                purgeData: true,
                hostAlreadyRemoved: true,
              });
              setRemovingRemote(null);
              restoreFocus();
            }
            return outcome;
          }}
          onCancel={() => {
            setRemovingRemote(null);
            restoreFocus();
          }}
        />
      ) : null}
      {backgroundProject ? (
        <ProjectBackgroundDialog
          project={backgroundProject.project}
          name={backgroundProject.name}
          onClose={() => {
            setBackgroundProject(null);
            restoreFocus();
          }}
        />
      ) : null}
      {relocating ? (
        <RelocateProjectDialog
          name={relocating.name}
          path={relocating.path}
          missing={relocating.missing}
          onCancel={() => {
            setRelocating(null);
            restoreFocus();
          }}
          onRelocate={async (to) => {
            const result = await relocateProject(relocating.path, to);
            if (result.moved) {
              onProjectRelocated?.(result.from, result.to);
            }
            setRelocating(null);
            restoreFocus();
          }}
        />
      ) : null}
      {managingFolders ? (
        <ProjectFoldersDialog
          cwd={managingFolders.path}
          name={managingFolders.name}
          onClose={() => {
            setManagingFolders(null);
            restoreFocus();
          }}
        />
      ) : null}
    </>
  );

  return {
    open,
    openGroupMenu,
    createGroup,
    close,
    dismiss,
    isOpen: projectMenu != null,
    /** True while any menu or dialog opened from the project menu is showing. */
    isActive:
      projectMenu != null ||
      groupMenu != null ||
      notificationMenu != null ||
      removing != null ||
      backgroundProject != null ||
      relocating != null ||
      managingFolders != null,
    element,
  };
}
