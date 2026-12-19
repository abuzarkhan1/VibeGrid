import type { ProjectLocationSync } from "../../features/projects/model/projectLocation";
import { ProjectNotFoundError } from "../../features/projects/model/projectLocationError";

export type SubmissionAcceptance = boolean | Promise<boolean>;

export async function submitAfterProjectSync(options: {
  cwd: string;
  sync: Promise<ProjectLocationSync | null>;
  applyLocationChange: (from: string, to: string) => Promise<void>;
  submit: () => SubmissionAcceptance;
  isCurrent?: () => boolean;
  onError: (error: unknown) => void;
}): Promise<boolean> {
  try {
    const location = await options.sync;
    if (options.isCurrent && !options.isCurrent()) return false;
    if (!location) {
      throw new ProjectNotFoundError(options.cwd);
    }
    if (location.moved) {
      await options.applyLocationChange(options.cwd, location.path);
    }
    if (options.isCurrent && !options.isCurrent()) return false;
    return await options.submit();
  } catch (error: unknown) {
    options.onError(error);
    if (error instanceof ProjectNotFoundError) throw error;
    return false;
  }
}
