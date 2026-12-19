import { lazySurface } from "../../../shared/ui/lazySurface";

export const WorkingTreeDiffSurface = lazySurface(async () => {
  const module = await import("./WorkingTreeDiff");
  return { default: module.WorkingTreeDiff };
});
