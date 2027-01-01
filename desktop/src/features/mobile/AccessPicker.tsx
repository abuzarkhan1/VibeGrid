import { projectName } from "../../shared/lib/paths";
import type { MobileGrants } from "../../platform/tauri/mobile";
import {
  ACCESS_OPTIONS,
  accessLabel,
  EVERYDAY,
  toggleAccess,
  withAccess,
} from "./access";

export function AccessPicker({
  projects,
  grants,
  onChange,
}: {
  projects: string[];
  grants: MobileGrants;
  onChange: (grants: MobileGrants) => void;
}) {
  return (
    <div className="divide-y divide-stroke rounded-lg border border-stroke">
      {projects.map((project) => {
        const access = grants[project] ?? [];
        const name = projectName(project);
        return (
          <div key={project} className="px-3 py-2.5">
            <label className="flex items-center gap-2 text-ui font-medium text-content">
              <input
                type="checkbox"
                checked={access.length > 0}
                onChange={(event) =>
                  onChange(
                    withAccess(
                      grants,
                      project,
                      event.target.checked ? EVERYDAY : [],
                    ),
                  )
                }
              />
              <span className="min-w-0 flex-1 truncate" title={project}>
                {name}
              </span>
              <span className="text-ui-sm font-normal text-content-muted">
                {access.length > 0
                  ? access.length === ACCESS_OPTIONS.length
                    ? "Everything"
                    : access.length === 1
                      ? accessLabel(access[0])
                      : `${access.length} permissions`
                  : "Hidden from this phone"}
              </span>
            </label>
            {access.length > 0 ? (
              <fieldset className="mt-2 grid gap-x-4 gap-y-2 pl-6 sm:grid-cols-2">
                <legend className="sr-only">Access to {name}</legend>
                {ACCESS_OPTIONS.map((option) => (
                  <label
                    key={option.key}
                    className="flex items-start gap-2 text-ui-sm text-content"
                  >
                    <input
                      type="checkbox"
                      className="mt-0.5"
                      checked={access.includes(option.key)}
                      onChange={(event) =>
                        onChange(
                          withAccess(
                            grants,
                            project,
                            toggleAccess(
                              access,
                              option.key,
                              event.target.checked,
                            ),
                          ),
                        )
                      }
                    />
                    <span className="min-w-0">
                      {option.label}
                      {option.risk ? (
                        <span className="ml-1.5 text-warn-fg">Sensitive</span>
                      ) : null}
                      <span className="block text-content-muted">
                        {option.detail}
                      </span>
                    </span>
                  </label>
                ))}
              </fieldset>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
